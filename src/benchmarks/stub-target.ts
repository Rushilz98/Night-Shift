import type {
  ExperimentExecutionRequest,
  ExperimentExecutionResult,
  ResearchTarget,
  TargetVerificationRequest,
  TargetVerificationResult,
} from "./contract.js";

export interface StubTargetOptions {
  failOnceMethods?: string[];
  alwaysFailMethods?: string[];
  tamperVerifyMethods?: string[];
}

/**
 * Deterministic lightweight target strictly for validating the Phase 3 agent loop
 * (recovery, rejection, tamper detection, Pareto trade-offs, crash resume) before
 * plugging in a real RTX 3050 ML benchmark in Phase 5.
 */
export class StubResearchTarget implements ResearchTarget {
  readonly id = "stub-generalization";
  readonly name = "Stub Cross-Domain Generalization Target";
  readonly datasetVersion = "stub-v1";
  readonly splitHash = "stub-split-sha256-0001";
  readonly evalProtocolVersion = "stub-proto-v1";
  readonly protectedPaths = [
    "experiments/eval_gate.py",
    "experiments/protocol.json",
    "data/splits/",
  ];
  readonly hardware = {
    device: "stub-cpu",
    vramMb: 6144,
    precision: "fp32",
  };

  private readonly seenFailOnce = new Set<string>();
  private readonly failOnceMethods: Set<string>;
  private readonly alwaysFailMethods: Set<string>;
  private readonly tamperVerifyMethods: Set<string>;

  constructor(options: StubTargetOptions = {}) {
    this.failOnceMethods = new Set(options.failOnceMethods ?? []);
    this.alwaysFailMethods = new Set(options.alwaysFailMethods ?? []);
    this.tamperVerifyMethods = new Set(options.tamperVerifyMethods ?? []);
  }

  async runExperiment(request: ExperimentExecutionRequest): Promise<ExperimentExecutionResult> {
    const method = String(request.config.method ?? "baseline");
    const fixed = Boolean(request.config.fixApplied);

    if (this.alwaysFailMethods.has(method)) {
      return {
        status: "failed",
        metrics: {},
        cost: { computeSeconds: 1.2 },
        errorMessage: `Persistent divergence error in method "${method}"`,
        errorTraceback: `RuntimeError: loss became NaN at step 10 for ${method}`,
      };
    }

    if (this.failOnceMethods.has(method) && !fixed && !this.seenFailOnce.has(method)) {
      this.seenFailOnce.add(method);
      return {
        status: "failed",
        metrics: {},
        cost: { computeSeconds: 0.8 },
        errorMessage: `CUDA out of memory while running "${method}"`,
        errorTraceback: `OutOfMemoryError: attempted to allocate batch_size=${String(request.config.batchSize ?? 64)}`,
      };
    }

    const profiles: Record<string, { f1: number; oodF1: number; latencyMs: number; vramMb: number; paramsM: number }> = {
      baseline: { f1: 0.86, oodF1: 0.61, latencyMs: 11, vramMb: 1800, paramsM: 4.5 },
      high_weight_decay: { f1: 0.74, oodF1: 0.59, latencyMs: 11, vramMb: 1800, paramsM: 4.5 },
      coral_alignment: { f1: 0.85, oodF1: 0.77, latencyMs: 14, vramMb: 2150, paramsM: 4.6 },
      distilled_mixstyle: { f1: 0.83, oodF1: 0.74, latencyMs: 8, vramMb: 1350, paramsM: 2.8 },
    };

    const p = profiles[method] ?? { f1: 0.8, oodF1: 0.65, latencyMs: 12, vramMb: 1900, paramsM: 4.5 };
    const seedOffset = ((request.seed % 5) - 2) * 0.002;

    return {
      status: "succeeded",
      artifactPath: `${request.worktreePath}/stub-${request.iterationId}.json`,
      metrics: {
        predictive: { f1: Number((p.f1 + seedOffset).toFixed(4)) },
        robustness: { oodF1: Number((p.oodF1 + seedOffset).toFixed(4)) },
        efficiency: { latencyMs: p.latencyMs },
        resource: { peakVramMb: p.vramMb },
        complexity: { paramsM: p.paramsM },
        training: { epochs: 5 },
        reliability: { stdF1: 0.008 },
      },
      cost: {
        computeSeconds: 2.5,
        estimatedComputeUsd: 0.0004,
      },
    };
  }

  async verifyResult(request: TargetVerificationRequest): Promise<TargetVerificationResult> {
    const method = String(request.config.method ?? "baseline");
    if (this.tamperVerifyMethods.has(method)) {
      return {
        verified: false,
        verificationStatus: "rejected_tamper",
        findings: [`Independent eval detected split/protocol mismatch for "${method}".`],
      };
    }

    return {
      verified: true,
      verificationStatus: "verified",
      findings: ["Protocol hash matched; held-out stub verification passed."],
      verifiedMetrics: request.reportedMetrics,
    };
  }
}
