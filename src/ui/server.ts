import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ResearchBrain } from "../engine/brain.js";
import { DecisionStore } from "../engine/decision-store.js";
import { LocalRagIndex } from "../knowledge/rag.js";
import { ResearchObjectiveSchema } from "../schemas/index.js";
import { SwarmCheckpointStore } from "../swarm/checkpoint.js";
import { DynamicSwarmOrchestrator } from "../swarm/orchestrator.js";
import { TirionWorker, type CommandExecutor } from "../workers/tirion-worker.js";
import { createStreamingClaudeTransport, type StreamUiEvent } from "./claude-stream.js";
import { createStreamingOmegaTransport } from "./omega-stream.js";
import { generateMorningReports } from "../reporting/cli.js";
import { arxivSearch, downloadFile, fetchPdfText, readUrl, webSearch } from "../mcp/research-tools.js";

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
    "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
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
    approvalMode: run.approvalMode,
    planner: run.planner,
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

function getRagKnowledgeDir(rawFolder: string): string {
  const check = validateFolder(rawFolder);
  if (check.ok && "exists" in check && check.exists && check.isDirectory) {
    return path.join(check.path, ".hypo", "rag", "knowledge");
  }
  return path.join(tmpdir(), "hypo-rag", "knowledge");
}

function formatAttachmentsContext(
  attachments: unknown,
  query = "",
  rawFolder = "",
): string {
  if (!Array.isArray(attachments) || attachments.length === 0) return "";
  const blocks: string[] = ["## Attached Files"];
  const docIdsForRag: string[] = [];

  for (const item of attachments.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const a = item as Record<string, unknown>;
    const name = typeof a.name === "string" ? a.name.trim() : "file";
    const savedPath = typeof a.savedPath === "string" ? a.savedPath.trim() : "";
    const text = typeof a.extractedText === "string" ? a.extractedText.trim() : "";
    // Use inline text only for small files (<2500 chars); retrieve via RAG for larger files so context stays lean
    if (text && text.length <= 2500) {
      blocks.push(`### ${name}${savedPath ? ` (saved at ${savedPath})` : ""}\n\n${text}`);
    } else if (savedPath) {
      docIdsForRag.push(`upload:${savedPath}`);
      blocks.push(
        `### ${name} (saved at ${savedPath} — large file indexed in local RAG; only top relevant excerpts shown below)`,
      );
    } else if (text) {
      blocks.push(`### ${name}\n\n${text.slice(0, 2500)}\n... (truncated)`);
    }
  }

  if (docIdsForRag.length > 0 && query.trim()) {
    try {
      const rag = new LocalRagIndex(getRagKnowledgeDir(rawFolder));
      try {
        const hits = rag.search(query, { topK: 5, docIds: docIdsForRag });
        const ragContext = LocalRagIndex.formatContext(hits, { maxChars: 4000 });
        if (ragContext) {
          blocks.push(`### Relevant Excerpts (RAG)\n\n${ragContext}`);
        }
      } finally {
        rag.close();
      }
    } catch {
      // Non-fatal: full files remain on disk at savedPath
    }
  }

  return blocks.length > 1 ? blocks.join("\n\n") : "";
}

async function extractLocalPdfText(filePath: string): Promise<{ text: string; extractor: string }> {
  const pyScript = `
import sys
p = sys.argv[1]
def try_extract():
    try:
        import fitz
        doc = fitz.open(p)
        return ("pymupdf", "\\n\\n".join(page.get_text("text") for page in doc))
    except Exception:
        pass
    try:
        from pypdf import PdfReader
        r = PdfReader(p)
        return ("pypdf", "\\n\\n".join((pg.extract_text() or "") for pg in r.pages))
    except Exception:
        pass
    try:
        import PyPDF2
        r = PyPDF2.PdfReader(p)
        return ("PyPDF2", "\\n\\n".join((pg.extract_text() or "") for pg in r.pages))
    except Exception:
        pass
    try:
        import pdfplumber
        with pdfplumber.open(p) as pdf:
            return ("pdfplumber", "\\n\\n".join((pg.extract_text() or "") for pg in pdf.pages))
    except Exception:
        pass
    return ("none", "")
name, txt = try_extract()
print(name)
print("---HYPO_SPLIT---")
print(txt)
`;
  try {
    const { stdout } = await execFileAsync("python", ["-c", pyScript, filePath], {
      maxBuffer: 25 * 1024 * 1024,
      windowsHide: true,
    });
    const idx = stdout.indexOf("---HYPO_SPLIT---");
    if (idx !== -1) {
      const extractor = stdout.slice(0, idx).trim();
      const text = stdout.slice(idx + "---HYPO_SPLIT---".length).trim();
      if (extractor !== "none" && text) return { text, extractor };
    }
  } catch {
    // Fallback below
  }
  return {
    text: "[PDF saved to disk, but no Python PDF extractor (pypdf/pymupdf) is installed yet. Run `pip install pypdf` to enable full PDF text extraction.]",
    extractor: "none",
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
    if (summary) lines.push(`Omega: ${summary.slice(0, 2500)}`);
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
    writeFileSync(run.transcriptsPath, JSON.stringify(run.liveAgentTranscripts, null, 2), "utf8");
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

  const wasInterrupted = cp.status === "running";
  const metaPath = path.join(stateDir, "state", "run-meta.json");
  let meta: {
    approvalMode?: "readonly" | "manual" | "auto";
    planner?: "codex" | "claude";
    readOnly?: boolean;
    objective?: string;
    startedAt?: string;
  } = {};
  if (existsSync(metaPath)) {
    try {
      meta = JSON.parse(readFileSync(metaPath, "utf8")) as typeof meta;
    } catch {
      // Ignore corrupt metadata
    }
  }
  const approvalMode =
    meta.approvalMode === "auto" || meta.approvalMode === "readonly" || meta.approvalMode === "manual"
      ? meta.approvalMode
      : "manual";
  const planner = meta.planner === "claude" || meta.planner === "codex" ? meta.planner : "codex";
  const run: ActiveRun = {
    runId: cp.runId,
    targetFolder,
    stateDir,
    checkpointPath,
    decisionsPath,
    transcriptsPath,
    logPath,
    readOnly: typeof meta.readOnly === "boolean" ? meta.readOnly : approvalMode === "readonly",
    approvalMode,
    planner,
    objective: meta.objective?.trim() || cp.cycles?.[0]?.plan.reasoningSummary || cp.runId,
    startedAt: meta.startedAt || cp.startedAt || new Date().toISOString(),
    done: cp.status === "completed" || cp.status === "stopped" || wasInterrupted,
    error: wasInterrupted ? "Run interrupted (backend restarted). Resume from checkpoint to continue." : null,
    finalStatus: wasInterrupted ? "interrupted" : cp.status,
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

  const startedAt = new Date().toISOString();
  try {
    writeFileSync(
      path.join(swarmStateDir, "run-meta.json"),
      JSON.stringify(
        {
          runId,
          approvalMode: params.approvalMode,
          planner: params.planner,
          readOnly,
          objective: params.objectiveText,
          startedAt,
        },
        null,
        2,
      ),
      "utf8",
    );
  } catch {
    // Non-fatal metadata write
  }

  const contextBlock = params.historyContext ? `\n\n${params.historyContext}` : "";
  const description = readOnly
    ? `${params.objectiveText} STRICTLY READ-ONLY: do not modify files.${contextBlock}`
    : params.approvalMode === "auto"
      ? `${params.objectiveText} (Autonomous Night-Shift mode: iterate safely inside isolated git worktrees; if you are a build worker already inside a worktree, apply the edits directly yourself.)${contextBlock}`
      : `${params.objectiveText} (If you are a build worker already inside an isolated worktree, apply the edits directly yourself.)${contextBlock}`;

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
    let promptText = promptArgIdx >= 0 ? args[promptArgIdx + 1] ?? "" : args.join(" ");
    if (promptText.startsWith("@") && existsSync(promptText.slice(1))) {
      try {
        promptText = readFileSync(promptText.slice(1), "utf8");
      } catch {
        // Keep literal fallback if unreadable
      }
    }
    if (latest) {
      // Match by worktree path containing agent id (check exact cycle worktree name too)
      for (const a of latest.plan.agents) {
        if (cwd.toLowerCase().includes(a.id.toLowerCase())) return `${cyclePrefix}${a.id}`;
      }
      // Only consider non-completed agents so downstream prompts citing upstream roles never steal a finished card
      const activeAgents = latest.plan.agents.filter((a) => {
        const st = latest.agentStatuses[a.id];
        return st === "running" || !st || st === "pending";
      });
      const promptHeader = promptText.slice(0, 800);
      for (const a of activeAgents) {
        if (a.role && promptHeader.includes(a.role)) return `${cyclePrefix}${a.id}`;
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
    const effectiveArgs =
      command === "tirion" && !args.some((a) => a.startsWith("--allow-network"))
        ? ["--allow-network", ...args]
        : args;
    const agentId = options.agentId || findTargetAgentKey(effectiveArgs, options.cwd);
    let seq = 0;

    return new Promise((resolve) => {
      const child = spawn(bin, effectiveArgs, {
        cwd: options.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONDONTWRITEBYTECODE: "1",
          TIRION_TRUST_WORKSPACE_MCP: "1",
        },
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
          if (lower.includes("arxiv_search")) {
            const q = typeof argsObj.query === "string" ? argsObj.query : "";
            return { kind: "WEB", label: q ? `arXiv · ${q.slice(0, 56)}` : "arXiv search" };
          }
          if (lower.includes("web_search")) {
            const q = typeof argsObj.query === "string" ? argsObj.query : "";
            return { kind: "WEB", label: q ? `Web search · ${q.slice(0, 52)}` : "Web search" };
          }
          if (lower.includes("read_url")) {
            const u = typeof argsObj.url === "string" ? argsObj.url : "";
            return { kind: "WEB", label: u ? `Read URL · ${u.slice(0, 52)}` : "Read URL" };
          }
          if (lower.includes("fetch_pdf_text")) {
            const u = typeof argsObj.url === "string" ? argsObj.url : "";
            return { kind: "DOWNLOAD", label: u ? `PDF · ${u.slice(0, 56)}` : "Fetch PDF" };
          }
          if (lower.includes("download_file")) {
            const dest = typeof argsObj.destPath === "string" ? argsObj.destPath : "";
            return { kind: "DOWNLOAD", label: dest ? `Download · ${path.basename(dest)}` : "Download file" };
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
      allowSharedWorkspace: true,
      runId,
      echoLogs: false,
    });

  const DECISION_FILLER = new Set([
    "the",
    "a",
    "an",
    "of",
    "for",
    "to",
    "and",
    "or",
    "in",
    "on",
    "path",
    "handling",
    "option",
    "decision",
    "scientific",
    "cpu",
    "cuda",
  ]);
  const decisionSemanticKey = (title: string): string => {
    const tokens = title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 0 && !DECISION_FILLER.has(t));
    return [...new Set(tokens)].sort((a, b) => a.localeCompare(b)).join(" ");
  };

  let autoApproveCount = 0;
  let lastDecisionKey = "";
  let repeatedDecisionStreak = 0;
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
              const normalizedKey = decisionSemanticKey(d.title);
              if (normalizedKey && normalizedKey === lastDecisionKey) {
                repeatedDecisionStreak += 1;
              } else {
                lastDecisionKey = normalizedKey;
                repeatedDecisionStreak = 1;
              }
              const selected = d.recommendation || d.options[0] || "recommended option";
              store.resolve(
                d.id,
                "approved",
                `Auto-approved by Night-Shift Auto mode. Selected option: ${selected}. Proceed immediately with execution — do NOT ask for this authorization again.`,
              );
              console.log(`[hypo-ui-api] ${runId} | auto-approved decision ${d.id}: ${d.title}`);
            }
            autoApproveCount += pending.length;
            // Break only on repeated identical decision loops (or extreme spam), never on normal 6-hour milestones
            if (repeatedDecisionStreak >= 3 || autoApproveCount >= 100) {
              console.log(
                `[hypo-ui-api] ${runId} | stopping auto-approve loop (streak=${repeatedDecisionStreak}, total=${autoApproveCount})`,
              );
              run.finalStatus = "completed";
              run.done = true;
              return;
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

function unwrapFencedJsonReply(raw: string): string {
  let cleanReply = raw.trim();
  if (cleanReply.startsWith("```") && cleanReply.endsWith("```")) {
    const firstNl = cleanReply.indexOf("\n");
    const inner = firstNl !== -1 ? cleanReply.slice(firstNl + 1, -3).trim() : "";
    if (inner) {
      try {
        const obj = JSON.parse(inner) as Record<string, unknown>;
        if (typeof obj.response === "string") cleanReply = obj.response;
        else if (typeof obj.reply === "string") cleanReply = obj.reply;
        else if (typeof obj.answer === "string") cleanReply = obj.answer;
      } catch {
        // Keep original text
      }
    }
  }
  return cleanReply;
}

function handleRunEventsSse(res: ServerResponse, run: ActiveRun) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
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
      "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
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

    if (req.method === "POST" && url.pathname === "/api/tools/arxiv") {
      const body = await readJsonBody(req);
      const query = typeof body.query === "string" ? body.query : "";
      const maxResults = typeof body.maxResults === "number" ? body.maxResults : 5;
      const papers = await arxivSearch(query, maxResults);
      sendJson(res, 200, { ok: true, count: papers.length, papers });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/tools/search") {
      const body = await readJsonBody(req);
      const query = typeof body.query === "string" ? body.query : "";
      const maxResults = typeof body.maxResults === "number" ? body.maxResults : 6;
      const results = await webSearch(query, maxResults);
      sendJson(res, 200, { ok: true, count: results.length, results });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/tools/read-url") {
      const body = await readJsonBody(req);
      const targetUrl = typeof body.url === "string" ? body.url : "";
      const maxChars = typeof body.maxChars === "number" ? body.maxChars : 8000;
      const page = await readUrl(targetUrl, maxChars);
      sendJson(res, 200, { ok: true, ...page });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/tools/download") {
      const body = await readJsonBody(req);
      const targetUrl = typeof body.url === "string" ? body.url : "";
      const destPath = typeof body.destPath === "string" ? body.destPath : "";
      const file = await downloadFile(targetUrl, destPath);
      sendJson(res, 200, { ok: true, ...file });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/tools/pdf") {
      const body = await readJsonBody(req);
      const targetUrl = typeof body.url === "string" ? body.url : "";
      const saveTo = typeof body.saveTo === "string" ? body.saveTo : undefined;
      const pdf = await fetchPdfText(targetUrl, saveTo);
      sendJson(res, 200, { ok: true, ...pdf });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/uploads") {
      const body = await readJsonBody(req);
      const rawName = typeof body.fileName === "string" ? body.fileName : "upload.txt";
      const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, "_") || "upload.txt";
      const contentBase64 = typeof body.contentBase64 === "string" ? body.contentBase64 : "";
      const rawFolder = typeof body.targetFolder === "string" ? body.targetFolder : "";
      if (!contentBase64) {
        sendJson(res, 400, { ok: false, error: "contentBase64 is required." });
        return;
      }
      const check = validateFolder(rawFolder);
      const baseDir =
        check.ok && "exists" in check && check.exists && check.isDirectory
          ? path.join(check.path, ".hypo", "uploads")
          : path.join(tmpdir(), "hypo-uploads");
      mkdirSync(baseDir, { recursive: true });
      const savedPath = path.join(baseDir, `${Date.now().toString(36)}-${safeName}`);
      const buf = Buffer.from(contentBase64, "base64");
      writeFileSync(savedPath, buf);

      let fullText = "";
      let extractedText = "";
      let extractor = "utf8";
      if (safeName.toLowerCase().endsWith(".pdf")) {
        const pdfRes = await extractLocalPdfText(savedPath);
        fullText = pdfRes.text;
        extractedText = fullText.slice(0, 20000);
        extractor = pdfRes.extractor;
      } else {
        fullText = buf.toString("utf8");
        extractedText = fullText.slice(0, 20000);
      }

      // Automatically chunk & index the FULL file into local SQLite RAG (zero API keys)
      let ragChunks = 0;
      if (fullText.trim()) {
        try {
          const rag = new LocalRagIndex(getRagKnowledgeDir(rawFolder));
          try {
            const indexed = rag.indexDocument({
              docId: `upload:${savedPath}`,
              source: safeName,
              kind: safeName.toLowerCase().endsWith(".pdf") ? "pdf" : "code",
              text: fullText,
            });
            ragChunks = indexed.chunks;
          } finally {
            rag.close();
          }
        } catch {
          // Non-fatal: upload still succeeded
        }
      }

      sendJson(res, 200, {
        ok: true,
        name: safeName,
        savedPath,
        bytes: buf.byteLength,
        extractedText,
        extractor,
        ragChunks,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/rag/stats") {
      const rawFolder = url.searchParams.get("targetFolder") || "";
      const rag = new LocalRagIndex(getRagKnowledgeDir(rawFolder));
      try {
        sendJson(res, 200, { ok: true, stats: rag.stats(), documents: rag.listDocuments() });
      } finally {
        rag.close();
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/rag/search") {
      const body = await readJsonBody(req);
      const rawFolder = typeof body.targetFolder === "string" ? body.targetFolder : "";
      const query = typeof body.query === "string" ? body.query.trim() : "";
      const topK = typeof body.topK === "number" ? body.topK : 5;
      if (!query) {
        sendJson(res, 400, { ok: false, error: "query is required." });
        return;
      }
      const rag = new LocalRagIndex(getRagKnowledgeDir(rawFolder));
      try {
        const hits = rag.search(query, { topK });
        const context = LocalRagIndex.formatContext(hits, { maxChars: 4000 });
        sendJson(res, 200, { ok: true, count: hits.length, hits, context, stats: rag.stats() });
      } finally {
        rag.close();
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      const body = await readJsonBody(req);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      const rawFolder = typeof body.targetFolder === "string" ? body.targetFolder : "";
      const planner: "codex" | "claude" = body.planner === "claude" ? "claude" : "codex";
      const historyContext = formatChatHistory(body.history);
      const attachmentsContext = formatAttachmentsContext(body.attachments, message, rawFolder);
      const resumableRunId = typeof body.resumableRunId === "string" ? body.resumableRunId.trim() : "";
      const resumableRunSummary =
        typeof body.resumableRunSummary === "string" ? body.resumableRunSummary.trim() : "";
      const activeRunId = typeof body.activeRunId === "string" ? body.activeRunId.trim() : "";
      const activeRunSummary =
        typeof body.activeRunSummary === "string" ? body.activeRunSummary.trim() : "";
      if (!message) {
        sendJson(res, 400, { ok: false, error: "Message is required." });
        return;
      }
      const check = validateFolder(rawFolder);
      const cwd =
        check.ok && "exists" in check && check.exists && check.isDirectory ? check.path : ROOT_DIR;
      const activeRule = activeRunId
        ? `- An agent swarm run (${activeRunId}${activeRunSummary ? `: "${activeRunSummary.slice(0, 160)}"` : ""}) is CURRENTLY RUNNING right now. If the user wants to stop, pause, halt, abort, or cancel that running agent swarm, reply with ONLY the exact token: [[STOP_SWARM]]`
        : "";
      const resumeRule = resumableRunId
        ? `- A previous agent swarm run (${resumableRunId}${resumableRunSummary ? `: "${resumableRunSummary.slice(0, 160)}"` : ""}) is currently stopped/interrupted with a saved checkpoint. If the user wants to resume, continue, or pick up that stopped/interrupted agent run, reply with ONLY the exact token: [[RESUME_SWARM]]`
        : "";
      const prompt = [
        "You are Omega inside Project-Hypo. Decide the right action for this message:",
        activeRule,
        resumeRule,
        "- If the user wants you to start a new task inspecting/editing/testing/training/benchmarking/debugging files in the repository, running experiments, or performing multi-step code/ML research that requires tools or workers, reply with ONLY the exact token: [[LAUNCH_SWARM]]",
        "- If the user only says 'continue' or 'resume' and there is NO stopped/interrupted run listed above, do NOT emit [[LAUNCH_SWARM]] — reply directly noting that the previous run already completed and ask what they would like to do next.",
        "- If answering accurately requires live/recent web information, current news, dates, prices, docs, or anything outside static knowledge, reply with ONLY: [[WEB_SEARCH: concise search query]]",
        "- Otherwise (greetings, general knowledge, essays, explanations, math, summarizing attached files, continuing a normal text reply, or follow-up questions answerable from the prior context below), reply directly in clear plain text or Markdown. Do NOT wrap your answer in JSON or emit any [[...]] token.",
        "- When writing mathematical formulas or equations, always use LaTeX delimiters (`$...$` for inline math, `$$...$$` for display equations) rather than plain Unicode symbols.",
        "- When the user asks for a chart, graph, or plot, include a fenced ```chart JSON block like: {\"type\":\"bar\",\"title\":\"OOD F1 by Lambda\",\"unit\":\"\",\"data\":[{\"label\":\"λ=0.0\",\"value\":0.0581},{\"label\":\"λ=0.1\",\"value\":0.3697}]} (supported types: \"bar\", \"line\", \"area\", \"pie\", \"donut\", \"scatter\", \"radar\"). Use ONLY measured values from context.",
        historyContext,
        attachmentsContext,
        `User message: ${message}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const wantsStream =
        body.stream === true || String(req.headers.accept || "").includes("text/event-stream");

      if (wantsStream) {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
        });
        const emit = (event: string, data: unknown) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        let buffered = "";
        let flushing = false;
        let suppressed = false;

        const onDelta = (delta: string) => {
          if (suppressed) return;
          if (flushing) {
            emit("delta", { text: delta });
            return;
          }
          buffered += delta;
          const trimmedStart = buffered.trimStart();
          if (trimmedStart.length === 0) return;
          // Hold back initial tokens only if they could be a [[LAUNCH_SWARM]] / [[RESUME_SWARM]] / [[STOP_SWARM]] / [[WEB_SEARCH: ...]] control token
          if (trimmedStart.startsWith("[")) {
            const closeIdx = trimmedStart.indexOf("]]");
            if (/^\[\[(LAUNCH_SWARM|RESUME_SWARM|STOP_SWARM|WEB_SEARCH\s*:)/i.test(trimmedStart)) {
              suppressed = true;
              return;
            }
            if (closeIdx === -1 && trimmedStart.length < 48) {
              return;
            }
            flushing = true;
            emit("delta", { text: buffered });
            buffered = "";
            return;
          }
          flushing = true;
          emit("delta", { text: buffered });
          buffered = "";
        };

        const streamTransport =
          planner === "claude"
            ? createStreamingClaudeTransport()
            : createStreamingOmegaTransport({ mode: "chat", onDelta });
        const streamBrain = new ResearchBrain({
          backend: planner === "claude" ? "claude-code" : "codex-oauth",
          model: planner === "claude" ? "claude-sonnet-5" : "codex-oauth",
          transport: streamTransport,
        });

        try {
          const reply = await streamBrain.ask(prompt, cwd, { maxTurns: 1 });
          if (reply.exitCode !== 0) {
            emit("error", { ok: false, error: reply.stderr || reply.text || `Exit ${reply.exitCode}` });
            res.end();
            return;
          }
          const cleanReply = unwrapFencedJsonReply(reply.text);
          if (activeRunId && /^\[\[STOP_SWARM\]\]\s*$/i.test(cleanReply.trim())) {
            const running = activeRuns.get(activeRunId);
            if (running) {
              running.stopRequested = true;
              running.orchestrator?.requestStop("Stopped by user via chat");
              console.log(`[hypo-ui-api] ${activeRunId} | graceful stop requested via chat`);
            }
            emit("done", {
              ok: true,
              action: "stop_swarm",
              runId: activeRunId,
              reply: `Stopping agent swarm \`${activeRunId}\` cleanly after the active step finishes.`,
            });
            res.end();
            return;
          }
          if (resumableRunId && /^\[\[RESUME_SWARM\]\]\s*$/i.test(cleanReply.trim())) {
            emit("done", { ok: true, action: "resume_swarm", runId: resumableRunId });
            res.end();
            return;
          }
          if (cleanReply.trim() === "[[LAUNCH_SWARM]]" || /^\[\[LAUNCH_SWARM\]\]\s*$/i.test(cleanReply.trim())) {
            emit("done", { ok: true, action: "launch_swarm" });
            res.end();
            return;
          }
          const trimmedForSearch = cleanReply.trim();
          let searchQuery = "";
          if (
            trimmedForSearch.toUpperCase().startsWith("[[WEB_SEARCH") &&
            trimmedForSearch.endsWith("]]")
          ) {
            const colonIdx = trimmedForSearch.indexOf(":");
            if (colonIdx !== -1 && colonIdx < 16) {
              searchQuery = trimmedForSearch.slice(colonIdx + 1, -2).trim();
            }
          }
          if (searchQuery) {
            emit("status", {
              title: `Searching web…`,
              line: `Searching for "${searchQuery}"`,
            });
            const hits = await webSearch(searchQuery, 8).catch(() => []);
            const formattedHits =
              hits.length > 0
                ? hits
                    .map((h, idx) => `${idx + 1}. [${h.title}](${h.url}) — ${h.snippet}`)
                    .join("\n")
                : "No live results returned.";

            // Reset stream buffers for the grounded final answer
            buffered = "";
            flushing = false;
            suppressed = false;
            const groundedPrompt = [
              "You are Omega inside Project-Hypo. Answer the user's message using the live web search results below.",
              "Cite sources cleanly as Markdown links. Be concise and honest if results don't fully answer the question.",
              "When writing mathematical formulas, always use LaTeX (`$...$` / `$$...$$`).",
              `Search query: ${searchQuery}`,
              `Live search results:\n${formattedHits}`,
              `User message: ${message}`,
            ].join("\n\n");
            const finalRes = await streamBrain.ask(groundedPrompt, cwd, { maxTurns: 1 });
            if (finalRes.exitCode !== 0) {
              emit("error", { ok: false, error: finalRes.stderr || finalRes.text || `Exit ${finalRes.exitCode}` });
              res.end();
              return;
            }
            const groundedReply = finalRes.text.trim();
            if (!flushing && !suppressed && buffered) {
              emit("delta", { text: buffered });
            }
            emit("done", { ok: true, action: "reply", reply: groundedReply });
            res.end();
            return;
          }
          if (!flushing && !suppressed && buffered) {
            emit("delta", { text: buffered });
          }
          emit("done", { ok: true, action: "reply", reply: cleanReply });
          res.end();
        } catch (err) {
          emit("error", { ok: false, error: err instanceof Error ? err.message : String(err) });
          res.end();
        }
        return;
      }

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
      const cleanReply = unwrapFencedJsonReply(reply.text);
      if (resumableRunId && /^\[\[RESUME_SWARM\]\]\s*$/i.test(cleanReply.trim())) {
        sendJson(res, 200, { ok: true, action: "resume_swarm", runId: resumableRunId });
        return;
      }
      if (cleanReply.trim() === "[[LAUNCH_SWARM]]" || /^\[\[LAUNCH_SWARM\]\]\s*$/i.test(cleanReply.trim())) {
        sendJson(res, 200, { ok: true, action: "launch_swarm" });
        return;
      }
      sendJson(res, 200, { ok: true, action: "reply", reply: cleanReply });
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

    const deleteMatch = url.pathname.match(/^\/api\/runs\/([^/]+)$/);
    if (req.method === "DELETE" && deleteMatch) {
      const runId = decodeURIComponent(deleteMatch[1]);
      if (!/^hypo-[a-z0-9-]+$/i.test(runId)) {
        sendJson(res, 400, { ok: false, error: "Invalid runId." });
        return;
      }
      const rawFolder = url.searchParams.get("targetFolder") || "";
      const check = validateFolder(rawFolder);
      if (!check.ok || !("path" in check) || !check.path) {
        sendJson(res, 400, { ok: false, error: "Valid targetFolder is required." });
        return;
      }
      const existing = activeRuns.get(runId);
      if (existing) {
        existing.stopRequested = true;
        existing.orchestrator?.requestStop("Run deleted by user");
        activeRuns.delete(runId);
      }
      const runDir = path.join(check.path, ".hypo", "ui-runs", runId);
      if (existsSync(runDir)) {
        const { rmSync } = await import("node:fs");
        rmSync(runDir, { recursive: true, force: true });
      }
      sendJson(res, 200, { ok: true, runId, deleted: true });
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
      const historyContext = [
        formatChatHistory(body.history),
        formatAttachmentsContext(body.attachments, objectiveText, rawFolder),
      ]
        .filter(Boolean)
        .join("\n\n");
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

    const reportMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/report$/);
    if (req.method === "GET" && reportMatch) {
      const runId = decodeURIComponent(reportMatch[1]);
      const run = activeRuns.get(runId);
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Run not found." });
        return;
      }
      const reportsDir = path.join(run.stateDir, "reports");
      const reportPaths = generateMorningReports(run.stateDir, reportsDir, {
        title: `Project-Hypo Report — ${run.objective.slice(0, 64)}`,
      });
      const mdPath = path.join(reportsDir, "morning-report.md");
      const htmlPath = path.join(reportsDir, "morning-report.html");
      const markdown = existsSync(mdPath) ? readFileSync(mdPath, "utf8") : "";

      // Collect preserved worktree branches from checkpoint artifacts
      const cp = new SwarmCheckpointStore(run.checkpointPath).load();
      const worktrees: Array<{ branch: string; worktreePath: string; agentId: string }> = [];
      const seenBranches = new Set<string>();
      for (const cycle of cp?.cycles ?? []) {
        for (const [agentId, resItem] of Object.entries(cycle.agentResults)) {
          const wt = resItem.artifacts.find((a) => a.startsWith("worktree:"))?.slice("worktree:".length);
          const br = resItem.artifacts.find((a) => a.startsWith("branch:"))?.slice("branch:".length);
          if (wt && br && !seenBranches.has(br)) {
            seenBranches.add(br);
            worktrees.push({ branch: br, worktreePath: wt, agentId });
          }
        }
      }

      sendJson(res, 200, {
        ok: true,
        runId,
        mdPath: reportPaths.markdownPath ?? mdPath,
        htmlPath: reportPaths.htmlPath ?? htmlPath,
        markdown,
        worktrees,
      });
      return;
    }

    const mergeMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/worktree\/merge$/);
    if (req.method === "POST" && mergeMatch) {
      const run = activeRuns.get(decodeURIComponent(mergeMatch[1]));
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Run not found." });
        return;
      }
      const body = await readJsonBody(req);
      const branch = typeof body.branch === "string" ? body.branch.trim() : "";
      if (!branch) {
        sendJson(res, 400, { ok: false, error: "branch is required." });
        return;
      }
      const { stdout, stderr } = await execFileAsync(
        "git",
        ["merge", "--no-ff", branch, "-m", `Merge ${branch} from Project-Hypo run ${run.runId}`],
        { cwd: run.targetFolder, windowsHide: true },
      );
      sendJson(res, 200, { ok: true, branch, stdout: stdout.trim(), stderr: stderr.trim() });
      return;
    }

    const discardMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/worktree\/discard$/);
    if (req.method === "POST" && discardMatch) {
      const run = activeRuns.get(decodeURIComponent(discardMatch[1]));
      if (!run) {
        sendJson(res, 404, { ok: false, error: "Run not found." });
        return;
      }
      const body = await readJsonBody(req);
      const branch = typeof body.branch === "string" ? body.branch.trim() : "";
      const worktreePath = typeof body.worktreePath === "string" ? body.worktreePath.trim() : "";
      if (worktreePath && existsSync(worktreePath)) {
        await execFileAsync("git", ["worktree", "remove", "--force", worktreePath], {
          cwd: run.targetFolder,
          windowsHide: true,
        }).catch(() => {});
      }
      if (branch) {
        await execFileAsync("git", ["branch", "-D", branch], {
          cwd: run.targetFolder,
          windowsHide: true,
        }).catch(() => {});
      }
      sendJson(res, 200, { ok: true, branch, discarded: true });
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
      const runId = decodeURIComponent(statusMatch[1]);
      let run = activeRuns.get(runId) ?? null;
      if (!run) {
        const rawFolder = url.searchParams.get("targetFolder") || "";
        const check = validateFolder(rawFolder);
        if (check.ok && "path" in check && check.path) {
          run = hydrateSavedRun(check.path, runId);
        }
      }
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
