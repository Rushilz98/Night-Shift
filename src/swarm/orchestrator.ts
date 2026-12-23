import { join } from "node:path";
import type { ResearchBrain } from "../engine/brain.js";
import { TechniqueKnowledgeBase } from "../engine/cross-domain.js";
import { DecisionStore } from "../engine/decision-store.js";
import { HypothesisGraph } from "../knowledge/hypothesis-graph.js";
import { ResearchJournal } from "../knowledge/journal.js";
import { EvolutionMatrix } from "../knowledge/matrix.js";
import { NightShiftLogger } from "../logging/night-shift-logger.js";
import type { ResearchObjective } from "../schemas/index.js";
import type { TirionWorker, WorktreeManager } from "../workers/index.js";
import { SwarmCheckpointStore } from "./checkpoint.js";
import { validateSwarmDag } from "./dag.js";
import { SwarmDagExecutor } from "./executor.js";
import {
  SwarmLimitsSchema,
  SwarmPlanSchema,
  SwarmReflectionSchema,
  type SwarmCheckpoint,
  type SwarmCycleRecord,
  type SwarmLimits,
  type SwarmLimitsInput,
  type SwarmPlan,
  type SwarmReflection,
} from "./schema.js";

export interface SwarmOrchestratorOptions {
  rootDir: string;
  knowledgeDir: string;
  stateDir: string;
  logPath: string;
  objective: ResearchObjective;
  limits?: SwarmLimitsInput;
  brain: ResearchBrain;
  worker: TirionWorker;
  worktreeManager?: WorktreeManager;
  /** When true, all agents execute directly in `rootDir` with zero git worktree isolation. */
  allowSharedWorkspace?: boolean;
  runId?: string;
  echoLogs?: boolean;
  /** Stops mid-DAG after finishing N agents this invocation (for crash/resume testing). */
  maxAgentsThisRun?: number;
}

export interface SwarmOrchestratorSummary {
  runId: string;
  status: SwarmCheckpoint["status"];
  resumed: boolean;
  cyclesCompleted: number;
  totalAgentsSpawned: number;
  pendingDecisions: number;
  totalTokensUsed: number;
  totalTokensSaved: number;
  checkpointPath: string;
  logPath: string;
}

/**
 * Builds a compact, token-efficient snapshot of current research knowledge
 * so the Orchestrator invents the next dynamic agent DAG from real evidence.
 */
export function buildResearchStateSnapshot(params: {
  objective: ResearchObjective;
  journal: ResearchJournal;
  matrix: EvolutionMatrix;
  graph: HypothesisGraph;
  techniques: TechniqueKnowledgeBase;
  decisions: DecisionStore;
  priorCycles: SwarmCycleRecord[];
}): string {
  const recentJournal = params.journal.readAll().slice(-5).map((entry) => ({
    id: entry.id,
    outcome: entry.outcome,
    question: entry.question,
    decision: entry.decisionTaken,
    lessons: entry.lessonsLearned,
  }));
  const matrixRows = params.matrix.listAll(params.objective.id).slice(-6).map((row) => ({
    iterationId: row.iterationId,
    label: row.label,
    verification: row.verificationStatus,
    metrics: row.metrics,
  }));
  const graphState = params.graph.getState();
  const rejectedNodes = graphState.nodes
    .filter((n) => n.verdict === "rejected" || n.verdict === "inconclusive")
    .slice(-8)
    .map((n) => ({ id: n.id, title: n.title, verdict: n.verdict }));
  const supportedNodes = graphState.nodes
    .filter((n) => n.verdict === "supported" || n.verdict === "partial")
    .slice(-8)
    .map((n) => ({ id: n.id, title: n.title, verdict: n.verdict }));
  const techniqueNames = params.techniques.listAll().map((t) => `${t.id} (${t.sourceDomain})`);
  const pendingDecisions = params.decisions.listPending().map((d) => ({
    id: d.id,
    title: d.title,
    reason: d.reason,
  }));
  const resolvedDecisions = params.decisions
    .listAll()
    .filter((d) => d.status !== "pending")
    .slice(-10)
    .map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      recommendation: d.recommendation,
      humanResponse: d.humanResponse,
      resolvedAt: d.resolvedAt,
    }));
  const recentCutoff = Math.max(0, params.priorCycles.length - 15);
  const cycleHistory = params.priorCycles.map((c, idx) =>
    idx < recentCutoff
      ? {
          cycle: c.cycle,
          reasoning: c.plan.reasoningSummary,
          reflection: c.reflection?.summary,
        }
      : {
          cycle: c.cycle,
          reasoning: c.plan.reasoningSummary,
          agents: c.plan.agents.map((a) => ({
            id: a.id,
            displayName: a.displayName,
            role: a.role,
            backend: a.backend,
            status: c.agentStatuses[a.id],
            summary: c.agentResults[a.id]?.summary,
          })),
          reflection: c.reflection?.summary,
        },
  );

  return JSON.stringify(
    {
      objective: {
        id: params.objective.id,
        title: params.objective.title,
        description: params.objective.description,
        primaryMetrics: params.objective.primaryMetrics,
        secondaryMetrics: params.objective.secondaryMetrics,
        constraints: params.objective.constraints,
        protectedPaths: params.objective.protectedPaths,
      },
      recentJournal,
      recentIterations: matrixRows,
      rejectedOrInconclusiveHypotheses: rejectedNodes,
      supportedOrPartialHypotheses: supportedNodes,
      techniqueKb: techniqueNames,
      pendingDecisions,
      resolvedDecisions,
      priorCycles: cycleHistory,
    },
    null,
    2,
  );
}

function buildPlanPrompt(
  cycle: number,
  snapshot: string,
  limits: SwarmLimits,
  allowSharedWorkspace = false,
): string {
  return [
    `# Cycle ${cycle} Execution Plan Request`,
    `Limits: cycle ${cycle} of ${limits.maxCycles} | maxAgents=${limits.maxAgentsPerCycle} | maxConcurrency=${limits.maxConcurrency}`,
    "",
    "This is a read-only planning step. Please design a dynamic team of specialist sub-agents for our TypeScript DAG scheduler to execute on the user's research objective.",
    "Do not edit any files. You may inspect the repository briefly if helpful to ground your plan, then provide your final plan as a ```json ... ``` code block matching the schema below.",
    "",
    "## Scheduling & Safety Rules",
    "1. CREATE (spawn): Invent precise, task-specific specialist roles grounded in the objective and snapshot. Never use generic filler roles or repeat a fixed template.",
    "2. PARALLELIZE: Give independent sub-agents `dependsOn: []` so the scheduler launches them immediately in parallel.",
    "3. CHAIN (depend): Give a sub-agent `dependsOn: [\"upstream_id\", ...]` whenever it needs another agent's findings, diagnosis, or patch. Upstream structured results are auto-injected into its prompt.",
    "4. STOP CONDITION: Give every sub-agent an explicit `stopCondition` telling it when to halt early and report a blocker instead of wasting compute or tokens.",
    "5. REVOKE / REPLACE: When prior evidence makes an approach obsolete or repeatedly failing, do not re-spawn it; design a replacement role.",
    "6. ESCALATE: Do not unilaterally alter the scientific objective or accept major trade-offs without flagging pros/cons for human review.",
    "",
    "## Worker Backend Routing",
    '- "omega-claude" (high-reasoning, NO filesystem): problem abstraction, cross-domain literature synthesis, experimental design, major pros/cons analysis, and synthesis over provided/upstream context. Do NOT assign code-diff, worktree, or test-execution audits to omega-claude — it has no disk access and will reject with insufficient evidence.',
    allowSharedWorkspace
      ? '- "tirion-gpt" (fast code/execution worker WITH filesystem): multi-file repository inspection, implementing changes, running Python/DuckDB/PyTorch/GPU training directly in the shared repository root (NO git worktrees — every agent sees every file immediately), running tests, and debugging.'
      : '- "tirion-gpt" (fast code/execution worker WITH filesystem): multi-file repository inspection, implementing changes, writing patches in isolated git worktrees, refactoring, running targeted tests, verifying actual git diffs/worktrees, and stack-trace debugging.',
    allowSharedWorkspace
      ? 'Use `mode: "build"` with `requiresWorktree: false` whenever an agent writes files or runs experiments directly in the shared repo root. Use `mode: "ask"` or `"plan"` for read-only analysis.'
      : 'Use `mode: "build"` + `requiresWorktree: true` whenever an agent writes files. Use `mode: "ask"` or `"plan"` for read-only analysis.',
    "",
    "## Quality Rules",
    "- Avoid repeating any hypothesis listed in `rejectedOrInconclusiveHypotheses` unless you state exactly what materially changed.",
    "- Every spawned agent needs concrete `taskPrompt` instructions and measurable `successCriteria`.",
    "- Include balanced `prosAndCons` (`pros`, `cons`, `risks`) for the cycle plan.",
    "- Keep the team minimal: spawn only agents that add distinct information or execution value.",
    "- Avoid redundant file reads: instruct non-editing agents to rely on already-verified upstream findings (and attached `patch-diff` artifacts) rather than re-reading unchanged files.",
    "- Protected evaluation files and splits are strictly read-only.",
    "- Set `timeoutSeconds` generously according to workload: ~300 for quick reads/audits, 900-1800 for large data processing, and 1800-3600 for GPU training, multi-seed sweeps, or Optuna runs. If a prior agent timed out, increase its `timeoutSeconds` or split the work into cached steps instead of retrying blindly.",
    "- Cap Phase 1 schema/data auditing at **2 cycles**: prefer DuckDB/Parquet over pure Python CSV loops, save one compact JSON summary (`data/processed/` or `reports/`) so later cycles reuse verified facts instead of re-scanning raw data, and move promptly into feature engineering and modeling.",
    "- When binary outcome columns lack cutoff/censoring metadata during an autonomous run, proceed with **provisional exploratory endpoints** (documenting those limitations explicitly) rather than deadlocking on `NO-GO` waiting for human approval.",
    "- Do NOT waste cycles re-running SHA-256 hash forensics, timestamp-receipt audits, or cross-checking old artifacts when the files already exist in the shared workspace — simply read/run the real files and move straight to modeling, GPU training, ablations, error analysis, charts, and the report.",
    "- In shared-workspace mode, the scheduler runs at most **1 `mode: \"build\"` writer at a time** (while read-only agents run in parallel) so two agents never overwrite the same file. Give training/data jobs generous `timeoutSeconds` (1800-3600) and wait calmly for completion instead of spawning duplicate retries.",
    "- **APPROVED DECISIONS RULE:** Any entry in `resolvedDecisions` with `status: \"approved\"` IS ALREADY AUTHORIZED. NEVER re-ask it, NEVER spawn an authorization-intake/gate agent to check for approval, and proceed immediately using its `recommendation` / `humanResponse`.",
    allowSharedWorkspace
      ? "- All agents share the SAME workspace folder directly — do NOT create git worktrees, do NOT check patch-capture receipts or `.omega/delegated-work.json`, and do NOT block on generated binary/CSV/JSON output sizes."
      : "- Store generated binary artifacts (`*.parquet`, `*.pt`, `*.pth`, `*.png`) in gitignored paths and review patches as **source-only**; verify generated binaries via SHA-256 hash and row count instead of failing the patch gate.",
    "",
    "## Research State Snapshot",
    snapshot,
    "",
    "## Output Format",
    "Give every new agent a distinct, varied, uncommon 1-word `displayName` (draw from diverse international first names, historical scientists, or crisp callsigns — avoid overused defaults like Nova, Aria, Clara, Mira, Iris, Atlas, Forge, Vale, or Grit, and NEVER reuse a `displayName` already listed in `priorCycles` unless you are explicitly reusing that exact same agent `id`). Keep `role` as the full specialist title.",
    allowSharedWorkspace
      ? "REUSE: If a specialist from `priorCycles` already has the right context, reuse its exact `id` and `displayName`. Every agent reads and writes directly in the SAME shared repository folder — zero worktree switching, zero missing-file handoffs."
      : "REUSE: If a specialist from `priorCycles` already has the right context or worktree, reuse its exact `id` and `displayName` — the scheduler automatically re-attaches that agent's existing git worktree with all uncommitted edits intact instead of creating an empty copy of main. Otherwise spawn a new specialist with a new `id`.",
    "Include a single ```json ... ``` block matching this schema (our parser extracts it automatically):",
    "```json",
    `{"cycle":${cycle},"reasoningSummary":"why this team and DAG topology now","prosAndCons":{"pros":["..."],"cons":["..."],"risks":["..."]},"agents":[{"id":"short-kebab-id","displayName":"ShortName","role":"Specific Specialist Title","objective":"clear mission","backend":"omega-claude|tirion-gpt","mode":"ask|plan|build","taskPrompt":"exact self-contained instructions authored for this agent","successCriteria":["measurable check"],"expectedOutputKind":"research_note|cross_domain_proposal|code_patch|diagnosis|critique|synthesis|experiment_spec","dependsOn":[],"inputArtifacts":[],"requiresWorktree":false,"timeoutSeconds":1200,"stopCondition":"when this sub-agent must stop early","rationale":"why this agent is needed now"}]}`,
    "```",
  ].join("\n");
}

function buildReflectionPrompt(
  cycle: SwarmCycleRecord,
  limits: SwarmLimits,
  resolvedDecisions: Array<{
    id: string;
    title: string;
    status: string;
    recommendation?: string;
    humanResponse?: string;
  }> = [],
): string {
  const resultsSummary = cycle.plan.agents.map((agent) => {
    const res = cycle.agentResults[agent.id];
    return {
      id: agent.id,
      role: agent.role,
      backend: agent.backend,
      status: cycle.agentStatuses[agent.id],
      dependsOn: agent.dependsOn,
      summary: res?.summary,
      keyFindings: res?.keyFindings,
      evidenceStatus: res?.evidenceStatus,
      uncertainties: res?.uncertainties,
      error: res?.error,
    };
  });

  return [
    `# Post-Cycle Review Request — Cycle ${cycle.cycle} of ${limits.maxCycles}`,
    "",
    "Review the completed sub-agents' results below critically. Separate verified evidence from hypotheses, assumptions, and open uncertainty.",
    "Do not edit any files. Choose the next lifecycle action for our TypeScript scheduler:",
    '- "spawn_next_cycle": meaningful autonomous progress remains and safe next experiments/investigations are clear.',
    '- "request_human_decision": a major direction change, major pros/cons trade-off, exhausted failure, missing resource, or methodological risk requires researcher sign-off.',
    '- "complete": the objective is sufficiently answered with verified evidence.',
    '- "stop": further autonomous cycles would waste compute/tokens or hit a hard blocker; terminate cleanly.',
    "List any agent IDs in `revokeAgentIds` that should not be carried forward.",
    "",
    "## Cycle Plan Reasoning",
    cycle.plan.reasoningSummary,
    "",
    "## Agent Results",
    JSON.stringify(resultsSummary, null, 2),
    "",
    ...(resolvedDecisions.length > 0
      ? [
          "## Already Resolved Decisions (DO NOT re-ask these)",
          JSON.stringify(resolvedDecisions, null, 2),
          "",
        ]
      : []),
    "## Output Format",
    "Write `summary` as a clear, concise, conversational update directly to the user (like a teammate reporting back in chat): cover what was found or changed, include exact figures/metrics (or a short markdown table) ONLY when actually measured, and state clearly what is left or happening next. Avoid robotic boilerplate.",
    "Use only as much time and as many cycles as the task requires: complete with `action: \"complete\"` ONLY when the FULL user objective and all required phases/checks are verified — NEVER return `action: \"complete\"` just because an intermediate recovery step, bug fix, or single sub-pipeline succeeded while broader research, modeling, GPU training, ablation, or reporting tasks remain open. Do NOT loop extra cycles doing SHA-256 hash forensics, timestamp-receipt verification, or re-packaging evidence for a filesystem-free `omega-claude` auditor — either move straight to the next experiment/research phase or assign a `tirion-gpt` worker that reads the shared workspace directly. Do NOT call `request_human_decision` for routine defaults, algorithm comparisons, missing outcome cutoff metadata (treat as provisional exploratory endpoints with explicit caveats), or a question/trade-off already approved or auto-approved in a prior cycle. Only use `request_human_decision` for genuinely irreversible or ambiguous blockers.",
    "Include a single ```json ... ``` block matching this schema (our parser extracts it automatically):",
    "```json",
    '{"action":"spawn_next_cycle|request_human_decision|complete|stop","summary":"...","verifiedFindings":["..."],"openUncertainties":["..."],"prosAndCons":{"pros":["..."],"cons":["..."],"risks":["..."]},"revokeAgentIds":[],"stopReason":"optional","nextFocus":"optional","decisionRequest":{"reason":"major_direction_change|ambiguous_objective|missing_resource|recovery_exhausted|methodological_risk","title":"...","summary":"...","options":["..."],"recommendation":"...","impactIfDeferred":"..."}}',
    "```",
  ].join("\n");
}

/**
 * Adaptive multi-cycle Dynamic DAG Swarm Orchestrator.
 * Invents specialist agents and writes their prompts fresh every cycle,
 * runs independent branches in parallel with automatic dependency handoffs,
 * checkpoints every agent completion for crash recovery, and escalates major P&C decisions.
 */
export class DynamicSwarmOrchestrator {
  private readonly opts: SwarmOrchestratorOptions;
  private readonly limits: SwarmLimits;
  private readonly journal: ResearchJournal;
  private readonly matrix: EvolutionMatrix;
  private readonly graph: HypothesisGraph;
  private readonly techniques: TechniqueKnowledgeBase;
  private readonly decisions: DecisionStore;
  private readonly checkpoints: SwarmCheckpointStore;
  private readonly logger: NightShiftLogger;
  private readonly runId: string;
  private activeExecutor?: SwarmDagExecutor;
  private stopRequested = false;
  private stopReason = "";

  constructor(opts: SwarmOrchestratorOptions) {
    this.opts = opts;
    this.limits = SwarmLimitsSchema.parse(opts.limits ?? {});
    this.journal = new ResearchJournal(opts.knowledgeDir);
    this.matrix = new EvolutionMatrix(opts.knowledgeDir);
    this.graph = new HypothesisGraph(opts.knowledgeDir);
    this.techniques = new TechniqueKnowledgeBase(join(opts.knowledgeDir, "techniques.json"));
    this.decisions = new DecisionStore(join(opts.stateDir, "decisions.json"));
    this.checkpoints = new SwarmCheckpointStore(join(opts.stateDir, "swarm-checkpoint.json"));
    this.runId = opts.runId ?? `swarm-${Date.now()}`;
    this.logger = new NightShiftLogger({
      logPath: opts.logPath,
      runId: this.runId,
      echoToConsole: opts.echoLogs ?? false,
    });
  }

  /**
   * Requests a graceful stop: stops launching new waves/agents while letting
   * currently executing agents finish and persist cleanly to checkpoint.
   */
  requestStop(reason: string): void {
    this.stopRequested = true;
    this.stopReason = reason;
    this.activeExecutor?.requestStop(reason);
  }

  async run(): Promise<SwarmOrchestratorSummary> {
    const { state, resumed } = this.loadOrInitCheckpoint();
    if (
      resumed &&
      state.status === "paused_decision" &&
      this.decisions.listPending().length === 0
    ) {
      state.status = "running";
      state.pendingDecisionIds = [];
      state.currentCycle += 1;
      this.checkpoints.save(state);
    }
    const executor = new SwarmDagExecutor({
      rootDir: this.opts.rootDir,
      objective: this.opts.objective,
      limits: this.limits,
      brain: this.opts.brain,
      worker: this.opts.worker,
      worktreeManager: this.opts.worktreeManager,
      allowSharedWorkspace: this.opts.allowSharedWorkspace,
      getPriorWorktrees: () => {
        const map: Record<string, { id: string; branch: string; path: string; baseRef: string; repoRoot: string }> = {};
        for (const c of state.cycles) {
          for (const [agentId, res] of Object.entries(c.agentResults)) {
            const wtPath = res.artifacts.find((a) => a.startsWith("worktree:"))?.slice("worktree:".length);
            const branch = res.artifacts.find((a) => a.startsWith("branch:"))?.slice("branch:".length);
            if (wtPath && branch) {
              map[agentId] = {
                id: agentId,
                branch,
                path: wtPath,
                baseRef: "HEAD",
                repoRoot: this.opts.rootDir,
              };
            }
          }
        }
        return map;
      },
      logger: this.logger,
      maxAgentsThisRun: this.opts.maxAgentsThisRun,
      onStateChange: (updatedCycle) => {
        const idx = state.cycles.findIndex((c) => c.cycle === updatedCycle.cycle);
        if (idx === -1) {
          state.cycles.push(updatedCycle);
        } else {
          state.cycles[idx] = updatedCycle;
        }
        this.checkpoints.save(state);
      },
    });
    this.activeExecutor = executor;
    if (this.stopRequested) {
      executor.requestStop(this.stopReason || "Stop requested before launch");
    }

    this.logger.log({
      phase: "swarm",
      agent: "omega-orchestrator",
      severity: "info",
      event: resumed ? "swarm_resumed" : "swarm_started",
      message: resumed
        ? `Resumed swarm run at cycle ${state.currentCycle} (${state.cycles.length} cycle records)`
        : `Started dynamic DAG swarm for "${this.opts.objective.title}"`,
      refs: { objectiveId: this.opts.objective.id },
    });

    try {
      while (
        !this.stopRequested &&
        state.status === "running" &&
        state.currentCycle <= this.limits.maxCycles
      ) {
        if (
          this.limits.maxTotalTokens !== undefined &&
          state.totalTokensUsed >= this.limits.maxTotalTokens
        ) {
          state.status = "stopped";
          this.logger.log({
            phase: "swarm",
            agent: "omega-orchestrator",
            severity: "warn",
            event: "token_budget_reached",
            message: `Reached maxTotalTokens=${this.limits.maxTotalTokens}; stopping cleanly.`,
            tokensUsed: state.totalTokensUsed,
            refs: {},
          });
          break;
        }

        const activeCycle = await this.getOrPlanCycle(state);
        const execOutcome = await executor.executeCycle(activeCycle);
        state.totalTokensUsed += execOutcome.tokensUsedThisRun;
        state.totalTokensSaved += execOutcome.tokensSavedThisRun;
        this.checkpoints.save(state);

        if (!execOutcome.completedAll) {
          // Paused cleanly mid-DAG (e.g., maxAgentsThisRun or external interrupt).
          break;
        }

        const reflection = await this.reflectOnCycle(state, activeCycle);
        if (reflection.revokeAgentIds.length > 0) {
          for (const agentId of reflection.revokeAgentIds) {
            executor.revokeAgent(activeCycle, agentId, reflection.stopReason ?? "Revoked during post-cycle review");
          }
        }
        this.recordCycleToKnowledge(activeCycle, reflection);

        if (reflection.action === "complete") {
          state.status = "completed";
          break;
        }
        if (reflection.action === "stop") {
          state.status = "stopped";
          this.logger.log({
            phase: `swarm-cycle-${activeCycle.cycle}`,
            agent: "orchestrator",
            severity: "warn",
            event: "swarm_stopped",
            message: reflection.stopReason ?? reflection.summary,
            refs: { cycle: String(activeCycle.cycle) },
          });
          break;
        }
        if (reflection.action === "request_human_decision") {
          this.recordDecisionRequest(state, activeCycle.cycle, reflection);
          state.status = "paused_decision";
          break;
        }

        state.currentCycle += 1;
        this.checkpoints.save(state);
      }

      if (state.status === "running" && state.currentCycle > this.limits.maxCycles) {
        state.status = "completed";
      }
      this.checkpoints.save(state);

      return this.buildSummary(state, resumed);
    } finally {
      this.matrix.close();
    }
  }

  private loadOrInitCheckpoint(): { state: SwarmCheckpoint; resumed: boolean } {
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
      limits: this.limits,
      currentCycle: 1,
      cycles: [],
      totalTokensUsed: 0,
      totalTokensSaved: 0,
      pendingDecisionIds: [],
      startedAt: now,
      updatedAt: now,
    });
    return { state: initial, resumed: false };
  }

  private async getOrPlanCycle(state: SwarmCheckpoint): Promise<SwarmCycleRecord> {
    const existing = state.cycles.find((c) => c.cycle === state.currentCycle);
    if (existing) {
      return existing;
    }

    const snapshot = buildResearchStateSnapshot({
      objective: this.opts.objective,
      journal: this.journal,
      matrix: this.matrix,
      graph: this.graph,
      techniques: this.techniques,
      decisions: this.decisions,
      priorCycles: state.cycles,
    });

    this.logger.log({
      phase: `swarm-cycle-${state.currentCycle}`,
      agent: "omega-orchestrator",
      severity: "info",
      event: "planning_started",
      message: `Orchestrator (${this.opts.brain.model}) is designing Cycle ${state.currentCycle} dynamic agent DAG...`,
      refs: { cycle: String(state.currentCycle) },
    });

    const planPrompt = buildPlanPrompt(
      state.currentCycle,
      snapshot,
      this.limits,
      this.opts.allowSharedWorkspace === true,
    );
    const { value: plan, response } = await this.opts.brain.askStructured(
      planPrompt,
      this.opts.rootDir,
      SwarmPlanSchema,
      { maxTurns: 10 },
    );
    state.totalTokensUsed += response.inputTokens + response.outputTokens;

    const normalizedPlan: SwarmPlan = { ...plan, cycle: state.currentCycle };
    validateSwarmDag(normalizedPlan.agents, this.limits);

    const record: SwarmCycleRecord = {
      cycle: state.currentCycle,
      plan: normalizedPlan,
      agentStatuses: Object.fromEntries(normalizedPlan.agents.map((a) => [a.id, "pending"])),
      agentResults: {},
    };
    state.cycles.push(record);
    this.checkpoints.save(state);

    this.logger.log({
      phase: `swarm-cycle-${record.cycle}`,
      agent: "omega-orchestrator",
      severity: "milestone",
      event: "wave_planned",
      message: `Planned cycle ${record.cycle} with ${record.plan.agents.length} dynamic agents: [${record.plan.agents.map((a) => a.role).join(", ")}]`,
      tokensUsed: response.inputTokens + response.outputTokens,
      refs: { cycle: String(record.cycle) },
    });

    return record;
  }

  private async reflectOnCycle(
    state: SwarmCheckpoint,
    cycle: SwarmCycleRecord,
  ): Promise<SwarmReflection> {
    if (cycle.reflection) {
      return cycle.reflection;
    }
    this.logger.log({
      phase: `swarm-cycle-${cycle.cycle}`,
      agent: "omega-orchestrator",
      severity: "info",
      event: "reflection_started",
      message: `Orchestrator (${this.opts.brain.model}) is reviewing Cycle ${cycle.cycle} results...`,
      refs: { cycle: String(cycle.cycle) },
    });

    const resolvedDecisions = this.decisions
      .listAll()
      .filter((d) => d.status !== "pending")
      .slice(-10)
      .map((d) => ({
        id: d.id,
        title: d.title,
        status: d.status,
        recommendation: d.recommendation,
        humanResponse: d.humanResponse,
      }));
    const prompt = buildReflectionPrompt(cycle, this.limits, resolvedDecisions);
    const { value: reflection, response } = await this.opts.brain.askStructured(
      prompt,
      this.opts.rootDir,
      SwarmReflectionSchema,
      { maxTurns: 6 },
    );
    state.totalTokensUsed += response.inputTokens + response.outputTokens;
    cycle.reflection = reflection;
    this.checkpoints.save(state);

    this.logger.log({
      phase: `swarm-cycle-${cycle.cycle}`,
      agent: "omega-orchestrator",
      severity: reflection.action === "request_human_decision" ? "decision" : "milestone",
      event: "cycle_reflected",
      message: `Cycle ${cycle.cycle} action=${reflection.action}: ${reflection.summary}`,
      tokensUsed: response.inputTokens + response.outputTokens,
      refs: { cycle: String(cycle.cycle), action: reflection.action },
    });

    return reflection;
  }

  private recordCycleToKnowledge(cycle: SwarmCycleRecord, reflection: SwarmReflection): void {
    const now = new Date().toISOString();
    const journalId = `j-swarm-${this.runId}-c${cycle.cycle}`;
    if (!this.journal.getById(journalId)) {
      this.journal.append({
        id: journalId,
        timestamp: now,
        objectiveId: this.opts.objective.id,
        question: `Cycle ${cycle.cycle}: ${cycle.plan.reasoningSummary}`,
        hypothesis: reflection.nextFocus ?? cycle.plan.reasoningSummary,
        rationale: `Dynamic DAG spawned ${cycle.plan.agents.length} specialist roles.`,
        changes: cycle.plan.agents.map(
          (a) => `${a.role} (${a.backend}, deps=[${a.dependsOn.join(",")}]) -> ${cycle.agentStatuses[a.id]}`,
        ),
        experimentSetup: `maxConcurrency=${this.limits.maxConcurrency}`,
        results: reflection.verifiedFindings.join("; ") || reflection.summary,
        interpretation: reflection.summary,
        limitations: reflection.openUncertainties,
        lessonsLearned: [
          ...reflection.prosAndCons.pros.map((p) => `PRO: ${p}`),
          ...reflection.prosAndCons.cons.map((c) => `CON: ${c}`),
        ],
        outcome: reflection.action === "request_human_decision" ? "decision" : "observation",
        evidenceStatus: reflection.verifiedFindings.length > 0 ? "verified" : "hypothesis",
        decisionTaken: reflection.action,
        nextDirection: reflection.nextFocus,
        relatedEntryIds: [],
        relatedHypothesisIds: [],
      });
    }

    const cycleNodeId = `h-swarm-${this.runId}-c${cycle.cycle}`;
    if (!this.graph.getNode(cycleNodeId)) {
      this.graph.addNode({
        id: cycleNodeId,
        kind: "synthesis",
        title: `Swarm Cycle ${cycle.cycle}`,
        summary: reflection.summary,
        domain: "orchestration",
        verdict: reflection.action === "complete" ? "supported" : "open",
        evidenceStatus: reflection.verifiedFindings.length > 0 ? "verified" : "hypothesis",
        tags: ["swarm", `cycle-${cycle.cycle}`],
        createdAt: now,
        updatedAt: now,
        metadata: {
          agentRoles: cycle.plan.agents.map((a) => a.role),
          action: reflection.action,
        },
      });
    }
  }

  private recordDecisionRequest(
    state: SwarmCheckpoint,
    cycleNumber: number,
    reflection: SwarmReflection,
  ): void {
    const draft = reflection.decisionRequest;
    const id = `dec-swarm-${this.runId}-c${cycleNumber}`;
    const record = this.decisions.add({
      id,
      createdAt: new Date().toISOString(),
      reason: draft?.reason ?? "major_direction_change",
      title: draft?.title ?? `Decision needed after swarm cycle ${cycleNumber}`,
      summary: draft?.summary ?? reflection.summary,
      options: draft?.options ?? ["Proceed with recommended path", "Explore alternative angle"],
      recommendation: draft?.recommendation,
      impactIfDeferred: draft?.impactIfDeferred,
      status: "pending",
    });
    state.pendingDecisionIds.push(record.id);
  }

  private buildSummary(state: SwarmCheckpoint, resumed: boolean): SwarmOrchestratorSummary {
    const totalAgentsSpawned = state.cycles.reduce((sum, c) => sum + c.plan.agents.length, 0);
    return {
      runId: state.runId,
      status: state.status,
      resumed,
      cyclesCompleted: state.cycles.filter((c) => Boolean(c.completedAt)).length,
      totalAgentsSpawned,
      pendingDecisions: this.decisions.listPending().length,
      totalTokensUsed: state.totalTokensUsed,
      totalTokensSaved: state.totalTokensSaved,
      checkpointPath: this.checkpoints.getFilePath(),
      logPath: this.logger.getLogPath(),
    };
  }
}
