import type { MatrixMetrics, MatrixRow, ObjectiveMetricSpec } from "../schemas/index.js";

export interface ParetoAnalysisResult {
  frontier: MatrixRow[];
  dominated: Array<{ row: MatrixRow; dominatedBy: string[] }>;
  skippedIncomplete: Array<{ iterationId: string; missingKeys: string[] }>;
}

/**
 * Extracts a numeric metric by dot-path (e.g. "predictive.f1") or searches all 8 buckets by leaf key.
 */
export function readMetricValue(metrics: MatrixMetrics, key: string): number | undefined {
  if (key.includes(".")) {
    const [bucket, leaf] = key.split(".", 2);
    const group = metrics[bucket as keyof MatrixMetrics];
    if (!group || !leaf) {
      return undefined;
    }
    const value = group[leaf];
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  }

  for (const group of Object.values(metrics)) {
    const value = group[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

function isAtLeastAsGood(a: number, b: number, direction: ObjectiveMetricSpec["direction"]): boolean {
  return direction === "maximize" ? a >= b : a <= b;
}

function isStrictlyBetter(a: number, b: number, direction: ObjectiveMetricSpec["direction"]): boolean {
  return direction === "maximize" ? a > b : a < b;
}

/**
 * Returns true when `candidate` Pareto-dominates `other` across all specified objectives:
 * at least as good on every objective, and strictly better on at least one.
 */
export function dominates(
  candidate: MatrixRow,
  other: MatrixRow,
  objectives: ObjectiveMetricSpec[],
): boolean {
  let strictlyBetterCount = 0;

  for (const obj of objectives) {
    const valA = readMetricValue(candidate.metrics, obj.key);
    const valB = readMetricValue(other.metrics, obj.key);
    if (valA === undefined || valB === undefined) {
      return false;
    }
    if (!isAtLeastAsGood(valA, valB, obj.direction)) {
      return false;
    }
    if (isStrictlyBetter(valA, valB, obj.direction)) {
      strictlyBetterCount += 1;
    }
  }

  return strictlyBetterCount > 0;
}

/**
 * Computes the non-dominated Pareto frontier over verified/supplied MatrixRows.
 */
export function computeParetoFrontier(
  rows: MatrixRow[],
  objectives: ObjectiveMetricSpec[],
  options: { requireVerified?: boolean } = {},
): ParetoAnalysisResult {
  const requireVerified = options.requireVerified ?? false;
  const eligible: MatrixRow[] = [];
  const skippedIncomplete: Array<{ iterationId: string; missingKeys: string[] }> = [];

  for (const row of rows) {
    if (requireVerified && row.verificationStatus !== "verified") {
      continue;
    }
    const missingKeys = objectives
      .filter((obj) => readMetricValue(row.metrics, obj.key) === undefined)
      .map((obj) => obj.key);
    if (missingKeys.length > 0) {
      skippedIncomplete.push({ iterationId: row.iterationId, missingKeys });
      continue;
    }
    eligible.push(row);
  }

  const frontier: MatrixRow[] = [];
  const dominated: Array<{ row: MatrixRow; dominatedBy: string[] }> = [];

  for (const row of eligible) {
    const dominatingIds = eligible
      .filter((other) => other.iterationId !== row.iterationId && dominates(other, row, objectives))
      .map((other) => other.iterationId);

    if (dominatingIds.length === 0) {
      frontier.push(row);
    } else {
      dominated.push({ row, dominatedBy: dominatingIds });
    }
  }

  return { frontier, dominated, skippedIncomplete };
}
