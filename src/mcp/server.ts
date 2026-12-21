import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { ResearchBrain } from "../engine/brain.js";
import { DecisionStore } from "../engine/decision-store.js";
import { HypothesisGraph } from "../knowledge/hypothesis-graph.js";
import { ResearchJournal } from "../knowledge/journal.js";
import { EvolutionMatrix } from "../knowledge/matrix.js";
import { NightShiftLogger } from "../logging/night-shift-logger.js";
import { computeParetoFrontier } from "../pareto/frontier.js";
import { generateMorningReports } from "../reporting/cli.js";
import { loadMorningReportData } from "../reporting/data-loader.js";
import { ResearchObjectiveSchema, type ObjectiveMetricSpec } from "../schemas/index.js";
import { SwarmCheckpointStore } from "../swarm/checkpoint.js";
import { DynamicSwarmOrchestrator } from "../swarm/orchestrator.js";
import { TirionWorker } from "../workers/tirion-worker.js";
import { WorktreeManager } from "../workers/worktree.js";

/**
 * Zero-dependency JSON-RPC 2.0 stdio MCP server for Tirion IDE (`tirion mcp`).
 *
 * Architecture:
 *   Tirion Chat (IDE / User / Approvals)
 *     -> MCP tools (`hypo_*`)
 *     -> Omega DynamicSwarmOrchestrator (planning, DAG, knowledge, policy gates)
 *     -> Headless TirionWorker (Recipe 52, `--ephemeral`, isolated git worktree)
 *     -> Final Morning Report (Markdown + HTML) returned straight to Tirion chat.
 *
 * NOTE: stdout is reserved strictly for newline-delimited JSON-RPC 2.0 frames.
 */

export interface McpServerOptions {
  rootDir?: string;
  targetDir?: string;
  stateDir?: string;
  /** Optional injected brain/worker for deterministic tests. */
  brain?: ResearchBrain;
  worker?: TirionWorker;
  worktreeManager?: WorktreeManager;
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const DEFAULT_PROTECTED_PATHS = [
  "experiments/protocol.json",
  "experiments/eval_gate.py",
  "data/splits/",
];

const activeBackgroundRuns = new Set<string>();

const MCP_TOOLS = [
  {
    name: "hypo_start_or_resume",
    description:
      "Start or resume Project-Hypo's Omega-orchestrated dynamic multi-agent swarm (DynamicSwarmOrchestrator). Omega plans cycles and hands every code edit to ephemeral isolated Tirion workers via Recipe 52 (`omega subagent run`), validates patches with policy gates (SonarQube seam ready), and returns pending approvals and report paths.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        objective: {
          type: "string",
          description: "Research objective for Omega to plan and execute. Required when starting a fresh run.",
        },
        title: { type: "string", description: "Short title for the research objective." },
        targetDir: { type: "string", description: "Target git repository path (default: tmp/fake-repo)." },
        stateDir: { type: "string", description: "State/knowledge directory (default: <targetDir>/.hypo)." },
        maxCycles: { type: "number", description: "Max orchestrator cycles this run (default: 1)." },
        maxAgentsPerCycle: { type: "number", description: "Max dynamic agents spawned per cycle (default: 4)." },
        maxConcurrency: { type: "number", description: "Max parallel agents (default: 2)." },
        readOnly: {
          type: "boolean",
          description: "If true, instructs Omega to spawn only read-only ask/plan agents without editing files.",
        },
        waitForCompletion: {
          type: "boolean",
          description: "If true, block until the run finishes (may hit MCP timeout on long runs). Default: false (starts in background and returns immediately so Tirion polls `hypo_status`).",
        },
      },
    },
  },
  {
    name: "hypo_status",
    description:
      "Inspect live status of Project-Hypo's Omega swarm: current cycle, every dynamically spawned agent's role/backend/status/summary, token counts, pending human approvals, and recent night-shift log events.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        targetDir: { type: "string" },
        stateDir: { type: "string" },
        recentEvents: { type: "number", description: "Number of recent log events to return (default: 12)." },
        waitSeconds: {
          type: "number",
          description: "Optional seconds (0-45) to wait inside MCP before returning status, avoiding shell sleep polling.",
        },
      },
    },
  },
  {
    name: "hypo_decisions",
    description:
      "List pending (or all) human-in-the-loop DecisionRequests raised by Omega so Tirion can prompt the user for approval, rejection, or steering.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["pending", "all", "approved", "rejected", "steered"] },
        targetDir: { type: "string" },
        stateDir: { type: "string" },
      },
    },
  },
  {
    name: "hypo_resolve_decision",
    description:
      "Approve, reject, or steer a pending Project-Hypo DecisionRequest after confirming with the user in Tirion chat.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id", "status", "note"],
      properties: {
        id: { type: "string", description: "DecisionRequest ID." },
        status: { type: "string", enum: ["approved", "rejected", "steered"] },
        note: { type: "string", description: "Human guidance or rationale." },
        targetDir: { type: "string" },
        stateDir: { type: "string" },
      },
    },
  },
  {
    name: "hypo_query_knowledge",
    description:
      "Query Project-Hypo's persistent research knowledge (ResearchJournal, EvolutionMatrix, HypothesisGraph, or Pareto frontier).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        scope: { type: "string", enum: ["summary", "journal", "matrix", "hypotheses", "pareto"] },
        limit: { type: "number" },
        targetDir: { type: "string" },
        stateDir: { type: "string" },
      },
    },
  },
  {
    name: "hypo_report",
    description:
      "Generate and return the final Project-Hypo Morning Report (both Markdown content and interactive HTML path) to present directly in Tirion chat.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string" },
        targetDir: { type: "string" },
        stateDir: { type: "string" },
        outDir: { type: "string", description: "Optional output folder (default: <stateDir>/reports)." },
      },
    },
  },
] as const;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function asPositiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;
}

function resolveDirs(args: Record<string, unknown>, opts: McpServerOptions) {
  const rootDir = resolve(opts.rootDir ?? process.cwd());
  const defaultTarget = join(rootDir, "tmp", "fake-repo");
  const targetDir = resolve(
    asString(args.targetDir) ||
      opts.targetDir ||
      process.env.HYPO_TARGET_REPO ||
      (existsSync(defaultTarget) ? defaultTarget : rootDir),
  );
  const stateDir = resolve(
    asString(args.stateDir) ||
      opts.stateDir ||
      process.env.HYPO_STATE_DIR ||
      join(targetDir, ".hypo"),
  );
  return {
    rootDir,
    targetDir,
    stateDir,
    knowledgeDir: join(stateDir, "knowledge"),
    swarmStateDir: join(stateDir, "state"),
    checkpointPath: join(stateDir, "state", "swarm-checkpoint.json"),
    decisionsPath: join(stateDir, "state", "decisions.json"),
    logPath: join(stateDir, "runs", "night-shift.log"),
    reportsDir: resolve(asString(args.outDir) || join(stateDir, "reports")),
  };
}

export async function handleMcpToolCall(
  name: string,
  rawArgs: Record<string, unknown> = {},
  opts: McpServerOptions = {},
): Promise<Record<string, unknown>> {
  const dirs = resolveDirs(rawArgs, opts);

  if (name === "hypo_start_or_resume") {
    const objectiveText = asString(rawArgs.objective);
    const title = asString(rawArgs.title) || (objectiveText.slice(0, 72) || "Project-Hypo Research Run");
    const existingCheckpoint = new SwarmCheckpointStore(dirs.checkpointPath).load();
    if (!objectiveText && !existingCheckpoint) {
      return {
        ok: false,
        error: "Field `objective` is required when starting a new Project-Hypo run (no checkpoint found to resume).",
      };
    }

    mkdirSync(dirs.knowledgeDir, { recursive: true });
    mkdirSync(dirs.swarmStateDir, { recursive: true });
    const readOnly = rawArgs.readOnly === true;
    const description = readOnly
      ? `${objectiveText || "Resume prior objective."} STRICTLY READ-ONLY: spawn only mode="ask" or mode="plan" agents with requiresWorktree=false.`
      : `${objectiveText || "Resume prior objective."} For any code edit, assign a tirion-gpt worker with mode="build" and requiresWorktree=true.`;

    const objective = ResearchObjectiveSchema.parse({
      id: existingCheckpoint?.objectiveId ?? `hypo-${Date.now().toString(36)}`,
      title,
      description,
      primaryMetrics: [
        { key: "predictive.f1", label: "F1 Score", direction: "maximize", weight: 1 },
      ],
      secondaryMetrics: [
        { key: "efficiency.latency_ms", label: "Latency (ms)", direction: "minimize", weight: 1 },
      ],
      protectedPaths: DEFAULT_PROTECTED_PATHS,
      budget: { maxIterations: 8, maxWallClockMinutes: 60, maxRetriesPerIssue: 2 },
      createdAt: new Date().toISOString(),
    });

    const brain = opts.brain ?? new ResearchBrain({ backend: "claude-code", model: "claude-sonnet-5" });
    const worker =
      opts.worker ??
      new TirionWorker({
        useOmegaSubagent: true,
        subagentStorePath: join(dirs.rootDir, ".omega", "subagent-sessions.json"),
        passEnv: [
          "PATH",
          "Path",
          "LOCALAPPDATA",
          "APPDATA",
          "USERPROFILE",
          "HOME",
          "SystemRoot",
          "SYSTEMROOT",
          "TEMP",
          "TMP",
          "COMSPEC",
          "PATHEXT",
          "VIRTUAL_ENV",
          "OPENAI_API_KEY",
          "TIRION_OPENAI_KEY",
        ],
      });
    const worktreeManager = opts.worktreeManager ?? new WorktreeManager(dirs.targetDir);

    const runId = existingCheckpoint?.runId ?? `hypo-${Date.now().toString(36)}`;
    const orchestrator = new DynamicSwarmOrchestrator({
      rootDir: dirs.targetDir,
      knowledgeDir: dirs.knowledgeDir,
      stateDir: dirs.swarmStateDir,
      logPath: dirs.logPath,
      objective,
      limits: {
        maxCycles: asPositiveInt(rawArgs.maxCycles, 10),
        maxAgentsPerCycle: asPositiveInt(rawArgs.maxAgentsPerCycle, 10),
        maxConcurrency: asPositiveInt(rawArgs.maxConcurrency, 4),
        maxUpstreamContextChars: 8000,
      },
      brain,
      worker,
      worktreeManager,
      runId,
      echoLogs: false,
    });

    const waitForCompletion = rawArgs.waitForCompletion === true;
    const executeRun = async () => {
      const summary = await orchestrator.run();
      const pendingDecisions = new DecisionStore(dirs.decisionsPath).listPending();
      const reportPaths = generateMorningReports(dirs.stateDir, dirs.reportsDir, {
        title: `Project-Hypo Report — ${title}`,
      });
      return { summary, pendingDecisions, reportPaths };
    };

    if (!waitForCompletion) {
      if (activeBackgroundRuns.has(runId)) {
        return {
          ok: true,
          alreadyRunning: true,
          runId,
          status: "running",
          targetDir: dirs.targetDir,
          stateDir: dirs.stateDir,
          message: `Run "${runId}" is already executing in the background. Poll \`hypo_status\` instead of starting a duplicate.`,
        };
      }
      activeBackgroundRuns.add(runId);
      const logger = new NightShiftLogger({ logPath: dirs.logPath, runId });
      const bgStatusPath = join(dirs.swarmStateDir, "mcp-run.json");
      writeFileSync(
        bgStatusPath,
        JSON.stringify({ runId, status: "running", startedAt: new Date().toISOString() }, null, 2),
        "utf8",
      );
      logger.log({
        phase: "mcp",
        agent: "tirion-ide",
        severity: "info",
        event: "swarm_background_started",
        message: `Started background Omega swarm run "${runId}" targeting ${dirs.targetDir}`,
        refs: { runId, targetDir: dirs.targetDir },
      });

      void executeRun()
        .then(({ summary, pendingDecisions, reportPaths }) => {
          writeFileSync(
            bgStatusPath,
            JSON.stringify(
              {
                runId,
                status: summary.status,
                finishedAt: new Date().toISOString(),
                pendingDecisions: pendingDecisions.length,
                reportPaths,
              },
              null,
              2,
            ),
            "utf8",
          );
        })
        .catch((error: unknown) => {
          const errMsg = error instanceof Error ? error.message : String(error);
          logger.log({
            phase: "mcp",
            agent: "tirion-ide",
            severity: "error",
            event: "swarm_background_failed",
            message: `Background Omega swarm run failed: ${errMsg}`,
            refs: { runId },
          });
          writeFileSync(
            bgStatusPath,
            JSON.stringify(
              { runId, status: "failed", error: errMsg, finishedAt: new Date().toISOString() },
              null,
              2,
            ),
            "utf8",
          );
        })
        .finally(() => {
          activeBackgroundRuns.delete(runId);
        });

      return {
        ok: true,
        orchestrator: "omega",
        codeWorker: "tirion-gpt-6-luna (Recipe 52, ephemeral isolated worktree)",
        sonarGate: "deferred",
        runId,
        status: "running",
        background: true,
        targetDir: dirs.targetDir,
        stateDir: dirs.stateDir,
        logPath: dirs.logPath,
        checkpointPath: dirs.checkpointPath,
        nextAction:
          "Poll `hypo_status` until status is `completed`, `paused_decision`, `stopped`, or `failed`. If `pendingDecisions` is non-empty, show them to the user and call `hypo_resolve_decision`. When finished, call `hypo_report`.",
      };
    }

    const { summary, pendingDecisions, reportPaths } = await executeRun();

    return {
      ok: true,
      orchestrator: "omega",
      codeWorker: "tirion-gpt-6-luna (Recipe 52, ephemeral isolated worktree)",
      sonarGate: "deferred",
      targetDir: dirs.targetDir,
      stateDir: dirs.stateDir,
      summary,
      pendingDecisions,
      reportPaths,
      nextAction:
        pendingDecisions.length > 0
          ? "Present `pendingDecisions` to the user in Tirion chat and call `hypo_resolve_decision` with their choice."
          : "Call `hypo_report` (or inspect `reportPaths`) to present the final report in Tirion chat.",
    };
  }

  if (name === "hypo_status") {
    const waitSeconds =
      typeof rawArgs.waitSeconds === "number" && Number.isFinite(rawArgs.waitSeconds)
        ? Math.min(Math.max(0, Math.round(rawArgs.waitSeconds)), 45)
        : 0;
    const bgStatusPath = join(dirs.swarmStateDir, "mcp-run.json");
    if (waitSeconds > 0) {
      const deadline = Date.now() + waitSeconds * 1000;
      while (Date.now() < deadline) {
        const curBg = existsSync(bgStatusPath)
          ? (JSON.parse(readFileSync(bgStatusPath, "utf8")) as { status?: string })
          : undefined;
        const curCp = new SwarmCheckpointStore(dirs.checkpointPath).load();
        const curStatus = curBg?.status === "failed" ? "failed" : (curCp?.status ?? curBg?.status ?? "idle");
        if (curStatus !== "running") {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    const checkpoint = new SwarmCheckpointStore(dirs.checkpointPath).load();
    const bgStatus = existsSync(bgStatusPath)
      ? (JSON.parse(readFileSync(bgStatusPath, "utf8")) as {
          runId?: string;
          status?: string;
          error?: string;
          startedAt?: string;
          finishedAt?: string;
        })
      : undefined;
    const decisions = new DecisionStore(dirs.decisionsPath);
    const pendingDecisions = decisions.listPending();
    const logger = new NightShiftLogger({ logPath: dirs.logPath, runId: "status-read" });
    const recentLimit = asPositiveInt(rawArgs.recentEvents, 12);
    const recentEvents = logger.readEvents().slice(-recentLimit);
    const latestCycle = checkpoint?.cycles.at(-1);

    return {
      ok: true,
      targetDir: dirs.targetDir,
      stateDir: dirs.stateDir,
      hasRun: Boolean(checkpoint || bgStatus),
      status: bgStatus?.status === "failed" ? "failed" : (checkpoint?.status ?? bgStatus?.status ?? "idle"),
      runId: checkpoint?.runId ?? bgStatus?.runId ?? null,
      backgroundError: bgStatus?.error ?? null,
      currentCycle: checkpoint?.currentCycle ?? 0,
      totalTokensUsed: checkpoint?.totalTokensUsed ?? 0,
      totalTokensSaved: checkpoint?.totalTokensSaved ?? 0,
      latestCycleAgents: latestCycle
        ? latestCycle.plan.agents.map((a) => ({
            id: a.id,
            role: a.role,
            backend: a.backend,
            mode: a.mode,
            dependsOn: a.dependsOn,
            status: latestCycle.agentStatuses[a.id] ?? "pending",
            summary: latestCycle.agentResults[a.id]?.summary ?? null,
            changedFiles: latestCycle.agentResults[a.id]?.changedFiles ?? [],
          }))
        : [],
      pendingDecisions,
      recentEvents,
    };
  }

  if (name === "hypo_decisions") {
    const store = new DecisionStore(dirs.decisionsPath);
    const status = asString(rawArgs.status, "pending");
    const list =
      status === "pending"
        ? store.listPending()
        : status === "all"
          ? store.listAll()
          : store.listAll().filter((d) => d.status === status);
    return {
      ok: true,
      decisionsPath: dirs.decisionsPath,
      count: list.length,
      decisions: list,
    };
  }

  if (name === "hypo_resolve_decision") {
    const id = asString(rawArgs.id);
    const status = asString(rawArgs.status);
    const note = asString(rawArgs.note);
    if (!id || (status !== "approved" && status !== "rejected" && status !== "steered")) {
      return { ok: false, error: "Expected `id` and `status` in approved|rejected|steered." };
    }
    const store = new DecisionStore(dirs.decisionsPath);
    const updated = store.resolve(id, status, note || `${status} via Tirion MCP`);
    new NightShiftLogger({ logPath: dirs.logPath, runId: "tirion-mcp" }).log({
      phase: "hitl-decision",
      agent: "tirion-ide",
      severity: "decision",
      event: "decision_resolved",
      message: `Resolved ${updated.id} -> ${updated.status}: ${updated.humanResponse ?? ""}`,
      refs: { decisionId: updated.id, status: updated.status },
    });
    return { ok: true, decision: updated };
  }

  if (name === "hypo_query_knowledge") {
    mkdirSync(dirs.knowledgeDir, { recursive: true });
    const scope = asString(rawArgs.scope, "summary");
    const limit = Math.min(asPositiveInt(rawArgs.limit, 10), 50);
    const journal = new ResearchJournal(dirs.knowledgeDir);
    const matrix = new EvolutionMatrix(dirs.knowledgeDir);
    const graph = new HypothesisGraph(dirs.knowledgeDir);
    try {
      const entries = journal.readAll();
      const rows = matrix.listAll();
      const state = graph.getState();
      if (scope === "journal") {
        return { ok: true, total: entries.length, entries: entries.slice(-limit) };
      }
      if (scope === "matrix") {
        return { ok: true, total: rows.length, rows: rows.slice(-limit), totalCost: matrix.getTotalCost() };
      }
      if (scope === "hypotheses") {
        return { ok: true, nodes: state.nodes.slice(-limit), edges: state.edges.slice(-limit) };
      }
      if (scope === "pareto") {
        const objectives: ObjectiveMetricSpec[] = [
          { key: "predictive.f1", label: "F1", direction: "maximize", weight: 1 },
          { key: "efficiency.latency_ms", label: "Latency (ms)", direction: "minimize", weight: 1 },
        ];
        return { ok: true, ...computeParetoFrontier(rows, objectives) };
      }
      return {
        ok: true,
        knowledgeDir: dirs.knowledgeDir,
        journalCount: entries.length,
        matrixCount: rows.length,
        hypothesisNodeCount: state.nodes.length,
        hypothesisEdgeCount: state.edges.length,
        recentJournal: entries.slice(-Math.min(limit, 5)),
      };
    } finally {
      matrix.close();
    }
  }

  if (name === "hypo_report") {
    const title = asString(rawArgs.title) || undefined;
    const paths = generateMorningReports(dirs.stateDir, dirs.reportsDir, { title });
    const data = loadMorningReportData(dirs.stateDir, { title });
    const markdown = existsSync(paths.markdownPath)
      ? readFileSync(paths.markdownPath, "utf8")
      : "";
    return {
      ok: true,
      stats: data.stats,
      markdownPath: paths.markdownPath,
      htmlPath: paths.htmlPath,
      markdown,
    };
  }

  throw new Error(`Unknown MCP tool: ${name}`);
}

export async function processJsonRpcMessage(
  msg: JsonRpcRequest,
  opts: McpServerOptions = {},
): Promise<Record<string, unknown> | null> {
  if (msg.method === "notifications/initialized" || msg.id === undefined) {
    return null;
  }

  try {
    if (msg.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "project-hypo-omega",
            version: "1.0.0",
          },
        },
      };
    }

    if (msg.method === "ping") {
      return { jsonrpc: "2.0", id: msg.id, result: {} };
    }

    if (msg.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: msg.id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (msg.method === "tools/call") {
      const toolName = asString(msg.params?.name);
      const toolArgs =
        msg.params?.arguments && typeof msg.params.arguments === "object"
          ? (msg.params.arguments as Record<string, unknown>)
          : {};
      const payload = await handleMcpToolCall(toolName, toolArgs, opts);
      return {
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          isError: payload.ok === false,
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    };
  } catch (error) {
    return {
      jsonrpc: "2.0",
      id: msg.id,
      error: {
        code: -32000,
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export function startMcpStdioServer(opts: McpServerOptions = {}): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    try {
      const msg = JSON.parse(trimmed) as JsonRpcRequest;
      const response = await processJsonRpcMessage(msg, opts);
      if (response) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: errMsg } })}\n`,
      );
    }
  });
}

const isDirectExec = process.argv[1]?.replaceAll("\\", "/").endsWith("/mcp/server.js") ||
  process.argv[1]?.replaceAll("\\", "/").endsWith("/mcp/server.ts");
if (isDirectExec) {
  startMcpStdioServer();
}
