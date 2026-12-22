import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";

export type BrainBackend = "claude-code" | "codex-oauth" | "anthropic-api";

export interface BrainRequest {
  prompt: string;
  cwd: string;
  model?: string;
  maxTurns?: number;
  timeoutMs?: number;
}

export interface BrainResponse {
  exitCode: number;
  text: string;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  backend: BrainBackend;
  rawStdout: string;
  stderr: string;
}

export type BrainTransport = (request: BrainRequest) => Promise<BrainResponse>;

const DEFAULT_MODEL = "claude-sonnet-5";

function resolveOmegaBin(): { bin: string; prefixArgs: string[] } {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA ?? "";
    const launchPath = join(appData, "npm", "node_modules", "@future-agi", "omega", "omega-launch.cjs");
    if (existsSync(launchPath)) {
      return { bin: process.execPath, prefixArgs: [launchPath] };
    }
  }
  return { bin: "omega", prefixArgs: [] };
}

/**
 * Extracts the first valid JSON object/array from a model response
 * (supports fenced ```json blocks, raw JSON, or prose wrapping a JSON object).
 */
export function extractJsonFromText(text: string): unknown {
  // Linear scan over fenced code blocks to avoid regex backtracking
  let cursor = 0;
  const fencedBlocks: Array<{ lang: string; body: string }> = [];
  while (cursor < text.length) {
    const start = text.indexOf("```", cursor);
    if (start === -1) break;
    const headerEnd = text.indexOf("\n", start + 3);
    if (headerEnd === -1) break;
    const end = text.indexOf("```", headerEnd + 1);
    if (end === -1) break;
    const lang = text.slice(start + 3, headerEnd).trim().toLowerCase();
    const body = text.slice(headerEnd + 1, end).trim();
    fencedBlocks.push({ lang, body });
    cursor = end + 3;
  }

  const jsonBlock = fencedBlocks.find((b) => b.lang === "json");
  if (jsonBlock?.body) {
    return JSON.parse(jsonBlock.body);
  }
  for (const block of fencedBlocks) {
    const candidate = block.body;
    if (!candidate || (!candidate.startsWith("{") && !candidate.startsWith("["))) {
      continue;
    }
    try {
      return JSON.parse(candidate);
    } catch {
      // Skip non-JSON code fences such as ```python blocks.
    }
  }
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error(`Could not extract valid JSON from model output: ${trimmed.slice(0, 200)}`);
  }
}

function runProcessNoStdin(
  bin: string,
  args: string[],
  options: { cwd: string; timeoutMs: number },
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        child.kill();
        resolve({ exitCode: 143, stdout, stderr: stderr || "Process timed out" });
      }
    }, options.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (err) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({ exitCode: 1, stdout, stderr: err.message });
      }
    });
    child.on("close", (code) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({ exitCode: code ?? 1, stdout, stderr });
      }
    });
  });
}

/**
 * Default Omega reasoning transport using the user's signed-in Claude Code subscription
 * (`omega code-worker chat --provider claude-code --permission-mode plan --json`).
 * Uses `stdio: ["ignore", "pipe", "pipe"]` so `claude.exe` never waits on an open stdin pipe.
 */
function createDefaultTransport(backend: BrainBackend): BrainTransport {
  return async (request: BrainRequest): Promise<BrainResponse> => {
    const { bin, prefixArgs } = resolveOmegaBin();
    const model = request.model ?? DEFAULT_MODEL;
    const scratchDir = join(
      tmpdir(),
      `hypo-brain-${Date.now()}-${randomBytes(3).toString("hex")}`,
    );
    mkdirSync(scratchDir, { recursive: true });
    const taskFilePath = join(scratchDir, "prompt.txt");
    writeFileSync(taskFilePath, request.prompt, "utf8");

    const args =
      backend === "claude-code"
        ? [
            ...prefixArgs,
            "code-worker",
            "chat",
            "--provider",
            "claude-code",
            "--task-file",
            taskFilePath,
            "--cwd",
            request.cwd,
            "--model",
            model,
            "--permission-mode",
            "plan",
            "--max-turns",
            String(request.maxTurns ?? 10),
            "--json",
          ]
        : [
            ...prefixArgs,
            "run",
            "--spec",
            join(request.cwd, "omega.agent.json"),
            "--input",
            request.prompt,
            "--json",
          ];

    try {
      const proc = await runProcessNoStdin(bin, args, {
        cwd: request.cwd,
        timeoutMs: request.timeoutMs ?? 300_000,
      });
      const parsed = tryParseJson(proc.stdout);
      return {
        exitCode: proc.exitCode,
        text: extractResponseText(parsed, proc.stdout),
        inputTokens: extractTokenCount(parsed, "input"),
        outputTokens: extractTokenCount(parsed, "output"),
        costUsd: extractCostUsd(parsed),
        backend,
        rawStdout: proc.stdout,
        stderr: proc.stderr,
      };
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  };
}

function tryParseJson(raw: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Handles both flat responses and Omega's nested `omega-claude-code-worker-run/v0` shape
 * (`parsed.result.result`).
 */
export function extractResponseText(parsed: Record<string, unknown> | undefined, fallback: string): string {
  if (!parsed) {
    return fallback.trim();
  }
  const nestedResult = parsed.result;
  if (nestedResult && typeof nestedResult === "object" && !Array.isArray(nestedResult)) {
    const inner = nestedResult as Record<string, unknown>;
    if (typeof inner.result === "string" && inner.result.trim().length > 0) {
      return inner.result.trim();
    }
    if (typeof inner.text === "string" && inner.text.trim().length > 0) {
      return inner.text.trim();
    }
  }
  const fields = ["result", "output", "content", "message", "text"];
  for (const field of fields) {
    const value = parsed[field];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return fallback.trim();
}

function extractCostUsd(parsed: Record<string, unknown> | undefined): number | undefined {
  if (!parsed) {
    return undefined;
  }
  const nested = parsed.result;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const cost = (nested as Record<string, unknown>).totalCostUsd;
    if (typeof cost === "number" && Number.isFinite(cost)) {
      return cost;
    }
  }
  const topCost = parsed.totalCostUsd;
  return typeof topCost === "number" && Number.isFinite(topCost) ? topCost : undefined;
}

function extractTokenCount(parsed: Record<string, unknown> | undefined, kind: "input" | "output"): number {
  if (!parsed) {
    return 0;
  }
  const nested =
    parsed.result && typeof parsed.result === "object" && !Array.isArray(parsed.result)
      ? (parsed.result as Record<string, unknown>)
      : undefined;
  const usage = (parsed.usage ?? nested?.usage) as Record<string, unknown> | undefined;
  const source = usage ?? nested ?? parsed;
  const key = kind === "input" ? source.input_tokens ?? source.inputTokens : source.output_tokens ?? source.outputTokens;
  return typeof key === "number" && Number.isFinite(key) && key >= 0 ? Math.round(key) : 0;
}

/**
 * High-level reasoning client for the Planner, Critic, and Cross-Domain Synthesizer.
 */
export class ResearchBrain {
  readonly backend: BrainBackend;
  readonly model: string;
  private readonly transport: BrainTransport;

  constructor(options: { backend?: BrainBackend; model?: string; transport?: BrainTransport } = {}) {
    this.backend = options.backend ?? "claude-code";
    this.model = options.model ?? DEFAULT_MODEL;
    this.transport = options.transport ?? createDefaultTransport(this.backend);
  }

  async ask(prompt: string, cwd: string, options: { maxTurns?: number } = {}): Promise<BrainResponse> {
    return this.transport({
      prompt,
      cwd,
      model: this.model,
      maxTurns: options.maxTurns,
    });
  }

  async askStructured<T>(
    prompt: string,
    cwd: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    options: { maxTurns?: number } = {},
  ): Promise<{ value: T; response: BrainResponse }> {
    let lastError: unknown;
    let activePrompt = prompt;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const response = await this.ask(activePrompt, cwd, options);
      if (response.exitCode !== 0) {
        const detail = (
          response.stderr.trim() ||
          response.text.trim() ||
          response.rawStdout.trim()
        ).slice(0, 800);
        throw new Error(
          `ResearchBrain (${this.backend}) failed with exit ${response.exitCode}: ${detail || "(no output)"}`,
        );
      }
      try {
        const rawJson = extractJsonFromText(response.text);
        const value = schema.parse(rawJson);
        return { value, response };
      } catch (err) {
        lastError = err;
        if (attempt === 1) {
          activePrompt = [
            prompt,
            "",
            "---",
            `Your previous reply could not be parsed (${err instanceof Error ? err.message : String(err)}).`,
            "Please include a single valid ```json ... ``` code block matching the requested schema.",
          ].join("\n");
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
}
