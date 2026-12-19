import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

export const PlannedExperimentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  question: z.string().min(1),
  hypothesis: z.string().min(1),
  rationale: z.string().min(1),
  config: z.record(z.unknown()),
  seed: z.number().int().default(42),
  parentIterationId: z.string().nullable().default(null),
  requiresTirionEdit: z.boolean().default(false),
  tirionPrompt: z.string().optional(),
  domain: z.string().default("general"),
  crossDomainTechniqueId: z.string().optional(),
  hypothesisNodeId: z.string().optional(),
});
export type PlannedExperiment = z.infer<typeof PlannedExperimentSchema>;

export const CheckpointStateSchema = z.object({
  version: z.literal(1),
  runId: z.string().min(1),
  objectiveId: z.string().min(1),
  status: z.enum(["running", "paused_decision", "completed", "stopped"]),
  iterationCount: z.number().int().nonnegative(),
  pendingQueue: z.array(PlannedExperimentSchema),
  completedPlanIds: z.array(z.string()),
  skippedDuplicateIds: z.array(z.string()),
  retriesByPlanId: z.record(z.number().int().nonnegative()),
  baselineIterationId: z.string().optional(),
  bestIterationId: z.string().optional(),
  pendingDecisionIds: z.array(z.string()),
  totalLlmTokensUsed: z.number().int().nonnegative(),
  totalLlmTokensSaved: z.number().int().nonnegative(),
  startedAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type CheckpointState = z.infer<typeof CheckpointStateSchema>;

/**
 * Atomic JSON checkpoint store (`state/checkpoint.json`).
 * Writes to a sibling temp file then renames so crashes never leave half-written state.
 */
export class CheckpointStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  exists(): boolean {
    return existsSync(this.filePath);
  }

  load(): CheckpointState | undefined {
    if (!existsSync(this.filePath)) {
      return undefined;
    }
    const raw = readFileSync(this.filePath, "utf8");
    return CheckpointStateSchema.parse(JSON.parse(raw));
  }

  save(state: CheckpointState): CheckpointState {
    const validated = CheckpointStateSchema.parse({
      ...state,
      updatedAt: new Date().toISOString(),
    });
    const tempPath = `${this.filePath}.tmp`;
    writeFileSync(tempPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
    renameSync(tempPath, this.filePath);
    return validated;
  }

  getFilePath(): string {
    return this.filePath;
  }
}
