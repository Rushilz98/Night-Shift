import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { ResearchBrain } from "../engine/brain.js";
import { DecisionStore } from "../engine/decision-store.js";
import { ResearchObjectiveSchema } from "../schemas/index.js";
import { SwarmCheckpointStore } from "../swarm/checkpoint.js";
import { DynamicSwarmOrchestrator } from "../swarm/orchestrator.js";
import { TirionWorker, type CommandExecutor } from "../workers/tirion-worker.js";
import { WorktreeManager } from "../workers/worktree.js";
import { createStreamingClaudeTransport, type StreamUiEvent } from "./claude-stream.js";
import { createStreamingOmegaTransport } from "./omega-stream.js";

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.HYPO_UI_API_PORT || 4177);
const HOST = "127.0.0.1";
const ROOT_DIR = path.resolve(process.cwd());

const DEFAULT_PROTECTED_PATHS = [
  "experiments/protocol.json",
  "experiments/eval_gate.py",
  "data/splits/",
];

const WINDOWS_PASS_ENV = [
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
];

interface ActiveRun {
  runId: string;
  targetFolder: string;
  stateDir: string;
  checkpointPath: string;
  decisionsPath: string;
  transcriptsPath: string;
  logPath: string;
  readOnly: boolean;
  approvalMode: "readonly" | "manual" | "auto";
  planner: "codex" | "claude";
  objective: string;
  startedAt: string;
  done: boolean;
  stopRequested?: boolean;
  error: string | null;
  finalStatus: string | null;
  orchestrator?: DynamicSwarmOrchestrator;
  liveThinking: string[];
  liveEvents: StreamUiEvent[];
  liveAgentTranscripts: Record<
    string,
    Array<{
      id: string;
      type: "thought" | "text" | "tool";
      kind?: "READ" | "EDIT" | "SHELL" | "WEB" | "DOWNLOAD";
      label?: string;
      lines?: string[];
      content?: string;
      output?: string;
      diff?: string[];
    }>
  >;
}

const activeRuns = new Map<string, ActiveRun>();

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

async function pickFolderNative(): Promise<string | null> {
  if (process.platform !== "win32") {
    throw new Error("Native folder dialog is currently wired for Windows only.");
  }

  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$dialog = New-Object System.Windows.Forms.OpenFileDialog",
    "$dialog.Title = 'Select target repository folder for Project-Hypo'",
    "$dialog.ValidateNames = $false",
    "$dialog.CheckFileExists = $false",
    "$dialog.CheckPathExists = $true",
    "$dialog.FileName = 'Select Folder'",
    "$dialog.Filter = 'Folders|*.thisextensiondoesnotexist'",
    "$top = New-Object System.Windows.Forms.Form",
    "$top.TopMost = $true",
    "$top.Width = 1",
    "$top.Height = 1",
    "$top.StartPosition = 'CenterScreen'",
    "$result = $dialog.ShowDialog($top)",
    "$top.Dispose()",
    "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output (Split-Path -Parent $dialog.FileName) }",
  ].join("; ");

  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", script],
    { timeout: 120_000, windowsHide: true },
  );

  const selected = stdout.trim();
  return selected ? path.resolve(selected) : null;
}

function validateFolder(rawPath: string) {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { ok: false, error: "Folder path is required." };
  }
  const resolved = path.resolve(trimmed);
  const exists = existsSync(resolved);
  if (!exists) {
    return {
      ok: true,
      exists: false,
      isDirectory: false,
      isGitRepo: false,
      path: resolved,
      name: path.basename(resolved),
    };
  }
  const st = statSync(resolved);
  if (!st.isDirectory()) {
    return {
      ok: true,
      exists: true,
      isDirectory: false,
      isGitRepo: false,
      path: resolved,
      name: path.basename(resolved),
    };
  }
  const isGitRepo = existsSync(path.join(resolved, ".git"));
  return {
    ok: true,
    exists: true,
    isDirectory: true,
    isGitRepo,
    path: resolved,
    name: path.basename(resolved) || resolved,
  };
}

function readLogTail(logPath: string, limit = 40): Array<{ ts?: string; event?: string; message?: string; raw?: string }> {
  if (!existsSync(logPath)) return [];
  try {
    const lines = readFileSync(logPath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-limit);
    return lines.map((line) => {
      const jsonStart = line.indexOf("{");
      if (jsonStart >= 0) {
        try {
          const parsed = JSON.parse(line.slice(jsonStart)) as Record<string, unknown>;
          return {
            ts: typeof parsed.timestamp === "string" ? parsed.timestamp : typeof parsed.ts === "string" ? parsed.ts : undefined,
            event: typeof parsed.event === "string" ? parsed.event : undefined,
            message: typeof parsed.message === "string" ? parsed.message : undefined,
          };
        } catch {
          // Fall through to raw
        }
      }
      return { raw: line };
    });
  } catch {
    return [];
  }
}

function buildRunSnapshot(run: ActiveRun) {
  const checkpoint = new SwarmCheckpointStore(run.checkpointPath).load();
  const pendingDecisions = existsSync(run.decisionsPath)
    ? new DecisionStore(run.decisionsPath).listPending()
    : [];
  const cycles = checkpoint?.cycles ?? [];
  const latestCycle = cycles[cycles.length - 1];

  const mapCycleAgents = (cycle: (typeof cycles)[number]) =>
    cycle.plan.agents.map((a) => {
      const res = cycle.agentResults[a.id];
      return {
        id: a.id,
        displayName: a.displayName,
        role: a.role,
        objective: a.objective,
        rationale: a.rationale,
        backend: a.backend,
        mode: a.mode,
        taskPrompt: a.taskPrompt,
        successCriteria: a.successCriteria,
        status: cycle.agentStatuses[a.id] ?? "pending",
        summary: res?.summary ?? "",
        keyFindings: res?.keyFindings ?? [],
        evidenceStatus: res?.evidenceStatus ?? null,
        artifacts: res?.artifacts ?? [],
        changedFiles: res?.changedFiles ?? [],
        uncertainties: res?.uncertainties ?? [],
        recommendedNextSteps: res?.recommendedNextSteps ?? [],
        confidence: res?.confidence ?? null,
        durationMs: res?.durationMs ?? null,
        tokensUsed: res?.tokensUsed ?? null,
        error: res?.error ?? null,
      };
    });

  // Return each wave separately so follow-up waves render as separate Agent Swarm cards in the same chat
  const waves = cycles.map((cycle) => ({
    index: cycle.cycle,
    reasoningSummary: cycle.plan.reasoningSummary,
    reflection: cycle.reflection?.summary ?? null,
    agents: mapCycleAgents(cycle),
  }));

  const agents = latestCycle ? mapCycleAgents(latestCycle) : [];

  return {
    runId: run.runId,
    targetFolder: run.targetFolder,
    stateDir: run.stateDir,
    readOnly: run.readOnly,
    objective: run.objective,
    startedAt: run.startedAt,
    done: run.done,
    error: run.error,
    status: run.finalStatus ?? checkpoint?.status ?? "running",
    reasoningSummary: latestCycle?.plan.reasoningSummary ?? "",
    reflection: latestCycle?.reflection?.summary ?? null,
    agents,
    waves,
    pendingDecisions: pendingDecisions.map((d) => ({
      id: d.id,
      title: d.title,
      reason: d.reason,
      status: d.status,
    })),
    liveThinking: run.liveThinking.slice(-16),
    liveEvents: run.liveEvents.slice(-24),
    liveAgentTranscripts: run.liveAgentTranscripts,
  };
}

function formatChatHistory(history: unknown): string {
  if (!Array.isArray(history) || history.length === 0) return "";
  const lines: string[] = ["## Prior Conversation Context"];
  for (const item of history.slice(-6)) {
    if (!item || typeof item !== "object") continue;
    const h = item as Record<string, unknown>;
    const prompt = typeof h.prompt === "string" ? h.prompt.trim() : "";
    const summary = typeof h.summary === "string" ? h.summary.trim() : "";
    const files = Array.isArray(h.changedFiles)
      ? h.changedFiles.filter((f): f is string => typeof f === "string" && f.length > 0)
      : [];
    if (prompt) lines.push(`User: ${prompt}`);
    if (summary) lines.push(`Omega: ${summary.slice(0, 400)}`);
    if (files.length > 0) lines.push(`Changed files: ${files.join(", ")}`);
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

function loadTranscripts(transcriptsPath: string): ActiveRun["liveAgentTranscripts"] {
  if (!existsSync(transcriptsPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(transcriptsPath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ActiveRun["liveAgentTranscripts"])
      : {};
  } catch {
    return {};
  }
}

function saveTranscripts(run: ActiveRun) {
  try {
    mkdirSync(path.dirname(run.transcriptsPath), { recursive: true });
    writeFileSync(run.transcriptsPath, JSON.stringify(run.liveAgentTranscripts), "utf8");
  } catch {
    // Non-fatal persistence error
  }
}

function listSavedRuns(targetFolder: string) {
  const uiRunsDir = path.join(targetFolder, ".hypo", "ui-runs");
  if (!existsSync(uiRunsDir)) return [];
  const entries = readdirSync(uiRunsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  const results: Array<{
    runId: string;
    title: string;
    status: string;
    waveCount: number;
    updatedAt: string;
    done: boolean;
  }> = [];

  for (const entry of entries) {
    const cpPath = path.join(uiRunsDir, entry.name, "state", "swarm-checkpoint.json");
    if (!existsSync(cpPath)) continue;
    try {
      const cp = new SwarmCheckpointStore(cpPath).load();
      if (!cp) continue;
      const st = statSync(cpPath);
      const active = activeRuns.get(cp.runId);
      const status = active?.finalStatus ?? cp.status;
      const firstTitle = cp.cycles?.[0]?.plan.reasoningSummary?.slice(0, 56);
      results.push({
        runId: cp.runId,
        title: firstTitle || cp.runId,
        status,
        waveCount: cp.cycles?.length ?? 0,
        updatedAt: cp.updatedAt || st.mtime.toISOString(),
        done: active ? active.done : status === "completed" || status === "stopped",
      });
    } catch {
      // Skip corrupt checkpoint
    }
  }

  return results.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, 20);
}

function hydrateSavedRun(targetFolder: string, runId: string): ActiveRun | null {
  const existing = activeRuns.get(runId);
  if (existing) return existing;
  const stateDir = path.join(targetFolder, ".hypo", "ui-runs", runId);
  const checkpointPath = path.join(stateDir, "state", "swarm-checkpoint.json");
  if (!existsSync(checkpointPath)) return null;
  const cp = new SwarmCheckpointStore(checkpointPath).load();
  if (!cp) return null;
  const decisionsPath = path.join(stateDir, "state", "decisions.json");
  const transcriptsPath = path.join(stateDir, "state", "agent-transcripts.json");
  const logPath = path.join(stateDir, "runs", "night-shift.log");

  const run: ActiveRun = {
    runId: cp.runId,
    targetFolder,
    stateDir,
    checkpointPath,
    decisionsPath,
    transcriptsPath,
    logPath,
    readOnly: false,
    approvalMode: "manual",
    planner: "codex",
    objective: cp.cycles?.[0]?.plan.reasoningSummary || cp.runId,
    startedAt: cp.startedAt || new Date().toISOString(),
    done: cp.status === "completed" || cp.status === "stopped",
    error: null,
    finalStatus: cp.status,
    liveThinking: cp.cycles.map((c) => c.plan.reasoningSummary).filter(Boolean),
    liveEvents: [],
    liveAgentTranscripts: loadTranscripts(transcriptsPath),
  };
  activeRuns.set(cp.runId, run);
  return run;
}

function startRun(params: {
  runId?: string;
  targetFolder: string;
  objectiveText: string;
  approvalMode: "readonly" | "manual" | "auto";
  maxCycles: number;
  maxAgentsPerCycle: number;
  planner: "codex" | "claude";
  historyContext?: string;
}): ActiveRun {
  const readOnly = params.approvalMode === "readonly";
  const isAuto = params.approvalMode === "auto";
  const effectiveMaxCycles = isAuto
    ? Math.max(params.maxCycles, 999)
    : Math.max(params.maxCycles, 20);
  const effectiveMaxAgents = isAuto
    ? Math.max(params.maxAgentsPerCycle, 24)
    : Math.max(params.maxAgentsPerCycle, 12);
  const maxWallClockMinutes = Number(process.env.HYPO_MAX_WALL_CLOCK_MINUTES || 480);
  const runId = params.runId || `hypo-${Date.now().toString(36)}`;
  const stateDir = path.join(params.targetFolder, ".hypo", "ui-runs", runId);
  const knowledgeDir = path.join(stateDir, "knowledge");
  const swarmStateDir = path.join(stateDir, "state");
  const checkpointPath = path.join(swarmStateDir, "swarm-checkpoint.json");
  const decisionsPath = path.join(swarmStateDir, "decisions.json");
  const transcriptsPath = path.join(swarmStateDir, "agent-transcripts.json");
  const logPath = path.join(stateDir, "runs", "night-shift.log");

  mkdirSync(knowledgeDir, { recursive: true });
  mkdirSync(swarmStateDir, { recursive: true });
  mkdirSync(path.dirname(logPath), { recursive: true });

  const contextBlock = params.historyContext ? `\n\n${params.historyContext}` : "";
  const description = readOnly
    ? `${params.objectiveText} STRICTLY READ-ONLY: spawn only mode="ask" or mode="plan" agents with requiresWorktree=false.${contextBlock}`
    : params.approvalMode === "auto"
      ? `${params.objectiveText} AUTONOMOUS NIGHT-SHIFT MODE: keep iterating safely within policy gates and assign every code edit to a tirion-gpt worker with mode="build" and requiresWorktree=true.${contextBlock}`
      : `${params.objectiveText} For any code edit, assign a tirion-gpt worker with mode="build" and requiresWorktree=true.${contextBlock}`;

  const objective = ResearchObjectiveSchema.parse({
    id: runId,
    title: params.objectiveText.slice(0, 72) || "Project-Hypo Research Run",
    description,
    primaryMetrics: [
      { key: "predictive.f1", label: "F1 Score", direction: "maximize", weight: 1 },
    ],
    secondaryMetrics: [
      { key: "efficiency.latency_ms", label: "Latency (ms)", direction: "minimize", weight: 1 },
    ],
    protectedPaths: DEFAULT_PROTECTED_PATHS,
    budget: {
      maxIterations: isAuto ? 999 : 20,
      maxWallClockMinutes: Number.isFinite(maxWallClockMinutes) && maxWallClockMinutes > 0 ? maxWallClockMinutes : 480,
      maxRetriesPerIssue: isAuto ? 5 : 2,
    },
    createdAt: new Date().toISOString(),
  });

  const run: ActiveRun = {
    runId,
    targetFolder: params.targetFolder,
    stateDir,
    checkpointPath,
    decisionsPath,
    transcriptsPath,
    logPath,
    readOnly,
    approvalMode: params.approvalMode,
    planner: params.planner,
    objective: params.objectiveText,
    startedAt: new Date().toISOString(),
    done: false,
    error: null,
    finalStatus: null,
    liveThinking: [],
    liveEvents: [],
    liveAgentTranscripts: loadTranscripts(transcriptsPath),
  };
  activeRuns.set(runId, run);

  const resolveTirionExe = () => {
    if (process.platform === "win32") {
      const local = process.env.LOCALAPPDATA ?? "";
      const candidate = path.join(local, "Programs", "tirion", "tirion.exe");
      if (existsSync(candidate)) return candidate;
      return "tirion.exe";
    }
    return "tirion";
  };

  const findTargetAgentKey = (args: string[], cwd: string): string => {
    const checkpoint = new SwarmCheckpointStore(run.checkpointPath).load();
    const latest = checkpoint?.cycles?.[checkpoint.cycles.length - 1];
    const cyclePrefix = latest ? `${latest.cycle}:` : "1:";
    const promptArgIdx = args.indexOf("--prompt");
    const promptText = promptArgIdx >= 0 ? args[promptArgIdx + 1] ?? "" : args.join(" ");
    if (latest) {
      // Match by worktree path containing agent id (check exact cycle worktree name too)
      for (const a of latest.plan.agents) {
        if (cwd.toLowerCase().includes(a.id.toLowerCase())) return `${cyclePrefix}${a.id}`;
      }
      // Match by role or objective snippet in the prompt
      for (const a of latest.plan.agents) {
        if (a.role && promptText.includes(a.role)) return `${cyclePrefix}${a.id}`;
      }
      // Fallback to first currently-running tirion-gpt agent
      const running = latest.plan.agents.find(
        (a) => a.backend === "tirion-gpt" && latest.agentStatuses[a.id] === "running",
      );
      if (running) return `${cyclePrefix}${running.id}`;
    }
    return `${cyclePrefix}worker`;
  };

  const pushAgentItem = (
    agentId: string,
    entry: ActiveRun["liveAgentTranscripts"][string][number],
  ) => {
    const list = (run.liveAgentTranscripts[agentId] ??= []);
    if (list.some((x) => x.id === entry.id)) return;
    list.push(entry);
    if (list.length > 40) list.shift();
    saveTranscripts(run);
  };

  const streamingTirionExecutor: CommandExecutor = (command, args, options) => {
    const bin = command === "tirion" ? resolveTirionExe() : command;
    const agentId = findTargetAgentKey(args, options.cwd);
    let seq = 0;

    return new Promise((resolve) => {
      const child = spawn(bin, args, {
        cwd: options.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      });

      let stdout = "";
      let stderr = "";
      let buf = "";
      let done = false;

      const finish = (exitCode: number) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ exitCode, stdout, stderr });
      };

      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore
        }
        stderr += `\nTimed out after ${options.timeoutMs}ms`;
        finish(143);
      }, options.timeoutMs);

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }
        const rawType = typeof ev.type === "string" ? ev.type : "";
        const data = (ev.data && typeof ev.data === "object" ? ev.data : ev) as Record<
          string,
          unknown
        >;

        // Skip noisy lifecycle & pricing ticks
        if (
          rawType === "stream_header" ||
          rawType === "accepted" ||
          rawType === "started" ||
          rawType === "pricing_status" ||
          rawType.includes("delta")
        ) {
          return;
        }

        const formatToolLabel = (name: string, argsObj: Record<string, unknown>): {
          kind: "READ" | "EDIT" | "SHELL" | "WEB" | "DOWNLOAD";
          label: string;
        } => {
          const lower = name.toLowerCase();
          if (lower === "read_slice" || lower === "read_file" || lower === "read") {
            const p = typeof argsObj.path === "string" ? argsObj.path : "";
            return { kind: "READ", label: p ? `Read ${p}` : "Read file" };
          }
          if (lower === "grep" || lower === "search") {
            const pat = typeof argsObj.pattern === "string" ? argsObj.pattern : "";
            return { kind: "WEB", label: pat ? `Search ${pat.slice(0, 52)}` : "Search code" };
          }
          if (lower === "glob" || lower === "list") {
            const p = typeof argsObj.path === "string" ? argsObj.path : ".";
            const pat = typeof argsObj.pattern === "string" ? argsObj.pattern : "*";
            return { kind: "READ", label: `List ${p}/${pat}`.slice(0, 68) };
          }
          if (lower === "decl_search") {
            const q = typeof argsObj.query === "string" ? argsObj.query : "";
            return { kind: "WEB", label: q ? `Find symbols · ${q}` : "Find symbols" };
          }
          if (lower === "memory") {
            const op = typeof argsObj.op === "string" ? argsObj.op : "read";
            const mName = typeof argsObj.name === "string" ? argsObj.name : "";
            return { kind: "READ", label: `Memory (${op}) ${mName}`.trim() };
          }
          if (lower.includes("edit") || lower.includes("patch") || lower.includes("write")) {
            const p = typeof argsObj.path === "string" ? argsObj.path : "";
            return { kind: "EDIT", label: p ? `Edit ${p}` : `Edit (${name})` };
          }
          if (lower.includes("shell") || lower.includes("bash") || lower.includes("command") || lower.includes("exec")) {
            const cmd = typeof argsObj.command === "string" ? argsObj.command : name;
            return { kind: "SHELL", label: cmd.slice(0, 80) };
          }
          return { kind: "READ", label: name };
        };

        const formatToolOutput = (content: unknown): string | undefined => {
          if (!content) return undefined;
          if (typeof content === "string") return content.slice(0, 1200);
          if (typeof content === "object") {
            const c = content as Record<string, unknown>;
            if (typeof c.error === "string" && c.error.trim()) {
              const retryNote = typeof c.retry === "string" && c.retry.trim() ? `\n${c.retry.trim()}` : "";
              return `${c.error.trim()}${retryNote}`.slice(0, 400);
            }
            // For shell execution results, show clean stdout/stderr instead of sandbox wrapper metadata JSON
            if (typeof c.command === "string" && (typeof c.stdout === "string" || typeof c.stderr === "string")) {
              const out = typeof c.stdout === "string" ? c.stdout.trim() : "";
              const err = typeof c.stderr === "string" ? c.stderr.trim() : "";
              const code = typeof c.exit_code === "number" ? c.exit_code : 0;
              if (out) return err ? `${out}\n\nstderr:\n${err}` : out.slice(0, 1200);
              if (err) return `exit ${code}\n${err}`.slice(0, 1200);
              return `exit ${code} (no output)`;
            }
            if (typeof c.output === "string" && c.output.trim()) return c.output.slice(0, 1200);
            if (Array.isArray(c.paths)) return c.paths.join("\n").slice(0, 1200);
            if (Array.isArray(c.packets)) {
              const lines = c.packets
                .slice(0, 20)
                .map((pkt) => {
                  const pObj = pkt && typeof pkt === "object" ? (pkt as Record<string, unknown>) : {};
                  const sym =
                    pObj.symbol && typeof pObj.symbol === "object"
                      ? (pObj.symbol as Record<string, unknown>)
                      : pObj;
                  const sig =
                    typeof sym.signature === "string"
                      ? sym.signature
                      : `${typeof sym.kind === "string" ? sym.kind : ""} ${typeof sym.name === "string" ? sym.name : ""}`.trim();
                  const filePath = typeof sym.path === "string" ? sym.path : "";
                  const span = sym.span && typeof sym.span === "object" ? (sym.span as Record<string, unknown>) : undefined;
                  const startLine =
                    span?.start && typeof span.start === "object"
                      ? (span.start as Record<string, unknown>).line
                      : undefined;
                  const endLine =
                    span?.end && typeof span.end === "object"
                      ? (span.end as Record<string, unknown>).line
                      : undefined;
                  const range =
                    startLine !== undefined
                      ? endLine !== undefined
                        ? `:${startLine}-${endLine}`
                        : `:${startLine}`
                      : "";
                  return sig ? `${sig}  —  ${filePath}${range}` : filePath;
                })
                .filter(Boolean);
              if (lines.length > 0) return lines.join("\n").slice(0, 1200);
            }
            if (Array.isArray(c.matches)) {
              return c.matches
                .slice(0, 15)
                .map((m) => {
                  const obj = m && typeof m === "object" ? (m as Record<string, unknown>) : {};
                  const p = typeof obj.path === "string" ? obj.path : "";
                  const ln = obj.line !== undefined ? `:${obj.line}` : "";
                  const txt = typeof obj.text === "string" ? `  ${obj.text.trim()}` : "";
                  return `${p}${ln}${txt}`;
                })
                .join("\n")
                .slice(0, 1200);
            }
            if (typeof c.text === "string" && c.text.trim()) return c.text.slice(0, 1200);
            if (typeof c.content === "string" && c.content.trim()) return c.content.slice(0, 1200);
            return JSON.stringify(c, null, 2).slice(0, 1200);
          }
          return undefined;
        };

        if (rawType === "tool_call_started") {
          const callId = typeof data.call_id === "string" ? data.call_id : `call-${++seq}`;
          const name = typeof data.name === "string" ? data.name : "tool";
          const argsObj = (
            data.arguments && typeof data.arguments === "object" ? data.arguments : {}
          ) as Record<string, unknown>;
          const { kind, label } = formatToolLabel(name, argsObj);
          const argsPreview =
            Object.keys(argsObj).length > 0 ? JSON.stringify(argsObj, null, 2).slice(0, 800) : undefined;
          pushAgentItem(agentId, {
            id: `${agentId}-${callId}`,
            type: "tool",
            kind,
            label,
            output: argsPreview,
          });
          console.log(`[tirion-stream:${agentId}] started ${label}`);
          return;
        }

        if (rawType === "tool_call_completed") {
          const callId = typeof data.call_id === "string" ? data.call_id : "";
          const toolName = typeof data.tool_name === "string" ? data.tool_name : "tool";
          const contentObj =
            data.content && typeof data.content === "object"
              ? (data.content as Record<string, unknown>)
              : undefined;
          const targetId = `${agentId}-${callId}`;
          const list = (run.liveAgentTranscripts[agentId] ??= []);
          const existing = callId ? list.find((x) => x.id === targetId) : undefined;

          // For apply_patch, show the real edited filename(s) + live green/red `git diff` instead of SHA256 metadata JSON
          if (toolName.toLowerCase() === "apply_patch" && contentObj && Array.isArray(contentObj.files)) {
            const filePaths = contentObj.files
              .map((f) => (f && typeof f === "object" && typeof (f as Record<string, unknown>).path === "string" ? String((f as Record<string, unknown>).path) : ""))
              .filter(Boolean);
            const prettyLabel =
              filePaths.length === 0
                ? "Edited files"
                : filePaths.length === 1
                  ? `Edited ${filePaths[0]}`
                  : `Edited ${filePaths[0]} · +${filePaths.length - 1} more`;

            const entry =
              existing ??
              (() => {
                const created: ActiveRun["liveAgentTranscripts"][string][number] = {
                  id: targetId || `${agentId}-edit-${++seq}`,
                  type: "tool",
                  kind: "EDIT",
                  label: prettyLabel,
                };
                pushAgentItem(agentId, created);
                return created;
              })();
            entry.label = prettyLabel;
            entry.kind = "EDIT";
            entry.output = filePaths.join("\n") || undefined;

            if (filePaths.length > 0) {
              void execFileAsync("git", ["diff", "--", ...filePaths], {
                cwd: options.cwd,
                timeout: 8000,
                windowsHide: true,
              })
                .then(({ stdout: diffOut }) => {
                  const lines = diffOut.split(/\r?\n/).filter((l) => l.length > 0).slice(0, 200);
                  if (lines.length > 0) {
                    entry.diff = lines;
                  }
                })
                .catch(() => {
                  // Leave file list output as fallback
                });
            }
            return;
          }

          const outText = formatToolOutput(data.content);
          if (existing) {
            if (outText) existing.output = outText;
          } else {
            pushAgentItem(agentId, {
              id: targetId || `${agentId}-done-${++seq}`,
              type: "tool",
              kind: "READ",
              label: toolName,
              output: outText,
            });
          }
          return;
        }

        // Capture reasoning / assistant messages
        const lower = rawType.toLowerCase();
        if (lower.includes("reason") || lower.includes("think")) {
          const txt =
            typeof data.text === "string"
              ? data.text.trim()
              : typeof data.summary === "string"
                ? data.summary.trim()
                : "";
          if (txt) {
            pushAgentItem(agentId, {
              id: `${agentId}-t-${Date.now().toString(36)}-${++seq}`,
              type: "thought",
              label: "Thinking",
              lines: [txt.slice(0, 320)],
            });
          }
          return;
        }

        if (lower.includes("message") && typeof data.text === "string" && data.text.trim()) {
          const txt = data.text.trim();
          if (!txt.startsWith("{") && !txt.startsWith("```json")) {
            pushAgentItem(agentId, {
              id: `${agentId}-m-${Date.now().toString(36)}-${++seq}`,
              type: "text",
              content: txt.slice(0, 480),
            });
          }
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf8");
        stdout += str;
        buf += str;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? "";
        for (const l of lines) handleLine(l);
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        stderr += err.message;
        finish(1);
      });

      child.on("close", (code) => {
        if (buf.trim()) handleLine(buf);
        finish(code ?? 1);
      });
    });
  };

  const streamCallbacks = {
    onThinkingChunk: (text: string) => {
      const compact = text.replace(/\s+/g, " ").trim().slice(0, 180);
      if (!compact) return;
      const last = run.liveThinking[run.liveThinking.length - 1];
      if (last === compact) return;
      // Update the growing sentence in place instead of appending duplicate prefixes
      if (last && compact.startsWith(last.slice(0, Math.min(20, last.length)))) {
        run.liveThinking[run.liveThinking.length - 1] = compact;
      } else {
        run.liveThinking.push(compact);
        if (run.liveThinking.length > 30) run.liveThinking.shift();
      }
    },
    onEvent: (ev: StreamUiEvent) => {
      // Avoid duplicate "Plan ready" rows across reflection/retry calls
      if (ev.label === "Plan ready" && run.liveEvents.some((x) => x.label === "Plan ready")) {
        return;
      }
      run.liveEvents.push(ev);
      if (run.liveEvents.length > 80) run.liveEvents.shift();
      console.log(`[hypo-ui-api] ${runId} | ${ev.label}: ${ev.subject ?? ""}`);
    },
  };

  const streamingTransport =
    params.planner === "claude"
      ? createStreamingClaudeTransport(streamCallbacks)
      : createStreamingOmegaTransport(streamCallbacks);

  const brain = new ResearchBrain({
    backend: params.planner === "claude" ? "claude-code" : "codex-oauth",
    model: params.planner === "claude" ? "claude-sonnet-5" : "codex-oauth",
    transport: streamingTransport,
  });
  const worker = new TirionWorker({
    useOmegaSubagent: false,
    executor: streamingTirionExecutor,
    passEnv: WINDOWS_PASS_ENV,
  });
  const worktreeManager = new WorktreeManager(params.targetFolder);

  const createOrchestratorInstance = () =>
    new DynamicSwarmOrchestrator({
      rootDir: params.targetFolder,
      knowledgeDir,
      stateDir: swarmStateDir,
      logPath,
      objective,
      limits: {
        maxCycles: effectiveMaxCycles,
        maxAgentsPerCycle: effectiveMaxAgents,
        maxConcurrency: isAuto ? 6 : 4,
        maxUpstreamContextChars: 16000,
      },
      brain,
      worker,
      worktreeManager,
      runId,
      echoLogs: false,
    });

  const executeAndHandlePause = () => {
    // Always construct a fresh orchestrator instance per resume so SQLite handles are never reused after close()
    const orchestrator = createOrchestratorInstance();
    run.orchestrator = orchestrator;
    void orchestrator
      .run()
      .then((summary) => {
        if (run.stopRequested) {
          run.finalStatus = "stopped";
          run.done = true;
          return;
        }
        if (run.approvalMode === "auto" && summary.status === "paused_decision") {
          const store = new DecisionStore(run.decisionsPath);
          const pending = store.listPending();
          if (pending.length > 0) {
            for (const d of pending) {
              store.resolve(d.id, "approved", "Auto-approved by Night-Shift Auto mode.");
              console.log(`[hypo-ui-api] ${runId} | auto-approved decision ${d.id}: ${d.title}`);
            }
            run.finalStatus = "running";
            run.done = false;
            executeAndHandlePause();
            return;
          }
        }
        run.finalStatus = summary.status;
        run.done = summary.status !== "paused_decision";
      })
      .catch((err) => {
        run.error = err instanceof Error ? err.message : String(err);
        run.finalStatus = "failed";
        run.done = true;
      });
  };
  executeAndHandlePause();

  return run;
}

function handleRunEventsSse(res: ServerResponse, run: ActiveRun) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": "*",
  });

  let lastPayload = "";
  let ticksSincePing = 0;
  const emit = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const tick = () => {
    const snap = buildRunSnapshot(run);
    const serialized = JSON.stringify(snap);
    if (serialized !== lastPayload) {
      lastPayload = serialized;
      ticksSincePing = 0;
      emit("snapshot", snap);
    } else {
      ticksSincePing += 1;
      if (ticksSincePing >= 15) {
        ticksSincePing = 0;
        res.write(": ping\n\n");
      }
    }
    if (run.done) {
      emit(run.error ? "run_error" : "run_done", snap);
      clearInterval(interval);
      res.end();
    }
  };

  tick();
  const interval = setInterval(tick, 600);
  res.on("close", () => clearInterval(interval));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "project-hypo-ui-api",
        activeRuns: activeRuns.size,
        time: new Date().toISOString(),
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/folder/pick") {
      const selected = await pickFolderNative();
      if (!selected) {
        sendJson(res, 200, { ok: true, cancelled: true, path: null });
        return;
      }
      sendJson(res, 200, { ...validateFolder(selected), cancelled: false });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/folder/validate") {
      const body = await readJsonBody(req);
      const rawPath = typeof body.path === "string" ? body.path : "";
      sendJson(res, 200, validateFolder(rawPath));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      const body = await readJsonBody(req);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      const rawFolder = typeof body.targetFolder === "string" ? body.targetFolder : "";
      const planner: "codex" | "claude" = body.planner === "claude" ? "claude" : "codex";
      const historyContext = formatChatHistory(body.history);
      if (!message) {
        sendJson(res, 400, { ok: false, error: "Message is required." });
        return;
      }
      const check = validateFolder(rawFolder);
      const cwd =
        check.ok && "exists" in check && check.exists && check.isDirectory ? check.path : ROOT_DIR;
      const prompt = [
        "You are Omega inside Project-Hypo. Answer the user's follow-up message clearly and concisely using the prior conversation context below. Do not output JSON schemas or invent fake agent plans.",
        historyContext,
        "",
        `User follow-up: ${message}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const transport =
        planner === "claude"
          ? createStreamingClaudeTransport()
          : createStreamingOmegaTransport({ mode: "chat" });
      const brain = new ResearchBrain({
        backend: planner === "claude" ? "claude-code" : "codex-oauth",
        model: planner === "claude" ? "claude-sonnet-5" : "codex-oauth",
        transport,
      });
      const reply = await brain.ask(prompt, cwd, { maxTurns: 1 });
      if (reply.exitCode !== 0) {
        sendJson(res, 500, { ok: false, error: reply.stderr || reply.text || `Exit ${reply.exitCode}` });
        return;
      }
      // Unwrap any stray ```json {"response":"..."} ``` wrapper so direct replies are always clean text
      let cleanReply = reply.text.trim();
      const fencedJson = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(cleanReply);
      if (fencedJson?.[1]) {
        try {
          const obj = JSON.parse(fencedJson[1].trim()) as Record<string, unknown>;
          if (typeof obj.response === "string") cleanReply = obj.response;
          else if (typeof obj.reply === "string") cleanReply = obj.reply;
          else if (typeof obj.answer === "string") cleanReply = obj.answer;
        } catch {
          // Keep original text
        }
      }
      sendJson(res, 200, { ok: true, reply: cleanReply });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/runs/list") {
      const rawFolder = url.searchParams.get("targetFolder") || "";
      const check = validateFolder(rawFolder);
      if (!check.ok || !("exists" in check) || !check.exists || !check.isDirectory) {
        sendJson(res, 200, { ok: true, runs: [] });
        return;
      }
      sendJson(res, 200, { ok: true, runs: listSavedRuns(check.path) });
      return;
    }

    const loadMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/load$/);
    if (req.method === "GET" && loadMatch) {
      const runId = decodeURIComponent(loadMatch[1]);
      const rawFolder = url.searchParams.get("targetFolder") || "";
      const check = validateFolder(rawFolder);
      const targetFolder = check.ok && "path" in check && check.path ? check.path : "";
      const run = activeRuns.get(runId) ?? (targetFolder ? hydrateSavedRun(targetFolder, runId) : null);
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Saved run not found." });
        return;
      }
      sendJson(res, 200, { ok: true, ...buildRunSnapshot(run) });
      return;
    }

    const resumeMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/resume$/);
    if (req.method === "POST" && resumeMatch) {
      const runId = decodeURIComponent(resumeMatch[1]);
      const body = await readJsonBody(req);
      const rawFolder = typeof body.targetFolder === "string" ? body.targetFolder : "";
      const check = validateFolder(rawFolder);
      const existing =
        activeRuns.get(runId) ??
        (check.ok && "path" in check && check.path ? hydrateSavedRun(check.path, runId) : null);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: "Saved run not found to resume." });
        return;
      }
      const approvalMode: "readonly" | "manual" | "auto" =
        body.approvalMode === "auto" || body.approvalMode === "readonly" || body.approvalMode === "manual"
          ? body.approvalMode
          : existing.approvalMode;
      const planner: "codex" | "claude" =
        body.planner === "claude" || body.planner === "codex" ? body.planner : existing.planner;

      const resumed = startRun({
        runId: existing.runId,
        targetFolder: existing.targetFolder,
        objectiveText: existing.objective,
        approvalMode,
        maxCycles: approvalMode === "auto" ? 10 : 5,
        maxAgentsPerCycle: 6,
        planner,
      });
      sendJson(res, 200, { ok: true, ...buildRunSnapshot(resumed) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/runs/start") {
      const body = await readJsonBody(req);
      const rawFolder = typeof body.targetFolder === "string" ? body.targetFolder : "";
      const objectiveText = typeof body.objective === "string" ? body.objective.trim() : "";
      const historyContext = formatChatHistory(body.history);
      const isFollowUp = Array.isArray(body.history) && body.history.length > 0;
      const approvalMode: "readonly" | "manual" | "auto" =
        body.approvalMode === "auto" || body.approvalMode === "readonly" || body.approvalMode === "manual"
          ? body.approvalMode
          : body.readOnly === true
            ? "readonly"
            : "manual";
      const planner: "codex" | "claude" = body.planner === "claude" ? "claude" : "codex";
      const maxCycles =
        typeof body.maxCycles === "number" && body.maxCycles > 0 ? Math.round(body.maxCycles) : 1;
      const maxAgentsPerCycle =
        typeof body.maxAgentsPerCycle === "number" && body.maxAgentsPerCycle > 0
          ? Math.round(body.maxAgentsPerCycle)
          : approvalMode === "auto"
            ? 24
            : isFollowUp
              ? 6
              : 12;

      if (!objectiveText) {
        sendJson(res, 400, { ok: false, error: "Objective is required." });
        return;
      }
      const check = validateFolder(rawFolder);
      if (!check.ok || !("exists" in check) || !check.exists || !check.isDirectory) {
        sendJson(res, 400, { ok: false, error: "Valid target repository folder is required." });
        return;
      }

      const run = startRun({
        targetFolder: check.path,
        objectiveText,
        approvalMode,
        maxCycles,
        maxAgentsPerCycle,
        planner,
        historyContext,
      });

      sendJson(res, 200, {
        ok: true,
        runId: run.runId,
        targetFolder: run.targetFolder,
        stateDir: run.stateDir,
        readOnly: run.readOnly,
      });
      return;
    }

    const eventsMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/events$/);
    if (req.method === "GET" && eventsMatch) {
      const run = activeRuns.get(decodeURIComponent(eventsMatch[1]));
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Run not found." });
        return;
      }
      handleRunEventsSse(res, run);
      return;
    }

    const stopMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/stop$/);
    if (req.method === "POST" && stopMatch) {
      const runId = decodeURIComponent(stopMatch[1]);
      const run = activeRuns.get(runId);
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Run not found." });
        return;
      }
      run.stopRequested = true;
      run.orchestrator?.requestStop("Stopped by user from Project-Hypo UI");
      console.log(`[hypo-ui-api] ${runId} | graceful stop requested by user`);
      sendJson(res, 200, { ok: true, status: "stopping" });
      return;
    }

    const decisionMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/decisions\/([^/]+)\/resolve$/);
    if (req.method === "POST" && decisionMatch) {
      const run = activeRuns.get(decodeURIComponent(decisionMatch[1]));
      const decisionId = decodeURIComponent(decisionMatch[2]);
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Run not found." });
        return;
      }
      const body = await readJsonBody(req);
      const status =
        body.status === "approved" || body.status === "rejected" || body.status === "steered"
          ? body.status
          : null;
      const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : `${status} via UI`;
      if (!status) {
        sendJson(res, 400, { ok: false, error: "status must be approved, steered, or rejected." });
        return;
      }
      const store = new DecisionStore(run.decisionsPath);
      const resolved = store.resolve(decisionId, status, note);
      const remaining = store.listPending().length;

      // Resume with a fresh orchestrator instance so SQLite handles are never reused after close()
      if (remaining === 0 && run.finalStatus === "paused_decision") {
        startRun({
          runId: run.runId,
          targetFolder: run.targetFolder,
          objectiveText: run.objective,
          approvalMode: run.approvalMode,
          maxCycles: run.approvalMode === "auto" ? 10 : 5,
          maxAgentsPerCycle: 6,
          planner: run.planner,
        });
      }

      sendJson(res, 200, { ok: true, resolved, remainingPending: remaining });
      return;
    }

    const statusMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/status$/);
    if (req.method === "GET" && statusMatch) {
      const run = activeRuns.get(decodeURIComponent(statusMatch[1]));
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Run not found." });
        return;
      }
      sendJson(res, 200, { ok: true, ...buildRunSnapshot(run) });
      return;
    }

    sendJson(res, 404, { ok: false, error: `Unknown route: ${req.method} ${url.pathname}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { ok: false, error: message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[hypo-ui-api] listening on http://${HOST}:${PORT}`);
});
