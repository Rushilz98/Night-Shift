import { spawn } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ContentPart,
  JsonObject,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ToolCall,
} from "@future-agi/omega-core";

export const HYPO_AUTH_MODEL_ID = "hypo-auth:claude-code";
const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5";

function logTrace(msg: string): void {
  try {
    const logPath = join(tmpdir(), "project-hypo-auth-provider.log");
    appendFileSync(logPath, `${new Date().toISOString()} | ${msg}\n`, "utf8");
  } catch {
    // Best-effort diagnostics only.
  }
}

function resolveClaudeBin(): string {
  if (process.platform === "win32") {
    const localBin = join(homedir(), ".local", "bin", "claude.exe");
    if (existsSync(localBin)) {
      return localBin;
    }
  }
  return "claude";
}

function runClaudeHeadless(
  prompt: string,
  options: { cwd: string; model: string; timeoutMs?: number },
): Promise<{
  exitCode: number;
  text: string;
  inputTokens: number;
  outputTokens: number;
  stderr: string;
}> {
  const bin = resolveClaudeBin();
  const args = [
    "-p",
    "--output-format",
    "json",
    "--tools",
    "",
    "--model",
    options.model,
    "--max-turns",
    "1",
  ];

  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        child.kill();
        resolve({
          exitCode: 143,
          text: "",
          inputTokens: 0,
          outputTokens: 0,
          stderr: stderr || "Claude CLI timed out",
        });
      }
    }, options.timeoutMs ?? 90_000);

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
        resolve({
          exitCode: 1,
          text: "",
          inputTokens: 0,
          outputTokens: 0,
          stderr: err.message,
        });
      }
    });
    child.on("close", (code) => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      const exitCode = code ?? 1;
      try {
        const parsed = JSON.parse(stdout) as {
          result?: string;
          is_error?: boolean;
          usage?: { input_tokens?: number; output_tokens?: number };
        };
        resolve({
          exitCode: parsed.is_error ? 1 : exitCode,
          text: typeof parsed.result === "string" ? parsed.result : stdout.trim(),
          inputTokens: parsed.usage?.input_tokens ?? 0,
          outputTokens: parsed.usage?.output_tokens ?? 0,
          stderr,
        });
      } catch {
        resolve({
          exitCode,
          text: stdout.trim(),
          inputTokens: 0,
          outputTokens: 0,
          stderr,
        });
      }
    });

    child.stdin.write(prompt, "utf8");
    child.stdin.end();
  });
}

function flattenContent(content: string | readonly ContentPart[]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .map((part) => {
      if (part.type === "text") {
        return part.text;
      }
      return `[${part.type} part]`;
    })
    .join("\n");
}

function buildBridgePrompt(request: ModelRequest): string {
  const parts: string[] = [
    "You are acting as the reasoning brain for Project-Hypo inside Omega Studio.",
    "You have NO built-in filesystem or shell tools. Omega Studio executes all listed tools for you.",
    "Respond with either:",
    '1. A tool call (when a listed tool is needed) as a single JSON object inside ```json fences:',
    '   ```json\n   {"toolCalls":[{"name":"<tool_name>","arguments":{}}]}\n   ```',
    "2. Otherwise, a clear concise plain-text answer.",
    "Do NOT wrap normal answers in toolCalls JSON. Emit only ONE tool call block when invoking tools.",
  ];

  if (request.tools && request.tools.length > 0) {
    parts.push("\n## Available Tools");
    for (const t of request.tools) {
      parts.push(`- \`${t.name}\`: ${t.description ?? ""}`);
      if (t.inputSchema) {
        parts.push(`  schema: ${JSON.stringify(t.inputSchema)}`);
      }
    }
  }

  parts.push("\n## Conversation");
  for (const msg of request.messages) {
    const label = msg.role.toUpperCase();
    const text = flattenContent(msg.content);
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      parts.push(`${label} (tool_calls): ${JSON.stringify(msg.toolCalls)}`);
    } else if (msg.role === "tool") {
      parts.push(`TOOL_RESULT (${msg.toolCallId ?? msg.name ?? "tool"}): ${text}`);
    } else {
      parts.push(`${label}: ${text}`);
    }
  }

  return parts.join("\n");
}

function tryExtractToolCalls(text: string): ToolCall[] | undefined {
  let candidate = text.trim();
  const fenceStart = candidate.indexOf("```");
  if (fenceStart !== -1) {
    const afterStart = candidate.indexOf("\n", fenceStart);
    const fenceEnd = afterStart !== -1 ? candidate.indexOf("```", afterStart + 1) : -1;
    if (afterStart !== -1 && fenceEnd !== -1) {
      candidate = candidate.slice(afterStart + 1, fenceEnd).trim();
    }
  }
  if (!candidate.startsWith("{") || !candidate.includes("toolCalls")) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(candidate) as {
      toolCalls?: Array<{ id?: string; name?: string; arguments?: unknown }>;
    };
    if (!Array.isArray(parsed.toolCalls) || parsed.toolCalls.length === 0) {
      return undefined;
    }
    const calls: ToolCall[] = [];
    for (let i = 0; i < parsed.toolCalls.length; i += 1) {
      const item = parsed.toolCalls[i];
      if (!item || typeof item.name !== "string" || item.name.trim().length === 0) {
        continue;
      }
      const args =
        item.arguments && typeof item.arguments === "object" && !Array.isArray(item.arguments)
          ? (item.arguments as JsonObject)
          : {};
      calls.push({
        id: item.id ?? `call-${Date.now().toString(36)}-${i}`,
        name: item.name.trim(),
        arguments: args,
      });
    }
    return calls.length > 0 ? calls : undefined;
  } catch {
    return undefined;
  }
}

export interface AuthBrainProviderOptions {
  id?: string;
  cwd?: string;
  model?: string;
}

/**
 * Custom Omega ModelProvider backed by the user's authenticated Claude Code CLI
 * (`claude -p --output-format json --tools "" --max-turns 1`).
 * Disabling Claude's built-in tools prevents `error_max_turns` and guarantees that
 * every repo read/edit goes through Omega Studio's `delegate_to_tirion` tool + approvals.
 */
export function createAuthBrainProvider(options: AuthBrainProviderOptions = {}): ModelProvider {
  const id = options.id ?? HYPO_AUTH_MODEL_ID;
  const cwd = options.cwd ?? process.cwd();
  const model = options.model ?? DEFAULT_CLAUDE_MODEL;

  return {
    id,
    supports: ["text"],
    requestModel: model,
    billing: "free",
    async generate(request: ModelRequest): Promise<ModelResponse> {
      const prompt = buildBridgePrompt(request);
      const t0 = Date.now();
      logTrace(
        `START generate tools=${request.tools?.length ?? 0} messages=${request.messages.length} promptLen=${prompt.length}`,
      );
      try {
        const result = await runClaudeHeadless(prompt, { cwd, model });
        logTrace(
          `DONE exit=${result.exitCode} dur=${Date.now() - t0}ms in=${result.inputTokens} out=${result.outputTokens} text=${JSON.stringify(result.text.slice(0, 240))}`,
        );
        if (result.exitCode !== 0) {
          const detail = (result.stderr.trim() || result.text.trim()).slice(0, 600);
          throw new Error(
            `hypo-auth:claude-code failed (exit ${result.exitCode}): ${detail || "(no output)"}`,
          );
        }
        const toolCalls =
          request.tools && request.tools.length > 0
            ? tryExtractToolCalls(result.text)
            : undefined;
        logTrace(`RETURN toolCalls=${toolCalls ? toolCalls.map((c) => c.name).join(",") : "none"}`);

        return {
          content: toolCalls ? "" : result.text,
          toolCalls,
          usage: {
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            totalTokens: result.inputTokens + result.outputTokens,
          },
          raw: { backend: "claude-code-no-tools", exitCode: result.exitCode },
        };
      } catch (err) {
        logTrace(`ERROR dur=${Date.now() - t0}ms err=${err instanceof Error ? err.message : String(err)}`);
        throw err;
      }
    },
  };
}
