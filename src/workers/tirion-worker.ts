import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { z } from "zod";

const execFileAsync = promisify(execFile);

export type TirionMode = "ask" | "plan" | "build" | "orchestrate" | "freehand";
export type TirionPermissionMode = "fail-on-ask" | "allow-and-record" | "auto-approve-ask";

export interface TirionExecutionRequest {
  prompt: string;
  cwd: string;
  mode: TirionMode;
  providerProfile?: string;
  baseModel?: string;
  reasoningEffort?: "off" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  permissionMode?: TirionPermissionMode;
  timeoutSeconds?: number;
  allowNetwork?: string | boolean;
  outputSchema?: Record<string, unknown>;
  ephemeral?: boolean;
  extraInstructions?: string;
  /** Optional caller-supplied identifier (e.g. `<cycle>:<agentId>`) for routing live streams cleanly. */
  agentId?: string;
  resultFile?: string;
  outputLastMessageFile?: string;
}

export interface CommandRunOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandExecutor = (
  command: string,
  args: string[],
  options: { cwd: string; timeoutMs: number; agentId?: string },
) => Promise<CommandRunOutput>;

export interface TirionExecutionResult<T = unknown> {
  exitCode: number;
  status: "succeeded" | "failed" | "retryable_connection_error" | "timed_out" | "interrupted";
  retryable: boolean;
  timedOut: boolean;
  durationMs: number;
  events: Array<Record<string, unknown>>;
  lastMessage: string;
  resultJson?: Record<string, unknown>;
  structuredOutput?: T;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    tokensSaved: number;
  };
  omegaSubagentSessionId?: string;
  stderr: string;
}

const DEFAULT_BASE_MODEL = "gpt-6-luna";
const DEFAULT_REASONING_EFFORT = "medium";
const MAX_INLINE_TIRION_PROMPT_CHARS = 8000;

/**
 * Classifies Tirion's documented CLI exit codes (see `tirion --help`).
 */
export function classifyTirionExitCode(exitCode: number): {
  status: TirionExecutionResult["status"];
  retryable: boolean;
  timedOut: boolean;
} {
  if (exitCode === 0) {
    return { status: "succeeded", retryable: false, timedOut: false };
  }
  if (exitCode === 75) {
    return { status: "retryable_connection_error", retryable: true, timedOut: false };
  }
  if (exitCode === 143) {
    return { status: "timed_out", retryable: false, timedOut: true };
  }
  if (exitCode === 130) {
    return { status: "interrupted", retryable: false, timedOut: false };
  }
  return { status: "failed", retryable: false, timedOut: false };
}

/**
 * Builds deterministic, shell-free CLI arguments for headless `tirion --prompt` execution.
 */
export function buildTirionArgs(
  request: TirionExecutionRequest,
  runtimeFiles: {
    schemaPath?: string;
    resultPath: string;
    lastMessagePath: string;
    promptPath?: string;
  },
): string[] {
  const args: string[] = ["--cd", request.cwd];

  // Omit --build-provider-profile unless explicitly set so Tirion inherits the user's configured route.
  if (request.providerProfile && request.providerProfile.trim().length > 0) {
    args.push("--build-provider-profile", request.providerProfile.trim());
  }

  args.push(
    "--build-base-model",
    request.baseModel ?? DEFAULT_BASE_MODEL,
    "--reasoning-effort",
    request.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
    "--mode",
    request.mode,
    "--format",
    "jsonl",
    "--prompt-permission-mode",
    request.permissionMode ?? "allow-and-record",
    "--timeout",
    String(request.timeoutSeconds ?? 300),
    "--result-file",
    runtimeFiles.resultPath,
    "--output-last-message",
    runtimeFiles.lastMessagePath,
  );

  if (request.ephemeral ?? false) {
    args.push("--ephemeral");
  }

  if (request.allowNetwork === true) {
    args.push("--allow-network");
  } else if (typeof request.allowNetwork === "string" && request.allowNetwork.trim().length > 0) {
    args.push(`--allow-network=${request.allowNetwork.trim()}`);
  }

  if (runtimeFiles.schemaPath) {
    args.push("--output-schema", `@${runtimeFiles.schemaPath}`);
  }

  if (request.extraInstructions && request.extraInstructions.trim().length > 0) {
    args.push("--extra-instructions", request.extraInstructions.trim());
  }

  args.push("--prompt", runtimeFiles.promptPath ? `@${runtimeFiles.promptPath}` : request.prompt);
  return args;
}

/**
 * Parses Tirion's `--format jsonl` wire stream into structured event objects.
 */
export function parseTirionJsonl(stdout: string): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        events.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore non-JSON diagnostic fragments emitted on stdout.
    }
  }
  return events;
}

function asNonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : 0;
}

/**
 * Best-effort recursive extraction of token usage / savings from Tirion result JSON
 * or JSONL wire events (handles nested `usage`, `token_usage`, `totals`, `savings`, `metrics` shapes).
 */
export function extractTirionUsage(
  resultJson: Record<string, unknown> | undefined,
  events: Array<Record<string, unknown>>,
): TirionExecutionResult["usage"] {
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let tokensSaved = 0;
  const visited = new Set<object>();

  const walk = (node: unknown, depth: number): void => {
    if (!node || typeof node !== "object" || depth > 5 || visited.has(node)) {
      return;
    }
    visited.add(node);
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }
    const obj = node as Record<string, unknown>;
    inputTokens = Math.max(
      inputTokens,
      asNonNegativeInt(obj.input_tokens ?? obj.inputTokens ?? obj.prompt_tokens),
    );
    outputTokens = Math.max(
      outputTokens,
      asNonNegativeInt(obj.output_tokens ?? obj.outputTokens ?? obj.completion_tokens),
    );
    cachedTokens = Math.max(
      cachedTokens,
      asNonNegativeInt(
        obj.cached_tokens ??
          obj.cachedTokens ??
          obj.cached_input_tokens ??
          obj.cache_read_tokens ??
          obj.cache_read_input_tokens,
      ),
    );
    tokensSaved = Math.max(
      tokensSaved,
      asNonNegativeInt(obj.tokens_saved ?? obj.tokensSaved ?? obj.saved_tokens),
    );
    for (const value of Object.values(obj)) {
      if (value && typeof value === "object") {
        walk(value, depth + 1);
      }
    }
  };

  walk(resultJson, 0);
  for (const event of events) {
    walk(event, 0);
  }

  return { inputTokens, outputTokens, cachedTokens, tokensSaved };
}

function resolveOmegaInvocation(): { bin: string; prefixArgs: string[] } {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA ?? "";
    const launchPath = join(
      appData,
      "npm",
      "node_modules",
      "@future-agi",
      "omega",
      "omega-launch.cjs",
    );
    if (existsSync(launchPath)) {
      return { bin: process.execPath, prefixArgs: [launchPath] };
    }
  }
  return { bin: "omega", prefixArgs: [] };
}

/**
 * Builds shell-free `omega subagent run` arguments (Recipe 52) wrapping a worker command
 * so Omega records a replayable supervised session receipt with `PYTHONDONTWRITEBYTECODE=1`.
 */
export function buildOmegaSubagentArgs(options: {
  workerCommand: string;
  workerArgs: string[];
  cwd: string;
  timeoutMs: number;
  storePath: string;
  passEnv?: string[];
  inheritEnv?: boolean;
}): string[] {
  const args: string[] = [
    "subagent",
    "run",
    "--command",
    options.workerCommand,
    "--cwd",
    options.cwd,
    "--timeout-ms",
    String(options.timeoutMs),
    "--store",
    options.storePath,
    "--env",
    "PYTHONDONTWRITEBYTECODE=1",
    "--task",
    "Execute supervised worker invocation",
    "--json",
  ];

  if (options.inheritEnv ?? false) {
    args.push("--inherit-env");
  }
  for (const name of options.passEnv ?? []) {
    args.push("--pass-env", name);
  }
  for (const workerArg of options.workerArgs) {
    args.push(`--arg=${workerArg}`);
  }
  return args;
}

const defaultCommandExecutor: CommandExecutor = async (command, args, options) => {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: options.cwd,
      timeout: options.timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
      encoding: "utf8",
      // Prevent Python verification checks inside worktrees from creating binary `.pyc` diffs.
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    const err = error as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      killed?: boolean;
      message?: string;
    };
    const exitCode =
      err.killed === true ? 143 : typeof err.code === "number" ? err.code : 1;
    return {
      exitCode,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? err.message ?? "",
    };
  }
};

export interface TirionWorkerOptions {
  command?: string;
  executor?: CommandExecutor;
  /** Route invocations through Omega Recipe 52 `omega subagent run` for replayable session receipts. */
  useOmegaSubagent?: boolean;
  /** Session store path used when `useOmegaSubagent` is enabled. */
  subagentStorePath?: string;
  /** Optional host env var names explicitly forwarded when `useOmegaSubagent` is enabled. */
  passEnv?: string[];
  inheritEnv?: boolean;
}

/**
 * Headless wrapper for delegating bounded coding, planning, diagnosis, and review tasks to Tirion.
 */
export class TirionWorker {
  private readonly command: string;
  private readonly executor: CommandExecutor;
  private readonly useOmegaSubagent: boolean;
  private readonly subagentStorePath?: string;
  private readonly passEnv: string[];
  private readonly inheritEnv: boolean;

  constructor(options: TirionWorkerOptions = {}) {
    this.command = options.command ?? "tirion";
    this.executor = options.executor ?? defaultCommandExecutor;
    this.useOmegaSubagent = options.useOmegaSubagent ?? false;
    this.subagentStorePath = options.subagentStorePath;
    this.passEnv = options.passEnv ?? [];
    this.inheritEnv = options.inheritEnv ?? false;
  }

  async run<T = unknown>(
    request: TirionExecutionRequest,
    validator?: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<TirionExecutionResult<T>> {
    const scratchDir = join(tmpdir(), `hypo-tirion-${Date.now()}-${randomBytes(3).toString("hex")}`);
    mkdirSync(scratchDir, { recursive: true });

    const schemaPath = request.outputSchema ? join(scratchDir, "output.schema.json") : undefined;
    const resultPath = request.resultFile ?? join(scratchDir, "result.json");
    const lastMessagePath = request.outputLastMessageFile ?? join(scratchDir, "last-message.txt");
    const promptPath =
      request.prompt.length > MAX_INLINE_TIRION_PROMPT_CHARS
        ? join(scratchDir, "prompt.txt")
        : undefined;

    if (schemaPath && request.outputSchema) {
      writeFileSync(schemaPath, JSON.stringify(request.outputSchema, null, 2), "utf8");
    }
    if (promptPath) {
      writeFileSync(promptPath, request.prompt, "utf8");
    }

    const tirionArgs = buildTirionArgs(request, {
      schemaPath,
      resultPath,
      lastMessagePath,
      promptPath,
    });
    const start = Date.now();
    const timeoutMs = ((request.timeoutSeconds ?? 300) + 15) * 1000;

    let runCommand = this.command;
    let runArgs = tirionArgs;
    if (this.useOmegaSubagent) {
      const { bin, prefixArgs } = resolveOmegaInvocation();
      const storePath =
        this.subagentStorePath ?? join(request.cwd, ".omega", "subagent-sessions.json");
      runCommand = bin;
      runArgs = [
        ...prefixArgs,
        ...buildOmegaSubagentArgs({
          workerCommand: this.command,
          workerArgs: tirionArgs,
          cwd: request.cwd,
          timeoutMs,
          storePath,
          passEnv: this.passEnv,
          inheritEnv: this.inheritEnv,
        }),
      ];
    }

    try {
      const output = await this.executor(runCommand, runArgs, {
        cwd: request.cwd,
        timeoutMs: this.useOmegaSubagent ? timeoutMs + 10_000 : timeoutMs,
        agentId: request.agentId,
      });
      const durationMs = Date.now() - start;
      let omegaSubagentSessionId: string | undefined;
      let rawStdout = output.stdout;
      let rawStderr = output.stderr;
      let effectiveExitCode = output.exitCode;

      if (this.useOmegaSubagent) {
        const subagentReceipt = parseOmegaSubagentOutput(output.stdout);
        if (subagentReceipt) {
          omegaSubagentSessionId = subagentReceipt.sessionId;
          rawStdout = subagentReceipt.stdout;
          rawStderr = subagentReceipt.stderr || output.stderr;
          if (subagentReceipt.exitCode !== undefined) {
            effectiveExitCode = subagentReceipt.exitCode;
          }
        }
      }

      const classification = classifyTirionExitCode(effectiveExitCode);
      const events = parseTirionJsonl(rawStdout);

      let resultJson: Record<string, unknown> | undefined;
      if (existsSync(resultPath)) {
        resultJson = JSON.parse(readFileSync(resultPath, "utf8")) as Record<string, unknown>;
      }

      const lastMessage = existsSync(lastMessagePath)
        ? readFileSync(lastMessagePath, "utf8").trim()
        : "";

      let structuredOutput: T | undefined;
      if (validator && classification.status === "succeeded") {
        const candidateText = lastMessage || extractLastStructuredText(resultJson);
        if (candidateText) {
          structuredOutput = validator.parse(JSON.parse(candidateText));
        }
      }

      return {
        exitCode: effectiveExitCode,
        ...classification,
        durationMs,
        events,
        lastMessage,
        resultJson,
        structuredOutput,
        usage: extractTirionUsage(resultJson, events),
        omegaSubagentSessionId,
        stderr: rawStderr.trim(),
      };
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  }
}

function parseOmegaSubagentOutput(rawStdout: string): {
  sessionId?: string;
  stdout: string;
  stderr: string;
  exitCode?: number;
} | undefined {
  try {
    const parsed = JSON.parse(rawStdout) as {
      subagentSession?: { id?: string };
      result?: { stdout?: string; stderr?: string; exitCode?: number };
      stdout?: string;
      stderr?: string;
      exitCode?: number;
    };
    const sessionId = parsed.subagentSession?.id;
    const stdout = parsed.result?.stdout ?? parsed.stdout ?? "";
    const stderr = parsed.result?.stderr ?? parsed.stderr ?? "";
    const exitCode = parsed.result?.exitCode ?? parsed.exitCode;
    return { sessionId, stdout, stderr, exitCode };
  } catch {
    return undefined;
  }
}

function extractLastStructuredText(resultJson: Record<string, unknown> | undefined): string {
  if (!resultJson) {
    return "";
  }
  const value = resultJson.last_message ?? resultJson.lastMessage ?? resultJson.output;
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value === "object") {
    return JSON.stringify(value);
  }
  return "";
}
