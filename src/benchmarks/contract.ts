import type {
  CostContext,
  HardwareContext,
  MatrixMetrics,
  ObjectiveMetricSpec,
  VerificationStatus,
} from "../schemas/index.js";

/**
 * Pluggable benchmark-agnostic target contract.
 * Phase 3 tests the autonomous engine against a tiny stub target;
 * Phase 5 drops in a real RTX 3050 ML experiment harness implementing this interface.
 */

export interface ExperimentExecutionRequest {
  iterationId: string;
  config: Record<string, unknown>;
  seed: number;
  worktreePath: string;
}

export interface ExperimentExecutionResult {
  status: "succeeded" | "failed";
  artifactPath?: string;
  metrics: Partial<MatrixMetrics>;
  cost: Partial<CostContext>;
  errorMessage?: string;
  errorTraceback?: string;
}

export interface TargetVerificationRequest {
  iterationId: string;
  config: Record<string, unknown>;
  seed: number;
  worktreePath: string;
  artifactPath?: string;
  reportedMetrics: Partial<MatrixMetrics>;
}

export interface TargetVerificationResult {
  verified: boolean;
  verificationStatus: VerificationStatus;
  findings: string[];
  verifiedMetrics?: Partial<MatrixMetrics>;
}

export interface ResearchTarget {
  readonly id: string;
  readonly name: string;
  readonly datasetVersion: string;
  readonly splitHash: string;
  readonly evalProtocolVersion: string;
  readonly protectedPaths: string[];
  readonly hardware: HardwareContext;

  runExperiment(request: ExperimentExecutionRequest): Promise<ExperimentExecutionResult>;
  verifyResult(request: TargetVerificationRequest): Promise<TargetVerificationResult>;
}

/**
 * Helper to compute a weighted scalar summary for progress logging (Pareto frontier stays primary).
 */
export function computeWeightedScore(
  metrics: Partial<MatrixMetrics>,
  objectives: ObjectiveMetricSpec[],
): number | undefined {
  let totalWeight = 0;
  let weightedSum = 0;

  for (const obj of objectives) {
    const value = extractMetric(metrics, obj.key);
    if (value === undefined) {
      continue;
    }
    const signed = obj.direction === "maximize" ? value : -value;
    weightedSum += signed * obj.weight;
    totalWeight += obj.weight;
  }

  return totalWeight > 0 ? weightedSum / totalWeight : undefined;
}

function extractMetric(metrics: Partial<MatrixMetrics>, key: string): number | undefined {
  if (key.includes(".")) {
    const [bucket, leaf] = key.split(".", 2);
    const group = metrics[bucket as keyof MatrixMetrics];
    if (!group || !leaf) {
      return undefined;
    }
    const val = group[leaf];
    return typeof val === "number" && Number.isFinite(val) ? val : undefined;
  }
  for (const group of Object.values(metrics)) {
    if (!group) {
      continue;
    }
    const val = group[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return undefined;
}
