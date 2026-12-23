import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ResearchBrain } from "../engine/brain.js";
import type { NightShiftLogger } from "../logging/night-shift-logger.js";
import type { ResearchObjective } from "../schemas/index.js";
import {
  evaluatePatchPolicy,
  runOmegaPatchGate,
  resolveGitBin,
  type ManagedWorktree,
  type TirionWorker,
  type WorktreeManager,
} from "../workers/index.js";
import {
  buildSpawnedAgentPrompt,
  getBlockedByFailure,
  getReadyAgents,
  validateSwarmDag,
} from "./dag.js";
import {
  SWARM_AGENT_OUTPUT_JSON_SCHEMA,
  SwarmAgentStructuredPayloadSchema,
  type SpawnedAgentSpec,
  type SwarmAgentResult,
  type SwarmCycleRecord,
  type SwarmLimits,
} from "./schema.js";

export interface SwarmExecutorOptions {
  rootDir: string;
  objective: ResearchObjective;
  limits: SwarmLimits;
  brain: ResearchBrain;
  worker: TirionWorker;
  worktreeManager?: WorktreeManager;
  /** Existing preserved worktrees keyed by agentId so reused agents continue in their prior worktree. */
  getPriorWorktrees?: () => Record<string, ManagedWorktree>;
  /** When true, agents run directly in `rootDir` (no git worktree isolation or patch-capture gate). */
  allowSharedWorkspace?: boolean;
  /** Invoke Omega's native `delegated-work patch-capture` + `patch-policy-eval` receipt gate (default: true). */
  useOmegaPatchGate?: boolean;
  logger: NightShiftLogger;
  onStateChange?: (cycle: SwarmCycleRecord) => void;
  /** Stops launching new agents after finishing N agents this invocation (for crash/resume testing). */
  maxAgentsThisRun?: number;
}

export interface SwarmExecutionOutcome {
  cycle: SwarmCycleRecord;
  completedAll: boolean;
  agentsExecutedThisRun: number;
  tokensUsedThisRun: number;
  tokensSavedThisRun: number;
}

/**
 * Event-driven parallel DAG executor for dynamically spawned agents.
 * - Launches all ready agents immediately up to `limits.maxConcurrency`.
 * - Starts newly unblocked downstream agents as soon as their dependencies finish
 *   (no rigid barrier waiting on unrelated slow branches).
 * - Automatically propagates upstream failures as `skipped_upstream_failed`.
 * - Enforces isolated worktrees + protected-path policy gates on code-writing agents.
 */
export class SwarmDagExecutor {
  private readonly opts: SwarmExecutorOptions;
  private stopRequested = false;
  private stopReason = "";
  private readonly pendingRevocations = new Map<string, string>();

  constructor(opts: SwarmExecutorOptions) {
    this.opts = opts;
  }

  /**
   * Requests a graceful stop: stops launching new pending agents while letting
   * currently executing agents finish and persist cleanly to checkpoint.
   */
  requestStop(reason: string): void {
    this.stopRequested = true;
    this.stopReason = reason;
    this.opts.logger.log({
      phase: "swarm",
      agent: "orchestrator",
      severity: "warn",
      event: "swarm_stop_requested",
      message: `Stop requested: ${reason}`,
      refs: {},
    });
  }

  /**
   * Revokes a queued/pending sub-agent before launch (or immediately on a cycle record).
   * Downstream dependents are automatically marked `skipped_upstream_failed`.
   */
  revokeAgent(cycle: SwarmCycleRecord, agentId: string, reason: string): boolean {
    const agent = cycle.plan.agents.find((item) => item.id === agentId);
    if (!agent) {
      return false;
    }
    const status = cycle.agentStatuses[agentId] ?? "pending";
    if (status === "running") {
      this.pendingRevocations.set(agentId, reason);
      return true;
    }
    if (status !== "pending") {
      return false;
    }

    const now = new Date().toISOString();
    cycle.agentStatuses[agentId] = "revoked";
    cycle.agentResults[agentId] = {
      agentId,
      role: agent.role,
      backend: agent.backend,
      status: "revoked",
      summary: `Revoked by Orchestrator: ${reason}`,
      keyFindings: [],
      evidenceStatus: "inconclusive",
      artifacts: [],
      changedFiles: [],
      uncertainties: [reason],
      recommendedNextSteps: [],
      confidence: 0,
      durationMs: 0,
      tokensUsed: 0,
      tokensSaved: 0,
      upstreamIds: [],
      startedAt: now,
      finishedAt: now,
      error: `Revoked: ${reason}`,
    };
    this.opts.onStateChange?.(cycle);
    this.opts.logger.log({
      phase: `swarm-cycle-${cycle.cycle}`,
      agent: agentId,
      severity: "warn",
      event: "agent_revoked",
      message: `Revoked "${agent.role}": ${reason}`,
      refs: { cycle: String(cycle.cycle), agentId },
    });
    return true;
  }

  async executeCycle(cycle: SwarmCycleRecord): Promise<SwarmExecutionOutcome> {
    validateSwarmDag(cycle.plan.agents, this.opts.limits);

    for (const agent of cycle.plan.agents) {
      cycle.agentStatuses[agent.id] ??= "pending";
      // Reset any in-flight agent left behind by an abrupt crash.
      if (cycle.agentStatuses[agent.id] === "running") {
        cycle.agentStatuses[agent.id] = "pending";
      }
    }

    const inFlight = new Map<string, Promise<string>>();
    const maxAgentsThisRun = this.opts.maxAgentsThisRun ?? Number.POSITIVE_INFINITY;
    let agentsExecutedThisRun = 0;
    let tokensUsedThisRun = 0;
    let tokensSavedThisRun = 0;

    const persist = () => this.opts.onStateChange?.(cycle);

    while (true) {
      this.skipBlockedDependents(cycle, persist);

      if (this.stopRequested) {
        if (inFlight.size === 0) {
          break;
        }
        const finishedId = await Promise.race(inFlight.values());
        inFlight.delete(finishedId);
        continue;
      }

      const canLaunchMore = agentsExecutedThisRun + inFlight.size < maxAgentsThisRun;
      if (canLaunchMore) {
        const slotsAvailable = this.opts.limits.maxConcurrency - inFlight.size;
        const maxLaunch = Math.max(
          0,
          Math.min(slotsAvailable, maxAgentsThisRun - agentsExecutedThisRun - inFlight.size),
        );
        const candidates = getReadyAgents(cycle.plan.agents, cycle.agentStatuses);
        const ready: SpawnedAgentSpec[] = [];
        let activeWriterInFlight =
          this.opts.allowSharedWorkspace === true &&
          [...inFlight.keys()].some((id) => {
            const spec = cycle.plan.agents.find((a) => a.id === id);
            return spec?.mode === "build";
          });

        for (const candidate of candidates) {
          if (ready.length >= maxLaunch) {
            break;
          }
          // In shared-workspace mode, serialize `mode: "build"` writers so two agents
          // never edit the same file at the same time while read-only agents still run in parallel.
          if (this.opts.allowSharedWorkspace === true && candidate.mode === "build") {
            if (activeWriterInFlight) {
              continue;
            }
            activeWriterInFlight = true;
          }
          ready.push(candidate);
        }

        for (const agent of ready) {
          cycle.agentStatuses[agent.id] = "running";
          persist();

          this.opts.logger.log({
            phase: `swarm-cycle-${cycle.cycle}`,
            agent: agent.id,
            severity: "info",
            event: "agent_spawned",
            message: `Spawned "${agent.role}" (${agent.backend}/${agent.mode}) deps=[${agent.dependsOn.join(", ")}]`,
            refs: { cycle: String(cycle.cycle), role: agent.role, backend: agent.backend },
          });

          const taskPromise = this.runSingleAgent(cycle, agent).then((result) => {
            const revokedReason = this.pendingRevocations.get(agent.id);
            if (revokedReason) {
              this.pendingRevocations.delete(agent.id);
              result.status = "revoked";
              result.summary = `Revoked in-flight (output discarded): ${revokedReason}`;
              result.error = `Revoked: ${revokedReason}`;
            }

            cycle.agentResults[agent.id] = result;
            cycle.agentStatuses[agent.id] = result.status;
            tokensUsedThisRun += result.tokensUsed;
            tokensSavedThisRun += result.tokensSaved;
            agentsExecutedThisRun += 1;
            persist();

            this.opts.logger.log({
              phase: `swarm-cycle-${cycle.cycle}`,
              agent: agent.id,
              severity:
                result.status === "succeeded"
                  ? "milestone"
                  : result.status === "blocked_policy"
                    ? "decision"
                    : result.status === "revoked"
                      ? "warn"
                      : "error",
              event:
                result.status === "succeeded"
                  ? "agent_completed"
                  : result.status === "blocked_policy"
                    ? "policy_violation_blocked"
                    : result.status === "revoked"
                      ? "agent_revoked"
                      : "agent_failed",
              message: `"${agent.role}" -> ${result.status}: ${result.summary}`,
              durationMs: result.durationMs,
              tokensUsed: result.tokensUsed,
              tokensSaved: result.tokensSaved,
              refs: { cycle: String(cycle.cycle), status: result.status },
            });

            return agent.id;
          });

          inFlight.set(agent.id, taskPromise);
        }
      }

      if (inFlight.size === 0) {
        break;
      }

      const finishedId = await Promise.race(inFlight.values());
      inFlight.delete(finishedId);
    }

    this.skipBlockedDependents(cycle, persist);

    const allResolved = cycle.plan.agents.every((agent) => {
      const status = cycle.agentStatuses[agent.id];
      return status !== "pending" && status !== "running";
    });

    if (allResolved) {
      cycle.completedAt = new Date().toISOString();
      persist();
    }

    if (this.stopRequested && !allResolved) {
      this.opts.logger.log({
        phase: `swarm-cycle-${cycle.cycle}`,
        agent: "orchestrator",
        severity: "warn",
        event: "cycle_stopped",
        message: `Cycle ${cycle.cycle} stopped cleanly (${this.stopReason || "stop requested"}). Pending agents preserved in checkpoint.`,
        refs: { cycle: String(cycle.cycle) },
      });
    }

    return {
      cycle,
      completedAll: allResolved,
      agentsExecutedThisRun,
      tokensUsedThisRun,
      tokensSavedThisRun,
    };
  }

  private skipBlockedDependents(cycle: SwarmCycleRecord, persist: () => void): void {
    let progressed = true;
    while (progressed) {
      progressed = false;
      const blocked = getBlockedByFailure(cycle.plan.agents, cycle.agentStatuses);
      for (const { agent, failedDeps } of blocked) {
        const now = new Date().toISOString();
        cycle.agentStatuses[agent.id] = "skipped_upstream_failed";
        cycle.agentResults[agent.id] = {
          agentId: agent.id,
          role: agent.role,
          backend: agent.backend,
          status: "skipped_upstream_failed",
          summary: `Skipped because upstream dependency failed/blocked: [${failedDeps.join(", ")}]`,
          keyFindings: [],
          evidenceStatus: "inconclusive",
          artifacts: [],
          changedFiles: [],
          uncertainties: [`Upstream failure in ${failedDeps.join(", ")}`],
          recommendedNextSteps: ["Investigate or replace failed upstream agent in next cycle"],
          confidence: 0,
          durationMs: 0,
          tokensUsed: 0,
          tokensSaved: 0,
          upstreamIds: failedDeps,
          startedAt: now,
          finishedAt: now,
          error: `Upstream failed: ${failedDeps.join(", ")}`,
        };
        this.opts.logger.log({
          phase: `swarm-cycle-${cycle.cycle}`,
          agent: agent.id,
          severity: "warn",
          event: "agent_skipped_upstream",
          message: `Skipped "${agent.role}" due to failed upstream [${failedDeps.join(", ")}]`,
          refs: { cycle: String(cycle.cycle), failedDeps: failedDeps.join(",") },
        });
        progressed = true;
        persist();
      }
    }
  }

  private async runSingleAgent(
    cycle: SwarmCycleRecord,
    agent: SpawnedAgentSpec,
  ): Promise<SwarmAgentResult> {
    const startedAt = new Date().toISOString();
    const startMs = Date.now();
    const upstreamResults = agent.dependsOn
      .map((depId) => cycle.agentResults[depId])
      .filter((item): item is SwarmAgentResult => item !== undefined);

    const prompt = buildSpawnedAgentPrompt(
      agent,
      upstreamResults,
      this.opts.objective,
      this.opts.limits.maxUpstreamContextChars,
    );

    const useSharedWorkspace = this.opts.allowSharedWorkspace === true;
    const requiresIsolation = !useSharedWorkspace && (agent.requiresWorktree || agent.mode === "build");
    if (requiresIsolation && !this.opts.worktreeManager) {
      return {
        agentId: agent.id,
        role: agent.role,
        backend: agent.backend,
        status: "blocked_policy",
        summary: `Blocked: "${agent.role}" requires isolated git worktree (mode=${agent.mode}), but no WorktreeManager is configured.`,
        keyFindings: ["Refused to fall back to repository root for write-capable agent."],
        evidenceStatus: "verified",
        artifacts: [],
        changedFiles: [],
        uncertainties: [],
        recommendedNextSteps: ["Supply a WorktreeManager before running build-mode agents."],
        confidence: 1,
        durationMs: Date.now() - startMs,
        tokensUsed: 0,
        tokensSaved: 0,
        upstreamIds: agent.dependsOn,
        startedAt,
        finishedAt: new Date().toISOString(),
        error: "WorktreeManager required for build/write agents",
      };
    }

    let worktree: ManagedWorktree | undefined;
    let preserveWorktree = false;
    try {
      if (requiresIsolation && this.opts.worktreeManager) {
        const reused = this.opts.getPriorWorktrees?.()[agent.id];
        if (reused && existsSync(reused.path)) {
          worktree = reused;
          preserveWorktree = true;
          this.opts.logger.log({
            phase: "swarm",
            agent: agent.id,
            severity: "info",
            event: "worktree_reused",
            message: `Reusing existing worktree ${reused.path} (${reused.branch}) for ${agent.id}`,
          });
        } else {
          worktree = this.opts.worktreeManager.create(`swarm-c${cycle.cycle}-${agent.id}`);
        }
      }
      const cwd = worktree?.path ?? this.opts.rootDir;

      if (agent.backend === "omega-claude") {
        const { value, response } = await this.opts.brain.askStructured(
          prompt,
          cwd,
          SwarmAgentStructuredPayloadSchema,
        );
        return {
          agentId: agent.id,
          role: agent.role,
          backend: agent.backend,
          status: "succeeded",
          summary: value.summary,
          keyFindings: value.keyFindings,
          evidenceStatus: value.evidenceStatus,
          artifacts: value.artifacts,
          changedFiles: [],
          uncertainties: value.uncertainties,
          recommendedNextSteps: value.recommendedNextSteps,
          confidence: value.confidence,
          durationMs: Date.now() - startMs,
          tokensUsed: response.inputTokens + response.outputTokens,
          tokensSaved: 0,
          upstreamIds: agent.dependsOn,
          startedAt,
          finishedAt: new Date().toISOString(),
        };
      }

      // Tirion GPT 6 Luna worker branch
      // Keep sessions persisted (ephemeral: false) so each spawned worker is inspectable
      // directly inside Tirion IDE's sidebar without `unknown session id`.
      const tirionRes = await this.opts.worker.run(
        {
          prompt,
          cwd,
          mode: agent.mode,
          agentId: `${cycle.cycle}:${agent.id}`,
          timeoutSeconds: agent.timeoutSeconds,
          outputSchema: SWARM_AGENT_OUTPUT_JSON_SCHEMA,
          ephemeral: false,
        },
        SwarmAgentStructuredPayloadSchema,
      );

      if (tirionRes.status !== "succeeded") {
        return {
          agentId: agent.id,
          role: agent.role,
          backend: agent.backend,
          status: tirionRes.timedOut ? "timed_out" : "failed",
          summary: `Tirion exited with status=${tirionRes.status}`,
          keyFindings: [],
          evidenceStatus: "inconclusive",
          artifacts: [],
          changedFiles: [],
          uncertainties: [],
          recommendedNextSteps: ["Inspect stderr and consider spawning a debugger agent"],
          confidence: 0,
          durationMs: Date.now() - startMs,
          tokensUsed: tirionRes.usage.inputTokens + tirionRes.usage.outputTokens,
          tokensSaved: tirionRes.usage.tokensSaved,
          upstreamIds: agent.dependsOn,
          startedAt,
          finishedAt: new Date().toISOString(),
          error: tirionRes.stderr || tirionRes.status,
        };
      }

      let changedFiles: string[] = [];
      const artifacts: string[] = [];
      if (worktree) {
        const useOmegaGate = this.opts.useOmegaPatchGate ?? true;
        const policy = useOmegaGate
          ? runOmegaPatchGate(worktree.path, {
              protectedPaths: this.opts.objective.protectedPaths,
              storePath: join(this.opts.rootDir, ".omega", "delegated-work.json"),
            })
          : evaluatePatchPolicy(worktree.path, {
              protectedPaths: this.opts.objective.protectedPaths,
            });
        changedFiles = policy.changedFiles;
        if (policy.omegaPatchRecordId) {
          artifacts.push(`omega-patch:${policy.omegaPatchRecordId}`);
        }
        if (tirionRes.omegaSubagentSessionId) {
          artifacts.push(`omega-subagent:${tirionRes.omegaSubagentSessionId}`);
        }
        if (policy.passed && changedFiles.length > 0) {
          preserveWorktree = true;
          artifacts.push(`worktree:${worktree.path}`);
          artifacts.push(`branch:${worktree.branch}`);
          try {
            const parts: string[] = [];
            const rawDiff = execFileSync(resolveGitBin(), ["diff", "--", ...changedFiles], {
              cwd: worktree.path,
              encoding: "utf8",
              timeout: 8000,
              windowsHide: true,
            }).trim();
            if (rawDiff) parts.push(rawDiff);

            // Include untracked non-ignored files (e.g. new scripts like experiments/sweep_lambda.py)
            const untrackedRaw = execFileSync(resolveGitBin(), ["ls-files", "--others", "--exclude-standard"], {
              cwd: worktree.path,
              encoding: "utf8",
              timeout: 5000,
              windowsHide: true,
            }).trim();
            const untrackedFiles = untrackedRaw
              ? untrackedRaw.split(/\r?\n/).map((f) => f.trim()).filter(Boolean)
              : [];
            for (const rel of untrackedFiles.slice(0, 6)) {
              const abs = join(worktree.path, rel);
              if (!existsSync(abs)) continue;
              const body = readFileSync(abs, "utf8").slice(0, 4000);
              parts.push(`--- /dev/null\n+++ b/${rel}\n${body}`);
            }

            if (parts.length > 0) {
              const combined = parts.join("\n\n");
              const clipped =
                combined.length > 12000 ? `${combined.slice(0, 12000)}\n... (diff truncated)` : combined;
              artifacts.push(`patch-diff:\n${clipped}`);
            }
          } catch {
            // Non-fatal: reviewer still receives changedFiles & worktree path
          }
        }
        if (!policy.passed) {
          const violations = policy.findings.map((f) => f.message).join("; ");
          return {
            agentId: agent.id,
            role: agent.role,
            backend: agent.backend,
            status: "blocked_policy",
            summary: `Patch blocked by policy gate: ${violations}`,
            keyFindings: policy.findings.map((f) => f.message),
            evidenceStatus: "verified",
            artifacts,
            changedFiles,
            uncertainties: [],
            recommendedNextSteps: ["Discard patch and prevent touching protected paths"],
            confidence: 0,
            durationMs: Date.now() - startMs,
            tokensUsed: tirionRes.usage.inputTokens + tirionRes.usage.outputTokens,
            tokensSaved: tirionRes.usage.tokensSaved,
            upstreamIds: agent.dependsOn,
            startedAt,
            finishedAt: new Date().toISOString(),
            error: violations,
          };
        }
      }

      const payload = tirionRes.structuredOutput ?? {
        summary: tirionRes.lastMessage || "Tirion task completed",
        keyFindings: [],
        evidenceStatus: "hypothesis" as const,
        artifacts: [],
        uncertainties: [],
        recommendedNextSteps: [],
        confidence: 0.5,
      };

      return {
        agentId: agent.id,
        role: agent.role,
        backend: agent.backend,
        status: "succeeded",
        summary: payload.summary,
        keyFindings: payload.keyFindings,
        evidenceStatus: payload.evidenceStatus,
        artifacts: [
          ...payload.artifacts,
          ...artifacts,
          ...(!worktree && tirionRes.omegaSubagentSessionId
            ? [`omega-subagent:${tirionRes.omegaSubagentSessionId}`]
            : []),
        ],
        changedFiles,
        uncertainties: payload.uncertainties,
        recommendedNextSteps: payload.recommendedNextSteps,
        confidence: payload.confidence,
        durationMs: Date.now() - startMs,
        tokensUsed: tirionRes.usage.inputTokens + tirionRes.usage.outputTokens,
        tokensSaved: tirionRes.usage.tokensSaved,
        upstreamIds: agent.dependsOn,
        startedAt,
        finishedAt: new Date().toISOString(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        agentId: agent.id,
        role: agent.role,
        backend: agent.backend,
        status: "failed",
        summary: `Agent execution threw error: ${message}`,
        keyFindings: [],
        evidenceStatus: "inconclusive",
        artifacts: [],
        changedFiles: [],
        uncertainties: [],
        recommendedNextSteps: ["Review error and adapt plan in next cycle"],
        confidence: 0,
        durationMs: Date.now() - startMs,
        tokensUsed: 0,
        tokensSaved: 0,
        upstreamIds: agent.dependsOn,
        startedAt,
        finishedAt: new Date().toISOString(),
        error: message,
      };
    } finally {
      if (worktree && this.opts.worktreeManager && !preserveWorktree) {
        this.opts.worktreeManager.remove(worktree, { deleteBranch: true });
      }
    }
  }
}
