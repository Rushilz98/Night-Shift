import { execFile } from "node:child_process";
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
  permissionMode?: TirionPermissionMode;
  timeoutSeconds?: number;
  allowNetwork?: string | boolean;
  outputSchema?: Record<string, unknown>;
  ephemeral?: boolean;
  extraInstructions?: string;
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
  options: { cwd: string; timeoutMs: number },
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
  stderr: string;
}

const DEFAULT_BASE_MODEL = "gpt-6-luna";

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
  runtimeFiles: { schemaPath?: string; resultPath: string; lastMessagePath: string },
): string[] {
  const args: string[] = ["--cd", request.cwd];

  // Omit --build-provider-profile unless explicitly set so Tirion inherits the user's configured route.
  if (request.providerProfile && request.providerProfile.trim().length > 0) {
    args.push("--build-provider-profile", request.providerProfile.trim());
  }

  args.push(
    "--build-base-model",
    request.baseModel ?? DEFAULT_BASE_MODEL,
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

  args.push("--prompt", request.prompt);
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

const defaultCommandExecutor: CommandExecutor = async (command, args, options) => {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: options.cwd,
      timeout: options.timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
      encoding: "utf8",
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

/**
 * Headless wrapper for delegating bounded coding, planning, diagnosis, and review tasks to Tirion.
 */
export class TirionWorker {
  private readonly command: string;
  private readonly executor: CommandExecutor;

  constructor(options: { command?: string; executor?: CommandExecutor } = {}) {
    this.command = options.command ?? "tirion";
    this.executor = options.executor ?? defaultCommandExecutor;
  }

  async run<T = unknown>(
    request: TirionExecutionRequest,
    validator?: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<TirionExecutionResult<T>> {
    const scratchDir = join(tmpdir(), `hypo-tirion-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    mkdirSync(scratchDir, { recursive: true });

    const schemaPath = request.outputSchema ? join(scratchDir, "output.schema.json") : undefined;
    const resultPath = request.resultFile ?? join(scratchDir, "result.json");
    const lastMessagePath = request.outputLastMessageFile ?? join(scratchDir, "last-message.txt");

    if (schemaPath && request.outputSchema) {
      writeFileSync(schemaPath, JSON.stringify(request.outputSchema, null, 2), "utf8");
    }

    const args = buildTirionArgs(request, { schemaPath, resultPath, lastMessagePath });
    const start = Date.now();
    const timeoutMs = ((request.timeoutSeconds ?? 300) + 15) * 1000;

    try {
      const output = await this.executor(this.command, args, {
        cwd: request.cwd,
        timeoutMs,
      });
      const durationMs = Date.now() - start;
      const classification = classifyTirionExitCode(output.exitCode);
      const events = parseTirionJsonl(output.stdout);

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
        exitCode: output.exitCode,
        ...classification,
        durationMs,
        events,
        lastMessage,
        resultJson,
        structuredOutput,
        usage: extractTirionUsage(resultJson, events),
        stderr: output.stderr.trim(),
      };
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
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
