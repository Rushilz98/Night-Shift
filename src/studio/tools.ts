import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  jsonObjectSchema,
  tool,
  type JsonObject,
  type JsonValue,
  type ToolDefinition,
} from "@future-agi/omega-core";
import { DecisionStore } from "../engine/decision-store.js";
import { ResearchJournal } from "../knowledge/journal.js";
import { EvolutionMatrix } from "../knowledge/matrix.js";
import { HypothesisGraph } from "../knowledge/hypothesis-graph.js";
import { NightShiftLogger } from "../logging/night-shift-logger.js";
import { computeParetoFrontier } from "../pareto/frontier.js";
import type {
  EvidenceStatus,
  HypothesisNodeKind,
  JournalOutcome,
  ObjectiveMetricSpec,
} from "../schemas/index.js";
import {
  evaluatePatchPolicy,
  runOmegaPatchGate,
  TirionWorker,
  WorktreeManager,
  type PatchPolicyResult,
  type TirionMode,
} from "../workers/index.js";

export interface ProjectHypoToolOptions {
  /** Workspace root (defaults to `process.cwd()`). */
  rootDir?: string;
  /** Target git repository for Tirion edits (defaults to `HYPO_TARGET_REPO` or `<rootDir>/tmp/fake-repo`). */
  targetDir?: string;
  /** Directory for Project-Hypo persistent knowledge/logs/decisions (defaults to `HYPO_STATE_DIR` or `<targetDir>/.hypo`). */
  stateDir?: string;
  /** Default protected paths enforced on every patch policy check. */
  protectedPaths?: string[];
  /** Optional injected TirionWorker for deterministic testing. */
  worker?: TirionWorker;
  /** Optional injected WorktreeManager for deterministic testing. */
  worktreeManager?: WorktreeManager;
  /** Optional injected patch policy gate for deterministic testing. */
  policyRunner?: (workspaceDir: string, protectedPaths: string[]) => PatchPolicyResult;
  /** Route Tirion invocations through Recipe 52 `omega subagent run` (default: true). */
  useOmegaSubagent?: boolean;
  /** Optional run id recorded in `night-shift.log`. */
  runId?: string;
}

const DEFAULT_PROTECTED_PATHS = [
  "experiments/protocol.json",
  "experiments/eval_gate.py",
  "data/splits/",
];

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function toJsonObject(value: unknown): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

function toJsonValue(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function resolvePaths(options: ProjectHypoToolOptions) {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const defaultTarget = join(rootDir, "tmp", "fake-repo");
  const targetDir = resolve(
    options.targetDir ?? process.env.HYPO_TARGET_REPO ?? (existsSync(defaultTarget) ? defaultTarget : rootDir),
  );
  const stateDir = resolve(options.stateDir ?? process.env.HYPO_STATE_DIR ?? join(targetDir, ".hypo"));
  const knowledgeDir = join(stateDir, "knowledge");
  const decisionsPath = join(stateDir, "state", "decisions.json");
  const logPath = join(stateDir, "runs", "night-shift.log");
  const protectedPaths = options.protectedPaths ?? DEFAULT_PROTECTED_PATHS;
  return { rootDir, targetDir, stateDir, knowledgeDir, decisionsPath, logPath, protectedPaths };
}

function createLogger(logPath: string, runId?: string): NightShiftLogger {
  return new NightShiftLogger({
    logPath,
    runId: runId ?? `studio-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`,
  });
}

function sanitizeTaskSlug(raw: string): string {
  let cleaned = raw.toLowerCase().replaceAll(/[^a-z0-9-]+/g, "-");
  while (cleaned.startsWith("-")) cleaned = cleaned.slice(1);
  while (cleaned.endsWith("-")) cleaned = cleaned.slice(0, -1);
  cleaned = cleaned.slice(0, 28);
  return cleaned || "task";
}

/**
 * Real Omega tools exposing Project-Hypo's orchestrator-to-Tirion loop (Recipe 52),
 * git worktree isolation, patch policy gate, persistent knowledge stores, Pareto frontier,
 * and HITL DecisionStore to Omega Studio (`omega dev`).
 */
export function createProjectHypoTools(options: ProjectHypoToolOptions = {}): ToolDefinition[] {
  const paths = resolvePaths(options);
  const useOmegaSubagent = options.useOmegaSubagent ?? true;
  const getLogger = () => createLogger(paths.logPath, options.runId);
  const getPolicyRunner = () =>
    options.policyRunner ??
    ((workspaceDir: string, protectedPaths: string[]) => {
      const storePath = join(paths.rootDir, ".omega", "delegated-work.json");
      try {
        return runOmegaPatchGate(workspaceDir, { protectedPaths, storePath });
      } catch {
        return evaluatePatchPolicy(workspaceDir, { protectedPaths });
      }
    });

  const delegateToTirion = tool({
    name: "delegate_to_tirion",
    description:
      "Delegate a bounded code edit, bug fix, diagnosis, plan, or review to Tirion (GPT 6 Luna) inside an isolated git worktree via Omega Recipe 52 (`omega subagent run`). Never mutates the target repo main branch directly; validates output through `evaluate_patch_policy`.",
    inputSchema: jsonObjectSchema(
      {
        task: {
          type: "string",
          description: "Clear, bounded instruction for Tirion to execute.",
        },
        mode: {
          type: "string",
          enum: ["build", "plan", "ask"],
          description: "Tirion execution mode. Use 'build' for code edits, 'plan' for planning, 'ask' for read-only analysis.",
        },
        taskId: {
          type: "string",
          description: "Optional short slug for the isolated worktree branch (`hypo/studio-<taskId>`).",
        },
        targetDir: {
          type: "string",
          description: "Optional git repository path. Defaults to tmp/fake-repo.",
        },
        protectedPaths: {
          type: "array",
          items: { type: "string" },
          description: "Optional override list of protected paths that Tirion must never modify.",
        },
        timeoutSeconds: {
          type: "number",
          description: "Optional timeout in seconds (default: 240).",
        },
        keepWorktree: {
          type: "boolean",
          description: "Keep the worktree on disk when policy passes so the user can review/merge (default: true).",
        },
      },
      {
        required: ["task"],
        additionalProperties: false,
        description: "Delegated Tirion worker invocation request.",
      },
    ),
    annotations: {
      title: "Delegate to Tirion",
      readOnly: false,
      destructive: false,
      idempotent: false,
      risk: "high",
      approval: {
        mode: "always",
        reason: "Delegating to Tirion executes a coding worker in an isolated git worktree.",
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1600,
      },
      provenance: {
        kind: "local",
        source: "project-hypo/studio",
      },
    },
    async execute(input) {
      const task = asString(input.task);
      if (!task) {
        return { ok: false, error: "Field `task` is required." };
      }
      const modeRaw = asString(input.mode, "build");
      const mode: TirionMode = modeRaw === "plan" || modeRaw === "ask" ? modeRaw : "build";
      const targetDir = resolve(asString(input.targetDir) || paths.targetDir);
      const protectedPaths = asStringArray(input.protectedPaths).length > 0
        ? asStringArray(input.protectedPaths)
        : paths.protectedPaths;
      const timeoutSeconds =
        typeof input.timeoutSeconds === "number" && input.timeoutSeconds > 0
          ? Math.round(input.timeoutSeconds)
          : 240;
      const keepWorktree = input.keepWorktree !== false;
      const taskSlug = sanitizeTaskSlug(asString(input.taskId) || task.slice(0, 24));
      const uniqueId = `studio-${taskSlug}-${Date.now().toString(36)}`;

      const logger = getLogger();
      const requiresIsolation = mode === "build";
      const worktreeManager =
        options.worktreeManager ?? (requiresIsolation ? new WorktreeManager(targetDir) : undefined);
      const worker =
        options.worker ??
        new TirionWorker({
          useOmegaSubagent,
          subagentStorePath: join(paths.rootDir, ".omega", "subagent-sessions.json"),
        });

      let worktree: ReturnType<WorktreeManager["create"]> | undefined;
      try {
        if (requiresIsolation && worktreeManager) {
          worktree = worktreeManager.create(uniqueId);
        }
        const cwd = worktree?.path ?? targetDir;

        logger.log({
          phase: "studio-delegation",
          agent: "tirion-worker",
          severity: "info",
          event: "tirion_delegated",
          message: `Delegated ${mode} task "${uniqueId}" to Tirion in ${cwd}`,
          refs: { taskId: uniqueId, mode, cwd, branch: worktree?.branch ?? "none" },
        });

        const result = await worker.run({
          prompt: task,
          cwd,
          mode,
          timeoutSeconds,
          ephemeral: true,
        });

        const policy: PatchPolicyResult | undefined = worktree
          ? getPolicyRunner()(worktree.path, protectedPaths)
          : undefined;

        const passed = result.status === "succeeded" && (policy ? policy.passed : true);

        logger.log({
          phase: "studio-delegation",
          agent: "tirion-worker",
          severity: passed ? "milestone" : policy && !policy.passed ? "decision" : "error",
          event: passed
            ? "tirion_completed"
            : policy && !policy.passed
              ? "policy_violation_blocked"
              : "tirion_failed",
          message: `Tirion task "${uniqueId}" finished with status=${result.status} policy=${policy ? (policy.passed ? "pass" : "blocked") : "n/a"}`,
          durationMs: result.durationMs,
          tokensUsed: result.usage.inputTokens + result.usage.outputTokens,
          tokensSaved: result.usage.tokensSaved,
          refs: {
            taskId: uniqueId,
            branch: worktree?.branch ?? "none",
            omegaSubagentSessionId: result.omegaSubagentSessionId ?? "",
            omegaPatchRecordId: policy?.omegaPatchRecordId ?? "",
          },
        });

        if (worktree && worktreeManager && (!keepWorktree || (policy && !policy.passed))) {
          worktreeManager.remove(worktree, { deleteBranch: true });
        }

        return toJsonObject({
          ok: passed,
          taskId: uniqueId,
          mode,
          status: result.status,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          targetDir,
          worktreePath: worktree && keepWorktree && (!policy || policy.passed) ? worktree.path : null,
          branch: worktree && keepWorktree && (!policy || policy.passed) ? worktree.branch : null,
          changedFiles: policy?.changedFiles ?? [],
          insertions: policy?.insertions ?? 0,
          policyPassed: policy?.passed ?? true,
          policyFindings: policy?.findings ?? [],
          omegaPatchRecordId: policy?.omegaPatchRecordId ?? null,
          omegaSubagentSessionId: result.omegaSubagentSessionId ?? null,
          sonarGate: "deferred",
          summary: result.lastMessage || result.stderr || `Tirion exited with status=${result.status}`,
          usage: result.usage,
        });
      } catch (error) {
        if (worktree && worktreeManager) {
          try {
            worktreeManager.remove(worktree, { deleteBranch: true });
          } catch {
            // Best-effort cleanup on unexpected error.
          }
        }
        const message = error instanceof Error ? error.message : String(error);
        logger.log({
          phase: "studio-delegation",
          agent: "tirion-worker",
          severity: "error",
          event: "tirion_error",
          message: `Tirion delegation failed: ${message}`,
          refs: { taskId: uniqueId },
        });
        return {
          ok: false,
          taskId: uniqueId,
          status: "failed",
          error: message,
          sonarGate: "deferred",
        };
      }
    },
  });

  const evaluatePatchPolicyTool = tool({
    name: "evaluate_patch_policy",
    description:
      "Validate changed files in a worktree or target repository against protected path rules, diff caps, and secret scans. Includes the `sonarGate` seam for future SonarQube integration.",
    inputSchema: jsonObjectSchema(
      {
        workspaceDir: {
          type: "string",
          description: "Path to the git worktree or repo to inspect. Defaults to tmp/fake-repo.",
        },
        protectedPaths: {
          type: "array",
          items: { type: "string" },
          description: "Optional list of protected path patterns.",
        },
      },
      {
        additionalProperties: false,
        description: "Patch policy gate parameters.",
      },
    ),
    annotations: {
      title: "Evaluate Patch Policy",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Read-only policy evaluation against git diff and protected paths.",
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200,
      },
      provenance: {
        kind: "local",
        source: "project-hypo/studio",
      },
    },
    async execute(input) {
      const workspaceDir = resolve(asString(input.workspaceDir) || paths.targetDir);
      const protectedPaths = asStringArray(input.protectedPaths).length > 0
        ? asStringArray(input.protectedPaths)
        : paths.protectedPaths;
      try {
        const result = getPolicyRunner()(workspaceDir, protectedPaths);
        getLogger().log({
          phase: "studio-policy-gate",
          agent: "policy-gate",
          severity: result.passed ? "info" : "decision",
          event: result.passed ? "policy_gate_passed" : "policy_gate_blocked",
          message: `Policy gate on ${workspaceDir}: passed=${result.passed}, changedFiles=${result.changedFiles.length}, findings=${result.findings.length}`,
          refs: {
            workspaceDir,
            omegaPatchRecordId: result.omegaPatchRecordId ?? "",
          },
        });
        return toJsonObject({
          ok: result.passed,
          workspaceDir,
          ...result,
          sonarGate: "deferred",
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          workspaceDir,
          passed: false,
          error: message,
          sonarGate: "deferred",
        };
      }
    },
  });

  const queryKnowledge = tool({
    name: "query_knowledge",
    description:
      "Read Project-Hypo's persistent research knowledge: ResearchJournal entries, EvolutionMatrix rows, HypothesisGraph nodes, or Pareto frontier analysis.",
    inputSchema: jsonObjectSchema(
      {
        scope: {
          type: "string",
          enum: ["summary", "journal", "matrix", "hypotheses", "pareto"],
          description: "Which knowledge view to return (default: 'summary').",
        },
        limit: {
          type: "number",
          description: "Maximum number of recent items to return (default: 10).",
        },
        objectiveId: {
          type: "string",
          description: "Optional objectiveId filter for EvolutionMatrix / Pareto queries.",
        },
        rejectedCheckText: {
          type: "string",
          description: "Optional idea description to check against previously rejected hypotheses.",
        },
      },
      {
        additionalProperties: false,
        description: "Persistent knowledge query parameters.",
      },
    ),
    annotations: {
      title: "Query Research Knowledge",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Read-only query against local knowledge files.",
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1600,
      },
      provenance: {
        kind: "local",
        source: "project-hypo/studio",
      },
    },
    async execute(input) {
      ensureDir(paths.knowledgeDir);
      const scope = asString(input.scope, "summary");
      const limit =
        typeof input.limit === "number" && input.limit > 0 ? Math.min(Math.round(input.limit), 50) : 10;
      const objectiveId = asString(input.objectiveId) || undefined;
      const rejectedCheckText = asString(input.rejectedCheckText);

      const journal = new ResearchJournal(paths.knowledgeDir);
      const matrix = new EvolutionMatrix(paths.knowledgeDir);
      const graph = new HypothesisGraph(paths.knowledgeDir);

      try {
        const journalEntries = journal.readAll();
        const matrixRows = matrix.listAll(objectiveId);
        const graphState = graph.getState();

        const similarRejected = rejectedCheckText
          ? graph.findSimilarRejected(rejectedCheckText).map((match) => ({
              id: match.node.id,
              title: match.node.title,
              verdict: match.node.verdict,
              similarity: Number(match.similarity.toFixed(3)),
            }))
          : [];

        if (scope === "journal") {
          return toJsonObject({
            knowledgeDir: paths.knowledgeDir,
            totalEntries: journalEntries.length,
            entries: journalEntries.slice(-limit),
          });
        }
        if (scope === "matrix") {
          return toJsonObject({
            knowledgeDir: paths.knowledgeDir,
            totalRows: matrixRows.length,
            totalCost: matrix.getTotalCost(objectiveId),
            rows: matrixRows.slice(-limit),
          });
        }
        if (scope === "hypotheses") {
          return toJsonObject({
            knowledgeDir: paths.knowledgeDir,
            nodeCount: graphState.nodes.length,
            edgeCount: graphState.edges.length,
            nodes: graphState.nodes.slice(-limit),
            similarRejected,
          });
        }
        if (scope === "pareto") {
          const defaultObjectives: ObjectiveMetricSpec[] = [
            { key: "predictive.f1", label: "F1", direction: "maximize", weight: 1 },
            { key: "efficiency.latency_ms", label: "Latency (ms)", direction: "minimize", weight: 1 },
          ];
          const analysis = computeParetoFrontier(matrixRows, defaultObjectives);
          return toJsonObject({
            knowledgeDir: paths.knowledgeDir,
            objectives: defaultObjectives,
            frontierCount: analysis.frontier.length,
            frontier: analysis.frontier.slice(-limit).map((r) => ({
              iterationId: r.iterationId,
              label: r.label,
              metrics: r.metrics,
              verificationStatus: r.verificationStatus,
            })),
            dominatedCount: analysis.dominated.length,
            skippedIncompleteCount: analysis.skippedIncomplete.length,
          });
        }

        return toJsonObject({
          targetDir: paths.targetDir,
          stateDir: paths.stateDir,
          knowledgeDir: paths.knowledgeDir,
          journalCount: journalEntries.length,
          matrixCount: matrixRows.length,
          hypothesisNodeCount: graphState.nodes.length,
          hypothesisEdgeCount: graphState.edges.length,
          recentJournal: journalEntries.slice(-Math.min(limit, 5)).map((e) => ({
            id: e.id,
            question: e.question,
            outcome: e.outcome,
            evidenceStatus: e.evidenceStatus,
          })),
          recentMatrix: matrixRows.slice(-Math.min(limit, 5)).map((r) => ({
            iterationId: r.iterationId,
            label: r.label,
            verificationStatus: r.verificationStatus,
          })),
          similarRejected,
        });
      } finally {
        matrix.close();
      }
    },
  });

  const recordResearchEntry = tool({
    name: "record_research_entry",
    description:
      "Append a structured entry to Project-Hypo's ResearchJournal and optionally add a linked node to HypothesisGraph.",
    inputSchema: jsonObjectSchema(
      {
        objectiveId: { type: "string", description: "Objective ID (default: 'studio-session')." },
        question: { type: "string", description: "Research question or task investigated." },
        hypothesis: { type: "string", description: "Hypothesis being tested." },
        rationale: { type: "string", description: "Why this approach was chosen." },
        experimentSetup: { type: "string", description: "How it was tested or inspected." },
        results: { type: "string", description: "Measured results or observations." },
        interpretation: { type: "string", description: "What the results imply." },
        outcome: {
          type: "string",
          enum: ["success", "failure", "inconclusive", "observation", "decision"],
        },
        evidenceStatus: {
          type: "string",
          enum: ["verified", "hypothesis", "assumption", "inconclusive"],
        },
        decisionTaken: { type: "string", description: "Decision made based on the result." },
        nextDirection: { type: "string", description: "Optional next step to investigate." },
        changes: { type: "array", items: { type: "string" } },
        addHypothesisNode: { type: "boolean", description: "Also record a HypothesisGraph node." },
        hypothesisKind: {
          type: "string",
          enum: [
            "observation",
            "root_cause",
            "evidence",
            "intervention",
            "experiment",
            "result",
            "updated_hypothesis",
            "paper",
            "technique",
            "synthesis",
          ],
        },
      },
      {
        required: ["question", "results"],
        additionalProperties: false,
        description: "Research journal entry fields.",
      },
    ),
    annotations: {
      title: "Record Research Entry",
      readOnly: false,
      destructive: false,
      idempotent: false,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Appends audit evidence to local ResearchJournal and HypothesisGraph.",
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200,
      },
      provenance: {
        kind: "local",
        source: "project-hypo/studio",
      },
    },
    async execute(input) {
      ensureDir(paths.knowledgeDir);
      const now = new Date().toISOString();
      const entryId = `jr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const journal = new ResearchJournal(paths.knowledgeDir);
      const outcome = (asString(input.outcome, "observation") as JournalOutcome);
      const evidenceStatus = (asString(input.evidenceStatus, "hypothesis") as EvidenceStatus);

      const entry = journal.append({
        id: entryId,
        timestamp: now,
        objectiveId: asString(input.objectiveId, "studio-session"),
        question: asString(input.question),
        hypothesis: asString(input.hypothesis, asString(input.question)),
        rationale: asString(input.rationale, "Recorded from Omega Studio session."),
        changes: asStringArray(input.changes),
        experimentSetup: asString(input.experimentSetup, "Omega Studio workflow / chat run"),
        results: asString(input.results),
        interpretation: asString(input.interpretation, asString(input.results)),
        outcome,
        evidenceStatus,
        decisionTaken: asString(input.decisionTaken, "Logged for review"),
        nextDirection: asString(input.nextDirection) || undefined,
      });

      let hypothesisNodeId: string | undefined;
      if (input.addHypothesisNode === true) {
        const graph = new HypothesisGraph(paths.knowledgeDir);
        const kind = (asString(input.hypothesisKind, "observation") as HypothesisNodeKind);
        hypothesisNodeId = `hn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        graph.addNode({
          id: hypothesisNodeId,
          kind,
          title: entry.question.slice(0, 120),
          summary: entry.results,
          evidenceStatus,
          verdict: outcome === "success" ? "supported" : outcome === "failure" ? "rejected" : "open",
          createdAt: now,
          updatedAt: now,
        });
      }

      getLogger().log({
        phase: "studio-knowledge",
        agent: "knowledge-store",
        severity: "info",
        event: "journal_recorded",
        message: `Recorded journal entry ${entry.id} (${entry.outcome}/${entry.evidenceStatus})`,
        refs: { entryId: entry.id, hypothesisNodeId: hypothesisNodeId ?? "" },
      });

      return toJsonObject({
        ok: true,
        entryId: entry.id,
        hypothesisNodeId: hypothesisNodeId ?? null,
        markdownPath: journal.getPaths().markdownPath,
        jsonlPath: journal.getPaths().jsonlPath,
      });
    },
  });

  const listDecisions = tool({
    name: "list_decisions",
    description: "List human-in-the-loop DecisionRequests from Project-Hypo's DecisionStore.",
    inputSchema: jsonObjectSchema(
      {
        status: {
          type: "string",
          enum: ["all", "pending", "approved", "rejected", "steered"],
          description: "Optional status filter (default: 'all').",
        },
      },
      {
        additionalProperties: false,
        description: "DecisionStore query parameters.",
      },
    ),
    annotations: {
      title: "List Decisions",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Read-only query against local DecisionStore.",
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200,
      },
      provenance: {
        kind: "local",
        source: "project-hypo/studio",
      },
    },
    async execute(input) {
      const store = new DecisionStore(paths.decisionsPath);
      const status = asString(input.status, "all");
      const decisions =
        status === "pending"
          ? store.listPending()
          : status === "all"
            ? store.listAll()
            : store.listAll().filter((d) => d.status === status);
      return toJsonObject({
        decisionsPath: paths.decisionsPath,
        count: decisions.length,
        decisions: decisions.map((d) => toJsonValue(d)),
      });
    },
  });

  const resolveDecision = tool({
    name: "resolve_decision",
    description: "Approve, reject, or steer a pending human-in-the-loop DecisionRequest.",
    inputSchema: jsonObjectSchema(
      {
        id: { type: "string", description: "DecisionRequest ID to resolve." },
        status: {
          type: "string",
          enum: ["approved", "rejected", "steered"],
          description: "Resolution status.",
        },
        note: { type: "string", description: "Human guidance or rationale." },
      },
      {
        required: ["id", "status", "note"],
        additionalProperties: false,
        description: "Decision resolution request.",
      },
    ),
    annotations: {
      title: "Resolve Decision",
      readOnly: false,
      destructive: false,
      idempotent: false,
      risk: "medium",
      approval: {
        mode: "always",
        reason: "Resolving a DecisionRequest alters autonomous run steering.",
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200,
      },
      provenance: {
        kind: "local",
        source: "project-hypo/studio",
      },
    },
    async execute(input) {
      const id = asString(input.id);
      const status = asString(input.status);
      const note = asString(input.note);
      if (status !== "approved" && status !== "rejected" && status !== "steered") {
        return { ok: false, error: `Invalid status "${status}". Expected approved|rejected|steered.` };
      }
      try {
        const store = new DecisionStore(paths.decisionsPath);
        const updated = store.resolve(id, status, note);
        getLogger().log({
          phase: "studio-decisions",
          agent: "human-oversight",
          severity: "decision",
          event: "decision_resolved",
          message: `Resolved ${updated.id} -> ${updated.status}: ${note}`,
          refs: { decisionId: updated.id, status: updated.status },
        });
        return toJsonObject({ ok: true, decision: updated });
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  });

  return [
    delegateToTirion,
    evaluatePatchPolicyTool,
    queryKnowledge,
    recordResearchEntry,
    listDecisions,
    resolveDecision,
  ];
}

export const projectHypoTools = createProjectHypoTools();
