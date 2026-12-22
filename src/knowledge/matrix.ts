import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MatrixRowSchema, type MatrixRow, type MatrixRowInput } from "../schemas/index.js";

export interface ReproducibilityMismatch {
  field: string;
  baselineValue: string;
  candidateValue: string;
  message: string;
}

/**
 * Deterministic SHA-256 hash over canonicalized config JSON.
 * Used to detect duplicate experiments before spending compute/tokens.
 */
export function computeConfigHash(config: Record<string, unknown>): string {
  const canonical = stableStringify(config);
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort((a, b) => a.localeCompare(b));
  const pairs = sortedKeys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
  return `{${pairs.join(",")}}`;
}

/**
 * Flags differences in experimental conditions between two iterations so comparisons remain honest.
 */
export function compareReproducibilityContext(
  baseline: MatrixRow,
  candidate: MatrixRow,
): ReproducibilityMismatch[] {
  const checks: Array<[string, string, string]> = [
    ["datasetVersion", baseline.datasetVersion, candidate.datasetVersion],
    ["splitHash", baseline.splitHash, candidate.splitHash],
    ["evalProtocolVersion", baseline.evalProtocolVersion, candidate.evalProtocolVersion],
    ["hardware.device", baseline.hardware.device, candidate.hardware.device],
    ["hardware.precision", baseline.hardware.precision ?? "unspecified", candidate.hardware.precision ?? "unspecified"],
    ["batchSize", String(baseline.batchSize ?? "unspecified"), String(candidate.batchSize ?? "unspecified")],
    ["seed", String(baseline.seed), String(candidate.seed)],
  ];

  const mismatches: ReproducibilityMismatch[] = [];
  for (const [field, baseVal, candVal] of checks) {
    if (baseVal !== candVal) {
      mismatches.push({
        field,
        baselineValue: baseVal,
        candidateValue: candVal,
        message: `${field} differs (${baseVal} vs ${candVal})`,
      });
    }
  }
  return mismatches;
}

/**
 * Persistent SQLite-backed Research Evolution Matrix using Node's built-in `node:sqlite`.
 * Preserves every meaningful iteration, never overwriting historical runs.
 */
export class EvolutionMatrix {
  private readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(baseDir: string) {
    this.dbPath = join(baseDir, "matrix.sqlite");
    const dir = dirname(this.dbPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS matrix_iterations (
        iteration_id TEXT PRIMARY KEY,
        objective_id TEXT NOT NULL,
        parent_iteration_id TEXT,
        timestamp TEXT NOT NULL,
        label TEXT NOT NULL,
        config_hash TEXT NOT NULL,
        git_commit TEXT NOT NULL,
        dataset_version TEXT NOT NULL,
        split_hash TEXT NOT NULL,
        eval_protocol_version TEXT NOT NULL,
        seed INTEGER NOT NULL,
        batch_size INTEGER,
        verification_status TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_matrix_objective ON matrix_iterations(objective_id);
      CREATE INDEX IF NOT EXISTS idx_matrix_config_hash ON matrix_iterations(config_hash, split_hash, seed);
    `);
  }

  record(input: MatrixRowInput): MatrixRow {
    const row = MatrixRowSchema.parse(input);
    const stmt = this.db.prepare(`
      INSERT INTO matrix_iterations (
        iteration_id,
        objective_id,
        parent_iteration_id,
        timestamp,
        label,
        config_hash,
        git_commit,
        dataset_version,
        split_hash,
        eval_protocol_version,
        seed,
        batch_size,
        verification_status,
        payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      row.iterationId,
      row.objectiveId,
      row.parentIterationId,
      row.timestamp,
      row.label,
      row.configHash,
      row.gitCommit,
      row.datasetVersion,
      row.splitHash,
      row.evalProtocolVersion,
      row.seed,
      row.batchSize ?? null,
      row.verificationStatus,
      JSON.stringify(row),
    );

    return row;
  }

  getById(iterationId: string): MatrixRow | undefined {
    const stmt = this.db.prepare(
      "SELECT payload_json FROM matrix_iterations WHERE iteration_id = ?",
    );
    const found = stmt.get(iterationId) as { payload_json: string } | undefined;
    if (!found) {
      return undefined;
    }
    return MatrixRowSchema.parse(JSON.parse(found.payload_json));
  }

  /**
   * Checks whether an identical config + split + seed has already been recorded.
   */
  findDuplicate(configHash: string, splitHash: string, seed: number): MatrixRow | undefined {
    const stmt = this.db.prepare(`
      SELECT payload_json
      FROM matrix_iterations
      WHERE config_hash = ? AND split_hash = ? AND seed = ?
      ORDER BY timestamp DESC
      LIMIT 1
    `);
    const found = stmt.get(configHash, splitHash, seed) as { payload_json: string } | undefined;
    if (!found) {
      return undefined;
    }
    return MatrixRowSchema.parse(JSON.parse(found.payload_json));
  }

  listAll(objectiveId?: string): MatrixRow[] {
    const rows = objectiveId
      ? (this.db
          .prepare(
            "SELECT payload_json FROM matrix_iterations WHERE objective_id = ? ORDER BY timestamp ASC",
          )
          .all(objectiveId) as Array<{ payload_json: string }>)
      : (this.db
          .prepare("SELECT payload_json FROM matrix_iterations ORDER BY timestamp ASC")
          .all() as Array<{ payload_json: string }>);

    return rows.map((row) => MatrixRowSchema.parse(JSON.parse(row.payload_json)));
  }

  getTotalCost(objectiveId?: string): {
    computeSeconds: number;
    estimatedComputeUsd: number;
    llmInputTokens: number;
    llmOutputTokens: number;
    llmTokensSaved: number;
    estimatedLlmUsd: number;
  } {
    const rows = this.listAll(objectiveId);
    return rows.reduce(
      (acc, row) => ({
        computeSeconds: acc.computeSeconds + row.cost.computeSeconds,
        estimatedComputeUsd: acc.estimatedComputeUsd + row.cost.estimatedComputeUsd,
        llmInputTokens: acc.llmInputTokens + row.cost.llmInputTokens,
        llmOutputTokens: acc.llmOutputTokens + row.cost.llmOutputTokens,
        llmTokensSaved: acc.llmTokensSaved + row.cost.llmTokensSaved,
        estimatedLlmUsd: acc.estimatedLlmUsd + row.cost.estimatedLlmUsd,
      }),
      {
        computeSeconds: 0,
        estimatedComputeUsd: 0,
        llmInputTokens: 0,
        llmOutputTokens: 0,
        llmTokensSaved: 0,
        estimatedLlmUsd: 0,
      },
    );
  }

  getDbPath(): string {
    return this.dbPath;
  }

  close(): void {
    this.db.close();
  }
}
