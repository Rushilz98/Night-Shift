import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { DecisionRequestSchema, type DecisionRequest } from "../schemas/index.js";

const DecisionStoreFileSchema = z.object({
  version: z.literal(1),
  decisions: z.array(DecisionRequestSchema),
});

/**
 * Persistent HITL Decision Request store (`state/decisions.json`).
 */
export class DecisionStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  private load(): DecisionRequest[] {
    if (!existsSync(this.filePath)) {
      return [];
    }
    const parsed = DecisionStoreFileSchema.parse(JSON.parse(readFileSync(this.filePath, "utf8")));
    return parsed.decisions;
  }

  private save(decisions: DecisionRequest[]): void {
    const payload = DecisionStoreFileSchema.parse({ version: 1, decisions });
    const tempPath = `${this.filePath}.tmp`;
    writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    renameSync(tempPath, this.filePath);
  }

  add(input: z.input<typeof DecisionRequestSchema>): DecisionRequest {
    const decisions = this.load();
    const record = DecisionRequestSchema.parse(input);
    decisions.push(record);
    this.save(decisions);
    return record;
  }

  listAll(): DecisionRequest[] {
    return this.load();
  }

  listPending(): DecisionRequest[] {
    return this.load().filter((item) => item.status === "pending");
  }

  resolve(
    id: string,
    status: "approved" | "rejected" | "steered",
    humanResponse: string,
  ): DecisionRequest {
    const decisions = this.load();
    const target = decisions.find((item) => item.id === id);
    if (!target) {
      throw new Error(`DecisionRequest not found: ${id}`);
    }
    target.status = status;
    target.humanResponse = humanResponse;
    target.resolvedAt = new Date().toISOString();
    this.save(decisions);
    return target;
  }
}
