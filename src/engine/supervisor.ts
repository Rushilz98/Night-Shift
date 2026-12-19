import { join } from "node:path";
import {
  computeWeightedScore,
  type ExperimentExecutionResult,
  type ResearchTarget,
} from "../benchmarks/contract.js";
import {
  EvolutionMatrix,
  HypothesisGraph,
  ResearchJournal,
  computeConfigHash,
} from "../knowledge/index.js";
import { NightShiftLogger } from "../logging/night-shift-logger.js";
import { computeParetoFrontier, dominates, readMetricValue } from "../pareto/frontier.js";
import type { MatrixMetrics, MatrixRow, ResearchObjective } from "../schemas/index.js";
import {
  TIRION_JSON_SCHEMAS,
  TirionDiagnosisSchema,
  TirionPatchSummarySchema,
  evaluatePatchPolicy,
  runOmegaPatchGate,
  type TirionWorker,
  type WorktreeManager,
} from "../workers/index.js";
import type { ResearchBrain } from "./brain.js";
import {
  CheckpointStore,
  type CheckpointState,
  type PlannedExperiment,
} from "./checkpoint.js";
import { TechniqueKnowledgeBase } from "./cross-domain.js";
import { DecisionStore } from "./decision-store.js";

export interface SupervisorOptions {
  rootDir: string;
  knowledgeDir: string;
  stateDir: string;
  logPath: string;
  objective: ResearchObjective;
  target: ResearchTarget;
  brain?: ResearchBrain;
  worker: TirionWorker;
  worktreeManager?: WorktreeManager;
  /** Invoke Omega's native `delegated-work patch-capture` + `patch-policy-eval` receipt gate (default: true). */
  useOmegaPatchGate?: boolean;
  initialQueue?: PlannedExperiment[];
  runId?: string;
  echoLogs?: boolean;
  /** Stops after processing at most N steps (used to test crash/pause/resume deterministically). */
  maxStepsThisRun?: number;
}

export interface SecondaryWeakness {
  metricKey: string;
  label: string;
  baselineValue: number;
  currentValue: number;
  direction: "maximize" | "minimize";
  delta: number;
  severity: "low" | "medium" | "high";
}

export interface SupervisorRunSummary {
  runId: string;
  status: CheckpointState["status"];
  resumed: boolean;
  iterationsCompleted: number;
  duplicatesSkipped: number;
  pendingDecisions: number;
  frontierIterationIds: string[];
  secondaryWeaknesses: SecondaryWeakness[];
  checkpointPath: string;
  logPath: string;
}

function mergeMetrics(
  base: Partial<MatrixMetrics>,
  override?: Partial<MatrixMetrics>,
): MatrixMetrics {
  return {
    predictive: { ...(base.predictive ?? {}), ...(override?.predictive ?? {}) },
    efficiency: { ...(base.efficiency ?? {}), ...(override?.efficiency ?? {}) },
    complexity: { ...(base.complexity ?? {}), ...(override?.complexity ?? {}) },
    training: { ...(base.training ?? {}), ...(override?.training ?? {}) },
    resource: { ...(base.resource ?? {}), ...(override?.resource ?? {}) },
    robustness: { ...(base.robustness ?? {}), ...(override?.robustness ?? {}) },
    reliability: { ...(base.reliability ?? {}), ...(override?.reliability ?? {}) },
    cost: { ...(base.cost ?? {}), ...(override?.cost ?? {}) },
  };
}

/**
 * Monitors secondary metrics against the baseline so regressions in latency, VRAM,
 * variance, or OOD recall are surfaced even when the primary objective improves.
 */
export function detectSecondaryWeaknesses(
  objective: ResearchObjective,
  baseline: MatrixRow | undefined,
  current: MatrixRow | undefined,
): SecondaryWeakness[] {
  if (!baseline || !current || baseline.iterationId === current.iterationId) {
    return [];
  }

  const findings: SecondaryWeakness[] = [];
  for (const spec of objective.secondaryMetrics) {
    const baseVal = readMetricValue(baseline.metrics, spec.key);
    const currVal = readMetricValue(current.metrics, spec.key);
    if (baseVal === undefined || currVal === undefined || baseVal === 0) {
      continue;
    }
    const delta = currVal - baseVal;
    const worsened = spec.direction === "maximize" ? delta < 0 : delta > 0;
    if (!worsened) {
      continue;
    }
    const relChange = Math.abs(delta / baseVal);
    const severity: SecondaryWeakness["severity"] =
      relChange >= 0.25 ? "high" : relChange >= 0.1 ? "medium" : "low";

    findings.push({
      metricKey: spec.key,
      label: spec.label,
      baselineValue: baseVal,
      currentValue: currVal,
      direction: spec.direction,
      delta,
      severity,
    });
  }

  return findings.sort((a, b) => {
    const rank = { high: 3, medium: 2, low: 1 };
    return rank[b.severity] - rank[a.severity];
  });
}

/**
 * Core Project-Hypo Autonomous Research Supervisor.
 * Coordinates planning, dedup/rejected-hypothesis checks, isolated Tirion edits,
 * policy & eval gates, bounded failure recovery, HITL escalation, knowledge updates,
 * Pareto tracking, structured night-shift logging, and atomic crash-resume checkpoints.
 */
export class ResearchSupervisor {
  private readonly opts: SupervisorOptions;
  private readonly journal: ResearchJournal;
  private readonly matrix: EvolutionMatrix;
  private readonly graph: HypothesisGraph;
  private readonly techniques: TechniqueKnowledgeBase;
  private readonly checkpoints: CheckpointStore;
  private readonly decisions: DecisionStore;
  private readonly logger: NightShiftLogger;
  private readonly runId: string;

  constructor(opts: SupervisorOptions) {
    this.opts = opts;
    this.journal = new ResearchJournal(opts.knowledgeDir);
    this.matrix = new EvolutionMatrix(opts.knowledgeDir);
    this.graph = new HypothesisGraph(opts.knowledgeDir);
    this.techniques = new TechniqueKnowledgeBase(join(opts.knowledgeDir, "techniques.json"));
    this.checkpoints = new CheckpointStore(join(opts.stateDir, "checkpoint.json"));
    this.decisions = new DecisionStore(join(opts.stateDir, "decisions.json"));
    this.runId = opts.runId ?? `hypo-${Date.now()}`;
    this.logger = new NightShiftLogger({
      logPath: opts.logPath,
      runId: this.runId,
      echoToConsole: opts.echoLogs ?? false,
    });
  }

  async run(): Promise<SupervisorRunSummary> {
    const { state, resumed } = this.loadOrInitCheckpoint();
    this.logger.log({
      phase: "supervisor",
      agent: "omega-supervisor",
      severity: "info",
      event: resumed ? "run_resumed" : "run_started",
      message: resumed
        ? `Resumed run from checkpoint (${state.completedPlanIds.length} completed, ${state.pendingQueue.length} queued)`
        : `Started run for objective "${this.opts.objective.title}" (${state.pendingQueue.length} queued)`,
      refs: { objectiveId: this.opts.objective.id },
    });

    const maxIterations = this.opts.objective.budget.maxIterations;
    const maxStepsThisRun = this.opts.maxStepsThisRun ?? Number.POSITIVE_INFINITY;
    let stepsExecuted = 0;

    try {
      while (
        state.pendingQueue.length > 0 &&
        state.iterationCount < maxIterations &&
        stepsExecuted < maxStepsThisRun &&
        state.status === "running"
      ) {
        const planItem = state.pendingQueue.shift()!;
        stepsExecuted += 1;
        await this.executePlanItem(state, planItem);
        this.checkpoints.save(state);
      }

      if (state.status === "running" && state.pendingQueue.length === 0) {
        state.status = "completed";
        this.checkpoints.save(state);
      }

      return this.buildSummary(state, resumed);
    } finally {
      this.matrix.close();
    }
  }

  private loadOrInitCheckpoint(): { state: CheckpointState; resumed: boolean } {
    const existing = this.checkpoints.load();
    if (existing && existing.objectiveId === this.opts.objective.id) {
      if (existing.status === "stopped") {
        existing.status = "running";
      }
      return { state: existing, resumed: true };
    }

    const now = new Date().toISOString();
    const initial = this.checkpoints.save({
      version: 1,
      runId: this.runId,
      objectiveId: this.opts.objective.id,
      status: "running",
      iterationCount: 0,
      pendingQueue: [...(this.opts.initialQueue ?? [])],
      completedPlanIds: [],
      skippedDuplicateIds: [],
      retriesByPlanId: {},
      pendingDecisionIds: [],
      totalLlmTokensUsed: 0,
      totalLlmTokensSaved: 0,
      startedAt: now,
      updatedAt: now,
    });
    return { state: initial, resumed: false };
  }

  private async executePlanItem(state: CheckpointState, item: PlannedExperiment): Promise<void> {
    if (state.completedPlanIds.includes(item.id)) {
      return;
    }

    const configHash = computeConfigHash(item.config);
    const duplicate = this.matrix.findDuplicate(
      configHash,
      this.opts.target.splitHash,
      item.seed,
    );
    if (duplicate) {
      state.skippedDuplicateIds.push(item.id);
      this.logger.log({
        phase: "scheduler",
        agent: "omega-scheduler",
        severity: "info",
        event: "duplicate_skipped",
        message: `Skipped "${item.label}" — identical config+split+seed already recorded as ${duplicate.iterationId}`,
        refs: { planId: item.id, existingIterationId: duplicate.iterationId },
      });
      return;
    }

    const rejectedHits = this.graph.findSimilarRejected(`${item.question} ${item.hypothesis}`, 0.6);
    if (rejectedHits.length > 0 && !item.config.forceRetryRejected) {
      state.skippedDuplicateIds.push(item.id);
      this.logger.log({
        phase: "scheduler",
        agent: "omega-critic",
        severity: "warn",
        event: "rejected_hypothesis_skipped",
        message: `Skipped "${item.label}" — matches previously rejected node ${rejectedHits[0]!.node.id}`,
        refs: { planId: item.id, rejectedNodeId: rejectedHits[0]!.node.id },
      });
      return;
    }

    const iterationId = `iter-${String(state.iterationCount + 1).padStart(3, "0")}-${item.id}`;
    if (item.requiresTirionEdit && !this.opts.worktreeManager) {
      this.recordPolicyViolation(state, item, iterationId, [
        "Refused to run Tirion edit without an isolated WorktreeManager.",
      ]);
      return;
    }
    const worktree = this.opts.worktreeManager?.create(iterationId);
    const workdir = worktree?.path ?? this.opts.rootDir;

    let llmInputTokens = 0;
    let llmOutputTokens = 0;
    let llmTokensSaved = 0;

    try {
      // Optional Tirion code edit inside isolated worktree + protected-path policy gate
      if (item.requiresTirionEdit) {
        const editRes = await this.opts.worker.run(
          {
            prompt: item.tirionPrompt ?? `Implement experiment "${item.label}": ${item.hypothesis}`,
            cwd: workdir,
            mode: "build",
            outputSchema: TIRION_JSON_SCHEMAS.patchSummary,
            ephemeral: true,
          },
          TirionPatchSummarySchema,
        );
        llmInputTokens += editRes.usage.inputTokens;
        llmOutputTokens += editRes.usage.outputTokens;
        llmTokensSaved += editRes.usage.tokensSaved;
        state.totalLlmTokensUsed += editRes.usage.inputTokens + editRes.usage.outputTokens;
        state.totalLlmTokensSaved += editRes.usage.tokensSaved;

        if (editRes.status !== "succeeded") {
          this.logger.log({
            phase: "worker",
            agent: "tirion-gpt-6-luna",
            severity: "error",
            event: "tirion_edit_failed",
            message: `Tirion failed on "${item.label}" (status=${editRes.status})`,
            durationMs: editRes.durationMs,
            tokensUsed: editRes.usage.inputTokens + editRes.usage.outputTokens,
            tokensSaved: editRes.usage.tokensSaved,
            refs: { planId: item.id },
          });
          await this.handleFailure(state, item, iterationId, editRes.stderr || editRes.status, undefined);
          return;
        }

        if (worktree) {
          const useOmegaGate = this.opts.useOmegaPatchGate ?? true;
          const policy = useOmegaGate
            ? runOmegaPatchGate(worktree.path, {
                protectedPaths: this.opts.target.protectedPaths,
                storePath: join(this.opts.rootDir, ".omega", "delegated-work.json"),
              })
            : evaluatePatchPolicy(worktree.path, {
                protectedPaths: this.opts.target.protectedPaths,
              });
          if (!policy.passed) {
            this.recordPolicyViolation(state, item, iterationId, policy.findings.map((f) => f.message));
            return;
          }
        }
      }

      // Execute experiment via pluggable benchmark contract
      const execResult = await this.opts.target.runExperiment({
        iterationId,
        config: item.config,
        seed: item.seed,
        worktreePath: workdir,
      });

      if (execResult.status === "failed") {
        await this.handleFailure(
          state,
          item,
          iterationId,
          execResult.errorMessage ?? "Experiment execution failed",
          execResult.errorTraceback,
        );
        return;
      }

      // Independent verification gate
      const verifyRes = await this.opts.target.verifyResult({
        iterationId,
        config: item.config,
        seed: item.seed,
        worktreePath: workdir,
        artifactPath: execResult.artifactPath,
        reportedMetrics: execResult.metrics,
      });

      const mergedMetrics = mergeMetrics(execResult.metrics, verifyRes.verifiedMetrics);
      const gitCommit = this.opts.worktreeManager?.getHeadCommit(workdir) ?? "untracked";
      const matrixRow = this.matrix.record({
        iterationId,
        objectiveId: this.opts.objective.id,
        parentIterationId: item.parentIterationId ?? state.baselineIterationId ?? null,
        timestamp: new Date().toISOString(),
        label: item.label,
        configHash,
        config: item.config,
        gitCommit,
        datasetVersion: this.opts.target.datasetVersion,
        splitHash: this.opts.target.splitHash,
        evalProtocolVersion: this.opts.target.evalProtocolVersion,
        seed: item.seed,
        batchSize: typeof item.config.batchSize === "number" ? item.config.batchSize : undefined,
        hardware: this.opts.target.hardware,
        cost: {
          computeSeconds: execResult.cost.computeSeconds ?? 0,
          estimatedComputeUsd: execResult.cost.estimatedComputeUsd ?? 0,
          llmInputTokens,
          llmOutputTokens,
          llmTokensSaved,
          estimatedLlmUsd: execResult.cost.estimatedLlmUsd ?? 0,
          modelUsed: item.requiresTirionEdit ? "tirion:gpt-6-luna" : "omega:claude-sonnet-5",
        },
        metrics: mergedMetrics,
        verificationStatus: verifyRes.verificationStatus,
        notes: verifyRes.findings.join("; "),
      });

      state.iterationCount += 1;
      state.completedPlanIds.push(item.id);
      if (!state.baselineIterationId) {
        state.baselineIterationId = iterationId;
      }

      const verdict = this.evaluateOutcomeVerdict(state, matrixRow, verifyRes.verified);
      this.recordKnowledgeOutcome(item, matrixRow, verifyRes, verdict);
      this.updateBestIteration(state, matrixRow);

      this.logger.log({
        phase: "experiment",
        agent: "omega-verifier",
        severity: verifyRes.verified ? "milestone" : "warn",
        event: verifyRes.verified ? "iteration_verified" : "iteration_rejected",
        message: `${item.label} (${iterationId}) -> verification=${verifyRes.verificationStatus}, verdict=${verdict}`,
        tokensUsed: llmInputTokens + llmOutputTokens,
        tokensSaved: llmTokensSaved,
        refs: { iterationId, planId: item.id, configHash },
      });
    } finally {
      if (worktree && this.opts.worktreeManager) {
        this.opts.worktreeManager.remove(worktree, { deleteBranch: true });
      }
    }
  }

  private evaluateOutcomeVerdict(
    state: CheckpointState,
    current: MatrixRow,
    verified: boolean,
  ): "supported" | "partial" | "rejected" | "inconclusive" {
    if (!verified) {
      return "rejected";
    }
    if (!state.baselineIterationId || state.baselineIterationId === current.iterationId) {
      return "supported";
    }
    const baseline = this.matrix.getById(state.baselineIterationId);
    if (!baseline) {
      return "inconclusive";
    }
    const objectives = this.opts.objective.primaryMetrics;
    if (dominates(current, baseline, objectives)) {
      return "supported";
    }
    if (dominates(baseline, current, objectives)) {
      return "rejected";
    }
    // Non-dominated relative to baseline -> genuine multi-objective trade-off
    const anyImproved = objectives.some((obj) => {
      const baseVal = readMetricValue(baseline.metrics, obj.key);
      const currVal = readMetricValue(current.metrics, obj.key);
      if (baseVal === undefined || currVal === undefined) {
        return false;
      }
      return obj.direction === "maximize" ? currVal > baseVal : currVal < baseVal;
    });
    return anyImproved ? "partial" : "inconclusive";
  }

  private computeRelativeScore(baseline: MatrixRow | undefined, candidate: MatrixRow): number | undefined {
    if (!baseline) {
      return computeWeightedScore(candidate.metrics, this.opts.objective.primaryMetrics);
    }
    let totalWeight = 0;
    let weightedSum = 0;
    for (const obj of this.opts.objective.primaryMetrics) {
      const baseVal = readMetricValue(baseline.metrics, obj.key);
      const currVal = readMetricValue(candidate.metrics, obj.key);
      if (baseVal === undefined || currVal === undefined || baseVal === 0) {
        continue;
      }
      const relDelta = (currVal - baseVal) / Math.abs(baseVal);
      const signedDelta = obj.direction === "maximize" ? relDelta : -relDelta;
      weightedSum += signedDelta * obj.weight;
      totalWeight += obj.weight;
    }
    return totalWeight > 0 ? weightedSum / totalWeight : undefined;
  }

  private updateBestIteration(state: CheckpointState, candidate: MatrixRow): void {
    if (candidate.verificationStatus !== "verified") {
      return;
    }
    if (!state.bestIterationId) {
      state.bestIterationId = candidate.iterationId;
      return;
    }
    const baseline = state.baselineIterationId
      ? this.matrix.getById(state.baselineIterationId)
      : undefined;
    const currentBest = this.matrix.getById(state.bestIterationId);
    if (!currentBest) {
      state.bestIterationId = candidate.iterationId;
      return;
    }
    const bestScore = this.computeRelativeScore(baseline, currentBest);
    const candScore = this.computeRelativeScore(baseline, candidate);
    if (candScore !== undefined && (bestScore === undefined || candScore > bestScore)) {
      state.bestIterationId = candidate.iterationId;
    }
  }

  private recordKnowledgeOutcome(
    item: PlannedExperiment,
    row: MatrixRow,
    verifyRes: { verified: boolean; findings: string[] },
    verdict: "supported" | "partial" | "rejected" | "inconclusive",
  ): void {
    const now = new Date().toISOString();
    const nodeId = item.hypothesisNodeId ?? `h-${row.iterationId}`;
    this.graph.addNode({
      id: nodeId,
      kind: "intervention",
      title: item.label,
      summary: `${item.question} — ${item.hypothesis}`,
      domain: item.domain,
      verdict,
      evidenceStatus: verifyRes.verified ? "verified" : "inconclusive",
      tags: item.crossDomainTechniqueId ? ["cross-domain", item.crossDomainTechniqueId] : [item.domain],
      createdAt: now,
      updatedAt: now,
      metadata: {
        iterationId: row.iterationId,
        configHash: row.configHash,
      },
    });

    if (item.crossDomainTechniqueId) {
      const tech = this.techniques.listAll().find((t) => t.id === item.crossDomainTechniqueId);
      if (tech) {
        this.techniques.upsert({
          ...tech,
          empiricalNotes: [...tech.empiricalNotes, `${row.iterationId}: verdict=${verdict}`],
          updatedAt: now,
        });
      }
    }

    this.journal.append({
      id: `j-${row.iterationId}`,
      timestamp: now,
      objectiveId: this.opts.objective.id,
      question: item.question,
      hypothesis: item.hypothesis,
      rationale: item.rationale,
      changes: [JSON.stringify(item.config)],
      experimentSetup: `seed=${row.seed}, dataset=${row.datasetVersion}, hw=${row.hardware.device}`,
      results: JSON.stringify(row.metrics),
      interpretation: verifyRes.verified
        ? `Independent verification passed; outcome classified as ${verdict}.`
        : `Verification rejected: ${verifyRes.findings.join("; ")}`,
      limitations: verifyRes.verified ? [] : verifyRes.findings,
      lessonsLearned: [
        verdict === "rejected"
          ? `Avoid repeating "${item.label}" without addressing root cause.`
          : `Record "${item.label}" in Pareto comparison set.`,
      ],
      outcome:
        verdict === "supported" || verdict === "partial"
          ? "success"
          : verdict === "rejected"
            ? "failure"
            : "inconclusive",
      evidenceStatus: verifyRes.verified ? "verified" : "inconclusive",
      decisionTaken:
        verdict === "supported"
          ? "Keep candidate"
          : verdict === "partial"
            ? "Keep on Pareto frontier (trade-off)"
            : verdict === "rejected"
              ? "Reject candidate"
              : "Mark inconclusive",
      relatedEntryIds: [],
      relatedHypothesisIds: [nodeId],
      matrixIterationId: row.iterationId,
    });
  }

  private recordPolicyViolation(
    state: CheckpointState,
    item: PlannedExperiment,
    iterationId: string,
    messages: string[],
  ): void {
    state.completedPlanIds.push(item.id);
    const decision = this.decisions.add({
      id: `dec-policy-${iterationId}`,
      createdAt: new Date().toISOString(),
      reason: "methodological_risk",
      title: `Policy gate blocked edit in "${item.label}"`,
      summary: messages.join("; "),
      options: ["Discard patch and continue", "Review and redefine protected scope"],
      recommendation: "Discard patch and continue",
      status: "pending",
    });
    state.pendingDecisionIds.push(decision.id);

    this.logger.log({
      phase: "policy",
      agent: "omega-policy-gate",
      severity: "decision",
      event: "policy_violation_blocked",
      message: `Blocked "${item.label}" and rolled back worktree: ${messages.join("; ")}`,
      refs: { iterationId, decisionId: decision.id },
    });
  }

  private async handleFailure(
    state: CheckpointState,
    item: PlannedExperiment,
    iterationId: string,
    errorMessage: string,
    traceback: string | undefined,
  ): Promise<void> {
    const retriesUsed = state.retriesByPlanId[item.id] ?? 0;
    const maxRetries = this.opts.objective.budget.maxRetriesPerIssue;

    this.logger.log({
      phase: "recovery",
      agent: "tirion-debugger",
      severity: "error",
      event: "experiment_failed",
      message: `"${item.label}" failed (attempt ${retriesUsed + 1}/${maxRetries + 1}): ${errorMessage}`,
      refs: { planId: item.id, iterationId },
    });

    // Ask Tirion (read-only ask mode) for structured root-cause diagnosis
    const diagResult = await this.opts.worker.run(
      {
        prompt: `Diagnose this failure and propose a safe minimal fix that does not alter the scientific objective.\nError: ${errorMessage}\nTraceback: ${traceback ?? "none"}\nConfig: ${JSON.stringify(item.config)}`,
        cwd: this.opts.rootDir,
        mode: "ask",
        outputSchema: TIRION_JSON_SCHEMAS.diagnosis,
        ephemeral: true,
      },
      TirionDiagnosisSchema,
    );
    state.totalLlmTokensUsed += diagResult.usage.inputTokens + diagResult.usage.outputTokens;
    state.totalLlmTokensSaved += diagResult.usage.tokensSaved;

    const diagnosis = diagResult.structuredOutput;
    const canRetry =
      retriesUsed < maxRetries &&
      diagnosis !== undefined &&
      !diagnosis.requiresHumanDecision;

    if (canRetry) {
      state.retriesByPlanId[item.id] = retriesUsed + 1;
      const retryItem: PlannedExperiment = {
        ...item,
        id: item.id,
        label: `${item.label} (recovery #${retriesUsed + 1})`,
        config: {
          ...item.config,
          fixApplied: true,
          batchSize:
            diagnosis.errorCategory === "oom_or_resource" && typeof item.config.batchSize === "number"
              ? Math.max(8, Math.floor(item.config.batchSize / 2))
              : item.config.batchSize,
        },
        rationale: `${item.rationale} | Recovery fix: ${diagnosis.proposedFix}`,
      };
      state.pendingQueue.unshift(retryItem);
      this.logger.log({
        phase: "recovery",
        agent: "tirion-debugger",
        severity: "info",
        event: "recovery_scheduled",
        message: `Scheduled retry #${retriesUsed + 1} for "${item.label}": ${diagnosis.proposedFix}`,
        tokensUsed: diagResult.usage.inputTokens + diagResult.usage.outputTokens,
        tokensSaved: diagResult.usage.tokensSaved,
        refs: { planId: item.id, category: diagnosis.errorCategory },
      });
      return;
    }

    // Exhausted retries or major human decision required -> escalate cleanly
    state.completedPlanIds.push(item.id);
    const decision = this.decisions.add({
      id: `dec-recovery-${iterationId}`,
      createdAt: new Date().toISOString(),
      reason: "recovery_exhausted",
      title: `Recovery exhausted for "${item.label}"`,
      summary: diagnosis
        ? `${errorMessage} | Diagnosis: ${diagnosis.rootCause} | Proposed: ${diagnosis.proposedFix}`
        : errorMessage,
      options: [
        "Try an alternative method/architecture",
        "Adjust hardware/resource budget and retry",
        "Skip this branch and keep remaining queue",
      ],
      recommendation: "Try an alternative method/architecture",
      status: "pending",
    });
    state.pendingDecisionIds.push(decision.id);

    this.journal.append({
      id: `j-fail-${iterationId}-${retriesUsed}`,
      timestamp: new Date().toISOString(),
      objectiveId: this.opts.objective.id,
      question: item.question,
      hypothesis: item.hypothesis,
      rationale: item.rationale,
      changes: [],
      experimentSetup: `seed=${item.seed}, attempt=${retriesUsed + 1}`,
      results: `FAILED: ${errorMessage}`,
      interpretation: diagnosis?.rootCause ?? "Unresolved failure; escalated to researcher.",
      limitations: [traceback ?? errorMessage],
      lessonsLearned: ["Preserved failure record and escalated via DecisionRequest."],
      outcome: "failure",
      evidenceStatus: "verified",
      decisionTaken: `Escalated (${decision.id})`,
      relatedEntryIds: [],
      relatedHypothesisIds: [],
    });

    this.logger.log({
      phase: "recovery",
      agent: "omega-supervisor",
      severity: "decision",
      event: "decision_requested",
      message: `Escalated "${item.label}" after ${retriesUsed + 1} attempts (${decision.id})`,
      refs: { planId: item.id, decisionId: decision.id },
    });
  }

  private buildSummary(state: CheckpointState, resumed: boolean): SupervisorRunSummary {
    const allRows = this.matrix.listAll(this.opts.objective.id);
    const pareto = computeParetoFrontier(allRows, this.opts.objective.primaryMetrics, {
      requireVerified: true,
    });
    const baseline = state.baselineIterationId ? this.matrix.getById(state.baselineIterationId) : undefined;
    const best = state.bestIterationId ? this.matrix.getById(state.bestIterationId) : undefined;
    const secondaryWeaknesses = detectSecondaryWeaknesses(this.opts.objective, baseline, best);

    return {
      runId: state.runId,
      status: state.status,
      resumed,
      iterationsCompleted: state.iterationCount,
      duplicatesSkipped: state.skippedDuplicateIds.length,
      pendingDecisions: this.decisions.listPending().length,
      frontierIterationIds: pareto.frontier.map((r) => r.iterationId),
      secondaryWeaknesses,
      checkpointPath: this.checkpoints.getFilePath(),
      logPath: this.logger.getLogPath(),
    };
  }
}

export type { ExperimentExecutionResult };
