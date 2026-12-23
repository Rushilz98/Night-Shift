import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrainRequest, BrainResponse, BrainTransport } from "../engine/brain.js";
import type { StreamUiEvent } from "./claude-stream.js";

export interface StreamingOmegaCallbacks {
  onThinkingChunk?: (text: string) => void;
  onDelta?: (delta: string) => void;
  onEvent?: (event: StreamUiEvent) => void;
  /** Use "chat" for direct conversational replies (no JSON block instructions). Default: "json". */
  mode?: "json" | "chat";
}

function resolveOmegaBin(): { bin: string; prefixArgs: string[] } {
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

function createPlannerSpec(
  dir: string,
  mode: "json" | "chat" = "json",
  promptOverride?: string,
): string {
  const specPath = join(dir, "planner.agent.json");
  const baseInstructions =
    mode === "chat"
      ? "You are Omega, a clear and concise AI assistant inside Project-Hypo. Reply directly in plain natural text or Markdown — NEVER wrap your answer in JSON or code fences."
      : "You are Omega, the research orchestrator for Project-Hypo. Follow the user's request carefully and return a single valid ```json ... ``` block matching the requested schema.";
  const spec = {
    id: mode === "chat" ? "hypo-omega-chat" : "hypo-omega-planner",
    name: "Project-Hypo Omega Orchestrator",
    description:
      mode === "chat"
        ? "Conversational assistant for Project-Hypo follow-up questions."
        : "Plans dynamic specialist sub-agent DAGs for Project-Hypo using Omega OpenAI OAuth.",
    instructions: promptOverride ? `${baseInstructions}\n\n${promptOverride}` : baseInstructions,
    model: "openai:gpt-5.4",
    tools: [],
  };
  writeFileSync(specPath, JSON.stringify(spec, null, 2), "utf8");
  return specPath;
}

/**
 * Pure Omega streaming planner transport using `omega run --backend openai --events`.
 * Uses the user's own `omega auth` OpenAI OAuth login directly — does NOT invoke Tirion for planning.
 */
export function createStreamingOmegaTransport(
  callbacks: StreamingOmegaCallbacks = {},
): BrainTransport {
  const { bin, prefixArgs } = resolveOmegaBin();

  return (request: BrainRequest): Promise<BrainResponse> => {
    const scratchDir = join(
      tmpdir(),
      `hypo-omega-plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    );
    mkdirSync(scratchDir, { recursive: true });
    // Pass large prompts via planner.agent.json instructions to avoid Windows 32KB argv ENAMETOOLONG limit
    const useFilePrompt = request.prompt.length > 16_000;
    const specPath = createPlannerSpec(
      scratchDir,
      callbacks.mode ?? "json",
      useFilePrompt ? request.prompt : undefined,
    );

    const args = [
      ...prefixArgs,
      "run",
      "--spec",
      specPath,
      "--backend",
      "openai",
      "--no-mcp",
      "--no-learned-skills",
      "--no-route-policy",
      "--no-context-repair-policy",
      "--input",
      useFilePrompt
        ? "Follow the complete task instructions provided in your system instructions accurately."
        : request.prompt,
      "--events",
    ];

    return new Promise((resolve) => {
      const child = spawn(bin, args, {
        cwd: request.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        env: { ...process.env },
      });

      let stdoutBuf = "";
      let rawStdout = "";
      let stderr = "";
      let finalText = "";
      let streamedText = "";
      let inputTokens = 0;
      let outputTokens = 0;
      let eventCount = 0;
      let finished = false;
      let lastReasoning = "";
      const seenPlannedRoles = new Set<string>();

      const finish = (exitCode: number) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try {
          rmSync(scratchDir, { recursive: true, force: true });
        } catch {
          // Ignore cleanup error
        }
        resolve({
          exitCode,
          text: (finalText || streamedText).trim(),
          inputTokens,
          outputTokens,
          backend: "codex-oauth",
          rawStdout,
          stderr,
        });
      };

      const timeoutMs = request.timeoutMs ?? 240_000;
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

        const type = typeof parsed.type === "string" ? parsed.type : typeof parsed.event === "string" ? parsed.event : "";
        const ts = new Date().toISOString();

        // Capture streaming text deltas without spamming the console
        if (type === "model.delta" && typeof parsed.text === "string") {
          streamedText += parsed.text;
          callbacks.onDelta?.(parsed.text);

          // Live-extract human-readable reasoningSummary straight into the Thinking card
          const reasoningMatch = /"reasoningSummary"\s*:\s*"((?:\\.|[^"\\])*)/.exec(streamedText);
          if (reasoningMatch?.[1]) {
            const clean = reasoningMatch[1]
              .replace(/\\"/g, '"')
              .replace(/\\n/g, " ")
              .trim();
            if (clean.length >= 16 && clean !== lastReasoning) {
              lastReasoning = clean;
              callbacks.onThinkingChunk?.(clean.slice(0, 180));
            }
          }

          // Live-extract each specialist name/role as soon as Omega finishes naming it
          const roleMatches = streamedText.matchAll(
            /"id"\s*:\s*"([^"]+)"\s*,(?:\s*"displayName"\s*:\s*"([^"]+)"\s*,)?\s*"role"\s*:\s*"([^"]+)"/g,
          );
          for (const m of roleMatches) {
            const agentId = m[1];
            const displayName = m[2];
            const role = m[3];
            const label = displayName ? `${displayName} — ${role}` : role;
            if (agentId && role && !seenPlannedRoles.has(agentId)) {
              seenPlannedRoles.add(agentId);
              console.log(`[omega-stream] planned agent: ${label} (${agentId})`);
              callbacks.onEvent?.({
                id: `plan-${agentId}-${Date.now().toString(36)}-${++eventCount}`,
                kind: "think",
                label: "Designing agent",
                subject: label,
                detail: `Omega designed specialist "${label}" (${agentId})`,
                ts,
              });
            }
          }
          return;
        }

        // Log concise non-delta event summary in the ui:api terminal
        console.log(`[omega-stream] ${type || "event"}: ${JSON.stringify(parsed).slice(0, 220)}`);

        // Surface Omega errors immediately instead of silently hanging
        if (type.toLowerCase().includes("error") || type.toLowerCase().includes("failed")) {
          const errMsg =
            typeof parsed.error === "string"
              ? parsed.error
              : typeof parsed.message === "string"
                ? parsed.message
                : JSON.stringify(parsed).slice(0, 240);
          callbacks.onThinkingChunk?.(`Error: ${errMsg}`);
          stderr += `\n${errMsg}`;
        }

        // Capture final text from common Omega `--events` result shapes
        if (typeof parsed.output === "string" && parsed.output.trim()) {
          finalText = parsed.output;
        } else if (typeof parsed.text === "string" && parsed.text.trim()) {
          finalText = parsed.text;
        } else if (parsed.result && typeof parsed.result === "object") {
          const r = parsed.result as Record<string, unknown>;
          if (typeof r.output === "string" && r.output.trim()) finalText = r.output;
          else if (typeof r.text === "string" && r.text.trim()) finalText = r.text;
          else if (typeof r.message === "string" && r.message.trim()) finalText = r.message;
        }

        const usage = parsed.usage as Record<string, unknown> | undefined;
        if (usage) {
          if (typeof usage.inputTokens === "number") inputTokens = Math.round(usage.inputTokens);
          if (typeof usage.outputTokens === "number") outputTokens = Math.round(usage.outputTokens);
          if (typeof usage.input_tokens === "number") inputTokens = Math.round(usage.input_tokens);
          if (typeof usage.output_tokens === "number") outputTokens = Math.round(usage.output_tokens);
        }

        // Map internal omega-events/v1 plumbing into clean human-readable chat labels
        const lower = type.toLowerCase();
        if (lower === "run.started") {
          callbacks.onThinkingChunk?.("Omega connected — analyzing your objective…");
          return;
        }
        if (lower === "run.completed" || lower === "run.finished") {
          callbacks.onEvent?.({
            id: `omega-plan-ready-${Date.now().toString(36)}-${++eventCount}`,
            kind: "think",
            label: "Plan ready",
            subject: "Preparing specialist agents",
            detail: "Omega finished planning the agent swarm.",
            ts,
          });
          return;
        }
        if (lower.includes("tool") && !lower.includes("delta")) {
          const toolName =
            typeof parsed.tool === "string"
              ? parsed.tool
              : typeof parsed.name === "string"
                ? parsed.name
                : "Running tool";
          const subject =
            typeof parsed.message === "string"
              ? parsed.message
              : typeof parsed.input === "string"
                ? parsed.input.slice(0, 80)
                : undefined;
          callbacks.onEvent?.({
            id: `omega-ev-${Date.now().toString(36)}-${++eventCount}`,
            kind: toolName.toLowerCase().includes("read") ? "read" : toolName.toLowerCase().includes("search") ? "search" : "terminal",
            label: toolName,
            subject,
            detail: subject || toolName,
            ts,
          });
          return;
        }

        if (typeof parsed.thinking === "string" && parsed.thinking.trim()) {
          callbacks.onThinkingChunk?.(parsed.thinking.trim().slice(0, 160));
        } else if (typeof parsed.message === "string" && parsed.message.trim() && !type.includes("delta")) {
          callbacks.onThinkingChunk?.(parsed.message.trim().slice(0, 160));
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
        const str = chunk.toString("utf8");
        stderr += str;
        const preview = str.trim().split(/\r?\n/)[0]?.slice(0, 160);
        if (preview) {
          console.log(`[omega-stream:stderr] ${preview}`);
          // Hide Omega's CLI "ran hypo-omega-planner (... to run it in Studio)" banner from the UI Thought card
          if (!preview.startsWith("ran hypo-omega-planner")) {
            callbacks.onThinkingChunk?.(preview);
          }
        }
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
