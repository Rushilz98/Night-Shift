import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BrainRequest, BrainResponse, BrainTransport } from "../engine/brain.js";

export interface StreamUiEvent {
  id: string;
  kind: "read" | "think" | "search" | "terminal" | "note";
  label: string;
  subject?: string;
  detail: string;
  ts: string;
}

export interface StreamingClaudeCallbacks {
  onThinkingChunk?: (text: string) => void;
  onEvent?: (event: StreamUiEvent) => void;
}

function resolveClaudeBin(): string {
  if (process.platform === "win32") {
    const candidate = join(homedir(), ".local", "bin", "claude.exe");
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return "claude";
}

function mapToolToUiEvent(block: Record<string, unknown>, id: string): StreamUiEvent {
  const name = typeof block.name === "string" ? block.name : "Tool";
  const input = (block.input && typeof block.input === "object" ? block.input : {}) as Record<
    string,
    unknown
  >;
  const ts = new Date().toISOString();

  if (name === "Read" || name === "View") {
    const filePath = typeof input.file_path === "string" ? input.file_path : typeof input.path === "string" ? input.path : "";
    return {
      id,
      kind: "read",
      label: "Read",
      subject: filePath || name,
      detail: JSON.stringify(input, null, 2),
      ts,
    };
  }
  if (name === "Grep" || name === "Glob" || name === "WebSearch" || name === "Search") {
    const query =
      typeof input.pattern === "string"
        ? input.pattern
        : typeof input.query === "string"
          ? input.query
          : "";
    return {
      id,
      kind: "search",
      label: name,
      subject: query || name,
      detail: JSON.stringify(input, null, 2),
      ts,
    };
  }
  if (name === "Bash" || name === "PowerShell") {
    const cmd = typeof input.command === "string" ? input.command : "";
    return {
      id,
      kind: "terminal",
      label: "Execute Terminal",
      subject: cmd.slice(0, 80) || name,
      detail: cmd || JSON.stringify(input, null, 2),
      ts,
    };
  }
  return {
    id,
    kind: "note",
    label: name,
    subject: typeof input.description === "string" ? input.description : undefined,
    detail: JSON.stringify(input, null, 2),
    ts,
  };
}

/**
 * Live-streaming Claude Code transport using `--output-format stream-json`.
 * Keeps the user's existing Claude OAuth login and emits live thoughts & tool calls as they happen.
 */
export function createStreamingClaudeTransport(callbacks: StreamingClaudeCallbacks = {}): BrainTransport {
  const bin = resolveClaudeBin();

  return (request: BrainRequest): Promise<BrainResponse> => {
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "plan",
      "--model",
      request.model || "claude-sonnet-5",
    ];
    if (request.maxTurns && request.maxTurns > 0) {
      args.push("--max-turns", String(request.maxTurns));
    }

    return new Promise((resolve) => {
      const child = spawn(bin, args, {
        cwd: request.cwd,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });

      let stdoutBuf = "";
      let rawStdout = "";
      let stderr = "";
      let finalText = "";
      let assistantText = "";
      let inputTokens = 0;
      let outputTokens = 0;
      let costUsd: number | undefined;
      let finished = false;
      const seenToolIds = new Set<string>();

      const finish = (exitCode: number) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve({
          exitCode,
          text: (finalText || assistantText).trim(),
          inputTokens,
          outputTokens,
          costUsd,
          backend: "claude-code",
          rawStdout,
          stderr,
        });
      };

      const timeoutMs = request.timeoutMs ?? 300_000;
      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore kill error
        }
        stderr += `\nProcess timed out after ${timeoutMs}ms`;
        finish(143);
      }, timeoutMs);

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = parsed.type;
        if (type === "assistant") {
          const msg = parsed.message as Record<string, unknown> | undefined;
          const content = Array.isArray(msg?.content) ? msg.content : [];
          for (const item of content) {
            if (!item || typeof item !== "object") continue;
            const block = item as Record<string, unknown>;
            if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
              callbacks.onThinkingChunk?.(block.thinking.trim());
            } else if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
              assistantText = block.text;
              const preview = block.text.trim().split(/\r?\n/)[0]?.slice(0, 120);
              if (preview && !preview.startsWith("```")) {
                callbacks.onThinkingChunk?.(preview);
              }
            } else if (block.type === "tool_use") {
              const toolId = typeof block.id === "string" ? block.id : `tool-${seenToolIds.size + 1}`;
              if (!seenToolIds.has(toolId)) {
                seenToolIds.add(toolId);
                callbacks.onEvent?.(mapToolToUiEvent(block, toolId));
              }
            }
          }
        } else if (type === "result") {
          if (typeof parsed.result === "string") {
            finalText = parsed.result;
          }
          if (typeof parsed.total_cost_usd === "number" && Number.isFinite(parsed.total_cost_usd)) {
            costUsd = parsed.total_cost_usd;
          }
          const usage = parsed.usage as Record<string, unknown> | undefined;
          if (usage) {
            if (typeof usage.input_tokens === "number") inputTokens = Math.round(usage.input_tokens);
            if (typeof usage.output_tokens === "number") outputTokens = Math.round(usage.output_tokens);
          }
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf8");
        rawStdout += str;
        stdoutBuf += str;
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? "";
        for (const line of lines) {
          handleLine(line);
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        stderr += err.message;
        finish(1);
      });

      child.on("close", (code) => {
        if (stdoutBuf.trim()) {
          handleLine(stdoutBuf);
        }
        finish(code ?? 1);
      });

      try {
        child.stdin.write(request.prompt, "utf8");
        child.stdin.end();
      } catch (err) {
        stderr += err instanceof Error ? err.message : String(err);
      }
    });
  };
}
