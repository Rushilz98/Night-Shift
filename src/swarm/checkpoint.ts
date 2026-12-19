import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { SwarmCheckpointSchema, type SwarmCheckpoint } from "./schema.js";

/**
 * Atomic per-agent checkpoint store (`state/swarm-checkpoint.json`).
 * Persists every spawned agent's exact prompt, status, and result immediately
 * upon completion so mid-DAG crashes resume cleanly without re-running finished work.
 */
export class SwarmCheckpointStore {
  private readonly filePath: string;
  private writeSeq = 0;

  constructor(filePath: string) {
    this.filePath = filePath;
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  load(): SwarmCheckpoint | undefined {
    if (!existsSync(this.filePath)) {
      return undefined;
    }
    return SwarmCheckpointSchema.parse(JSON.parse(readFileSync(this.filePath, "utf8")));
  }

  save(state: SwarmCheckpoint): SwarmCheckpoint {
    const validated = SwarmCheckpointSchema.parse({
      ...state,
      updatedAt: new Date().toISOString(),
    });
    const payload = `${JSON.stringify(validated, null, 2)}\n`;
    const tempPath = `${this.filePath}.${process.pid}.${++this.writeSeq}.tmp`;
    writeFileSync(tempPath, payload, "utf8");

    // Windows NTFS / antivirus can briefly return EPERM/EBUSY on back-to-back atomic renames.
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        renameSync(tempPath, this.filePath);
        return validated;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") {
          throw error;
        }
        lastError = error;
      }
    }
    // Safe fallback if NTFS refuses overwrite rename during concurrent antivirus scan.
    if (lastError) {
      writeFileSync(this.filePath, payload, "utf8");
      try {
        unlinkSync(tempPath);
      } catch {
        // Temp file cleanup is best effort.
      }
    }
    return validated;
  }

  getFilePath(): string {
    return this.filePath;
  }
}
