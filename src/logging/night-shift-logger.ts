import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  NightShiftEventSchema,
  type NightShiftEvent,
  type NightShiftEventInput,
} from "../schemas/index.js";

/**
 * Writes structured, human-readable lines to `runs/night-shift.log` for auditability
 * and the Night Shift 6-hour autonomous run requirement.
 */
export class NightShiftLogger {
  private readonly logPath: string;
  private readonly runId: string;
  private readonly echoToConsole: boolean;

  constructor(options: { logPath: string; runId: string; echoToConsole?: boolean }) {
    this.logPath = options.logPath;
    this.runId = options.runId;
    this.echoToConsole = options.echoToConsole ?? false;
    const dir = dirname(this.logPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  log(
    input: Omit<NightShiftEventInput, "timestamp" | "runId"> & { timestamp?: string },
  ): NightShiftEvent {
    const event = NightShiftEventSchema.parse({
      ...input,
      runId: this.runId,
      timestamp: input.timestamp ?? new Date().toISOString(),
    });

    const line = this.formatLine(event);
    appendFileSync(this.logPath, `${line}\n`, "utf8");
    if (this.echoToConsole) {
      console.log(line);
    }
    return event;
  }

  private formatLine(event: NightShiftEvent): string {
    const meta: string[] = [];
    if (event.durationMs !== undefined) {
      meta.push(`dur=${Math.round(event.durationMs)}ms`);
    }
    if (event.tokensUsed !== undefined) {
      meta.push(`tok=${event.tokensUsed}`);
    }
    if (event.tokensSaved !== undefined) {
      meta.push(`saved=${event.tokensSaved}`);
    }
    const metaSuffix = meta.length > 0 ? ` [${meta.join(" ")}]` : "";
    const singleLineMessage = event.message.replaceAll(/\r?\n/g, " ");
    const jsonPayload = JSON.stringify(event);
    return `${event.timestamp} | ${event.severity.toUpperCase().padEnd(9)} | ${event.runId} | ${event.phase} | ${event.agent} | ${event.event}: ${singleLineMessage}${metaSuffix} | ${jsonPayload}`;
  }

  readEvents(): NightShiftEvent[] {
    if (!existsSync(this.logPath)) {
      return [];
    }
    const raw = readFileSync(this.logPath, "utf8");
    const events: NightShiftEvent[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      const sepIndex = trimmed.lastIndexOf(" | ");
      if (sepIndex === -1) {
        continue;
      }
      const maybeJson = trimmed.slice(sepIndex + 3);
      if (!maybeJson.startsWith("{")) {
        continue;
      }
      try {
        events.push(NightShiftEventSchema.parse(JSON.parse(maybeJson)));
      } catch {
        // Ignore legacy multiline diagnostic fragments so report generation stays resilient.
      }
    }
    return events;
  }

  getLogPath(): string {
    return this.logPath;
  }
}
