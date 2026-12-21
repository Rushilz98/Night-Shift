import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrainRequest, BrainResponse, BrainTransport } from "../engine/brain.js";
import type { StreamUiEvent } from "./claude-stream.js";

export interface StreamingTirionCallbacks {
  onThinkingChunk?: (text: string) => void;
  onEvent?: (event: StreamUiEvent) => void;
}

function resolveTirionBin(): string {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? "";
    const appData = process.env.APPDATA ?? "";
    const candidates = [
      join(localAppData, "Programs", "tirion", "tirion.exe"),
      join(appData, "npm", "tirion.exe"),
      join(appData, "npm", "tirion.cmd"),
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
    return "tirion.exe";
  }
  return "tirion";
}

function summarizeJsonlEvent(ev: Record<string, unknown>, id: string): StreamUiEvent | null {
  const type = typeof ev.type === "string" ? ev.type : "";
  const ts = new Date().toISOString();

  if (type.includes("tool") || type === "item.started" || type === "item.completed") {
    const item = (ev.item && typeof ev.item === "object" ? ev.item : ev) as Record<string, unknown>;
    const toolName =
      typeof item.name === "string"
        ? item.name
        : typeof item.tool === "string"
          ? item.tool
          : typeof item.type === "string"
            ? item.type
            : type;
    if (toolName === "reasoning" || toolName === "agent_message" || toolName === "message") {
      return null;
    }
    const lower = toolName.toLowerCase();
    const kind: StreamUiEvent["kind"] =
      lower.includes("read") || lower.includes("view")
        ? "read"
        : lower.includes("search") || lower.includes("grep") || lower.includes("glob")
          ? "search"
          : lower.includes("shell") || lower.includes("command") || lower.includes("bash")
            ? "terminal"
            : "note";
    const subject =
      typeof item.command === "string"
        ? item.command.slice(0, 80)
        : typeof item.path === "string"
          ? item.path
          : typeof item.file_path === "string"
            ? item.file_path
            : typeof item.query === "string"
              ? item.query
              : undefined;
    return {
      id,
      kind,
      label: toolName,
      subject,
      detail: JSON.stringify(item, null, 2).slice(0, 1200),
      ts,
    };
  }
  return null;
}

function extractThinkingText(ev: Record<string, unknown>): string | null {
  const item = (ev.item && typeof ev.item === "object" ? ev.item : ev) as Record<string, unknown>;
  const candidates = [item.text, item.summary, ev.text, ev.delta, ev.message];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length > 0 && !c.trim().startsWith("```")) {
      return c.trim();
    }
  }
  return null;
}

/**
 * Live-streaming OpenAI/Codex OAuth planner transport via Tirion (`--mode ask --format jsonl`).
 * Uses the user's existing Tirion / OpenAI OAuth login with zero Claude quota usage.
 */
export function createStreamingTirionTransport(
  callbacks: StreamingTirionCallbacks = {},
): BrainTransport {
  const bin = resolveTirionBin();

  return (request: BrainRequest): Promise<BrainResponse> => {
    const scratchDir = join(tmpdir(), `hypo-tirion-plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    mkdirSync(scratchDir, { recursive: true });
    const resultPath = join(scratchDir, "result.json");
    const lastMessagePath = join(scratchDir, "last-message.txt");

    const args = [
      "--cd",
      request.cwd,
      "--mode",
      "ask",
      "--format",
      "jsonl",
      "--prompt-permission-mode",
      "allow-and-record",
      "--timeout",
      "240",
      "--ephemeral",
      "--result-file",
      resultPath,
      "--output-last-message",
      lastMessagePath,
      "--prompt",
      request.prompt,
    ];

    return new Promise((resolve) => {
      const child = spawn(bin, args, {
        cwd: request.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      });

      let stdoutBuf = "";
      let rawStdout = "";
      let stderr = "";
      let lastText = "";
      let inputTokens = 0;
      let outputTokens = 0;
      let eventCount = 0;
      let finished = false;

      const finish = (exitCode: number) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);

        let finalText = lastText;
        if (!finalText && existsSync(lastMessagePath)) {
          try {
            finalText = readFileSync(lastMessagePath, "utf8").trim();
          } catch {
            // Ignore read error
          }
        }
        try {
          rmSync(scratchDir, { recursive: true, force: true });
        } catch {
          // Ignore cleanup error
        }

        resolve({
          exitCode,
          text: finalText.trim(),
          inputTokens,
          outputTokens,
          backend: "codex-oauth",
          rawStdout,
          stderr,
        });
      };

      const timeoutMs = request.timeoutMs ?? 260_000;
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

        const type = typeof parsed.type === "string" ? parsed.type : "";
        if (type === "turn.completed" || type === "result") {
          const usage = parsed.usage as Record<string, unknown> | undefined;
          if (usage) {
            if (typeof usage.input_tokens === "number") inputTokens = Math.round(usage.input_tokens);
            if (typeof usage.output_tokens === "number") outputTokens = Math.round(usage.output_tokens);
          }
        }

        const item = (parsed.item && typeof parsed.item === "object" ? parsed.item : parsed) as Record<string, unknown>;
        if ((item.type === "agent_message" || type === "agent_message") && typeof item.text === "string") {
          lastText = item.text;
        }

        const uiEvent = summarizeJsonlEvent(parsed, `tirion-ev-${++eventCount}`);
        if (uiEvent) {
          callbacks.onEvent?.(uiEvent);
          return;
        }

        const thought = extractThinkingText(parsed);
        if (thought) {
          const firstLine = thought.split(/\r?\n/)[0]?.slice(0, 140);
          if (firstLine) callbacks.onThinkingChunk?.(firstLine);
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf8");
        rawStdout += str;
        stdoutBuf += str;
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        stderr += err.message;
        finish(1);
      });

      child.on("close", (code) => {
        if (stdoutBuf.trim()) handleLine(stdoutBuf);
        finish(code ?? 1);
      });
    });
  };
}
