import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  EvolutionMatrix,
  HypothesisGraph,
  NightShiftLogger,
  ResearchJournal,
  compareReproducibilityContext,
  computeConfigHash,
  computeParetoFrontier,
  MatrixRowSchema,
  type MatrixRow,
  type MatrixRowInput,
  type ObjectiveMetricSpec,
} from "../src/index.js";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "project-hypo-test-"));
}

function makeMatrixRow(overrides: Partial<MatrixRowInput> = {}): MatrixRow {
  const config = overrides.config ?? { lr: 0.001, loss: "ce" };
  return MatrixRowSchema.parse({
    iterationId: "iter-1",
    objectiveId: "obj-demo",
    parentIterationId: null,
    timestamp: "2026-12-19T12:00:00.000Z",
    label: "baseline",
    configHash: computeConfigHash(config),
    config,
    gitCommit: "f0810c6",
    datasetVersion: "v1",
    splitHash: "split-abc",
    evalProtocolVersion: "proto-1",
    seed: 42,
    batchSize: 64,
    hardware: {
      device: "RTX 3050",
      vramMb: 6144,
      precision: "fp16",
    },
    cost: {
      computeSeconds: 120,
      estimatedComputeUsd: 0.02,
      llmInputTokens: 1000,
      llmOutputTokens: 300,
      llmTokensSaved: 400,
      estimatedLlmUsd: 0.01,
      modelUsed: "anthropic:claude-sonnet-5",
    },
    metrics: {
      predictive: { f1: 0.8 },
      efficiency: { latencyMs: 12 },
      complexity: { paramsM: 4.5 },
      training: { epochs: 10 },
      resource: { peakVramMb: 1800 },
      robustness: { oodF1: 0.62 },
      reliability: { stdF1: 0.01 },
      cost: { totalTokens: 1300 },
    },
    verificationStatus: "verified",
    ...overrides,
  });
}

describe("Project-Hypo Phase 1 knowledge layer", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = makeTempDir();
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("persists ResearchJournal entries across restarts and renders markdown", () => {
    const journalA = new ResearchJournal(tempDir);
    journalA.append({
      id: "j-001",
      timestamp: "2026-12-19T12:00:00.000Z",
      objectiveId: "obj-demo",
      question: "Does baseline converge cleanly?",
      hypothesis: "Standard CE loss reaches stable F1.",
      rationale: "Need verified baseline before ablations.",
      changes: ["Initial baseline config"],
      experimentSetup: "seed=42, batch=64",
      results: "f1=0.80, oodF1=0.62",
      interpretation: "Strong seen-domain score, noticeable OOD gap.",
      limitations: ["Single seed"],
      lessonsLearned: ["Check domain leakage next"],
      outcome: "success",
      evidenceStatus: "verified",
      decisionTaken: "Keep as baseline",
      nextDirection: "Inspect spurious features",
      relatedEntryIds: [],
      relatedHypothesisIds: ["h-obs-1"],
      matrixIterationId: "iter-1",
    });
    journalA.append({
      id: "j-002",
      timestamp: "2026-12-19T12:05:00.000Z",
      objectiveId: "obj-demo",
      question: "Does naive weight decay close OOD gap?",
      hypothesis: "Stronger L2 reduces memorization.",
      rationale: "Simple regularization check.",
      changes: ["weight_decay=0.1"],
      experimentSetup: "seed=42, batch=64",
      results: "f1=0.72, oodF1=0.60",
      interpretation: "Underfits without fixing OOD drop.",
      limitations: ["Only tested one decay value"],
      lessonsLearned: ["Need invariance rather than global shrinkage"],
      outcome: "failure",
      evidenceStatus: "verified",
      decisionTaken: "Reject high weight decay",
      relatedEntryIds: ["j-001"],
      relatedHypothesisIds: [],
    });

    assert.throws(() =>
      journalA.append({
        id: "j-001",
        timestamp: "2026-12-19T12:10:00.000Z",
        objectiveId: "obj-demo",
        question: "dup",
        hypothesis: "dup",
        rationale: "dup",
        changes: [],
        experimentSetup: "dup",
        results: "dup",
        interpretation: "dup",
        limitations: [],
        lessonsLearned: [],
        outcome: "observation",
        evidenceStatus: "assumption",
        decisionTaken: "dup",
        relatedEntryIds: [],
        relatedHypothesisIds: [],
      }),
    );

    const journalB = new ResearchJournal(tempDir);
    const all = journalB.readAll();
    assert.equal(all.length, 2);
    assert.equal(journalB.listByOutcome("failure").length, 1);
    assert.equal(journalB.listRelated("j-002")[0]?.id, "j-001");

    const markdown = readFileSync(journalB.getPaths().markdownPath, "utf8");
    assert.match(markdown, /Does naive weight decay close OOD gap\?/);
    assert.match(markdown, /Total entries: \*\*2\*\*/);
  });

  it("persists EvolutionMatrix rows, detects duplicates, and flags reproducibility mismatches", () => {
    const configA = { loss: "ce", lr: 0.001 };
    const configAReordered = { lr: 0.001, loss: "ce" };
    assert.equal(computeConfigHash(configA), computeConfigHash(configAReordered));

    const matrixA = new EvolutionMatrix(tempDir);
    const base = makeMatrixRow({ iterationId: "iter-1", config: configA });
    const otherHw = makeMatrixRow({
      iterationId: "iter-2",
      parentIterationId: "iter-1",
      config: { lr: 0.0005, loss: "coral" },
      batchSize: 32,
      hardware: { device: "CPU", precision: "fp32" },
      seed: 99,
      cost: {
        computeSeconds: 200,
        estimatedComputeUsd: 0.01,
        llmInputTokens: 500,
        llmOutputTokens: 200,
        llmTokensSaved: 150,
        estimatedLlmUsd: 0.005,
      },
    });
    matrixA.record(base);
    matrixA.record(otherHw);
    matrixA.close();

    const matrixB = new EvolutionMatrix(tempDir);
    const reloaded = matrixB.listAll("obj-demo");
    assert.equal(reloaded.length, 2);

    const dup = matrixB.findDuplicate(computeConfigHash(configAReordered), "split-abc", 42);
    assert.equal(dup?.iterationId, "iter-1");

    const missingDup = matrixB.findDuplicate(computeConfigHash(configAReordered), "split-abc", 7);
    assert.equal(missingDup, undefined);

    const mismatches = compareReproducibilityContext(base, otherHw);
    const fields = mismatches.map((m) => m.field);
    assert.ok(fields.includes("hardware.device"));
    assert.ok(fields.includes("hardware.precision"));
    assert.ok(fields.includes("batchSize"));
    assert.ok(fields.includes("seed"));

    const totals = matrixB.getTotalCost("obj-demo");
    assert.equal(totals.llmInputTokens, 1500);
    assert.equal(totals.llmTokensSaved, 550);
    matrixB.close();
  });

  it("tracks HypothesisGraph lineage and catches similar rejected ideas", () => {
    const graphA = new HypothesisGraph(tempDir);
    graphA.addNode({
      id: "obs-1",
      kind: "observation",
      title: "OOD performance drop",
      summary: "Accuracy drops significantly on unseen domains.",
      domain: "generalization",
      verdict: "open",
      evidenceStatus: "verified",
      tags: ["ood"],
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
      metadata: {},
    });
    graphA.addNode({
      id: "int-1",
      kind: "intervention",
      title: "Apply high weight decay regularization",
      summary: "Increase L2 weight decay penalty to stop overfitting on seen domains.",
      domain: "optimization",
      verdict: "open",
      evidenceStatus: "hypothesis",
      tags: ["regularization"],
      createdAt: "2026-12-19T12:01:00.000Z",
      updatedAt: "2026-12-19T12:01:00.000Z",
      metadata: {},
    });
    graphA.addEdge({
      from: "obs-1",
      to: "int-1",
      kind: "proposes",
      rationale: "Test simple regularization first.",
      createdAt: "2026-12-19T12:01:00.000Z",
    });
    graphA.updateVerdict("int-1", "rejected", "verified");

    const graphB = new HypothesisGraph(tempDir);
    const upstream = graphB.traceUpstream("int-1");
    assert.equal(upstream.length, 1);
    assert.equal(upstream[0]?.id, "obs-1");

    const similar = graphB.findSimilarRejected(
      "Apply high weight decay regularization penalty to stop overfitting on seen domains",
      0.5,
    );
    assert.equal(similar.length, 1);
    assert.equal(similar[0]?.node.id, "int-1");
    assert.ok(similar[0]!.similarity >= 0.8);
  });

  it("computes the exact Pareto frontier across maximize/minimize objectives", () => {
    const objectives: ObjectiveMetricSpec[] = [
      { key: "robustness.oodF1", label: "OOD F1", direction: "maximize", weight: 1 },
      { key: "efficiency.latencyMs", label: "Latency", direction: "minimize", weight: 1 },
    ];

    const baseline = makeMatrixRow({
      iterationId: "baseline",
      metrics: { robustness: { oodF1: 0.62 }, efficiency: { latencyMs: 12 } },
    });
    const dominated = makeMatrixRow({
      iterationId: "worse",
      metrics: { robustness: { oodF1: 0.6 }, efficiency: { latencyMs: 15 } },
    });
    const accurateSlow = makeMatrixRow({
      iterationId: "coral-large",
      metrics: { robustness: { oodF1: 0.78 }, efficiency: { latencyMs: 20 } },
    });
    const fastBalanced = makeMatrixRow({
      iterationId: "distilled-coral",
      metrics: { robustness: { oodF1: 0.74 }, efficiency: { latencyMs: 8 } },
    });
    const unverified = makeMatrixRow({
      iterationId: "unverified-best",
      verificationStatus: "pending",
      metrics: { robustness: { oodF1: 0.99 }, efficiency: { latencyMs: 1 } },
    });

    const result = computeParetoFrontier(
      [baseline, dominated, accurateSlow, fastBalanced, unverified],
      objectives,
      { requireVerified: true },
    );

    const frontierIds = result.frontier.map((r) => r.iterationId).sort();
    assert.deepEqual(frontierIds, ["coral-large", "distilled-coral"]);
    assert.deepEqual(
      result.dominated.map((d) => d.row.iterationId).sort(),
      ["baseline", "worse"],
    );
  });

  it("writes and parses structured NightShiftLogger events", () => {
    const logPath = join(tempDir, "runs", "night-shift.log");
    const logger = new NightShiftLogger({ logPath, runId: "ns-test-1" });

    logger.log({
      phase: "phase-1",
      agent: "omega-planner",
      severity: "milestone",
      event: "baseline_recorded",
      message: "Baseline verified on stub harness",
      durationMs: 1234,
      tokensUsed: 900,
      tokensSaved: 350,
      refs: { iterationId: "iter-1" },
    });

    const events = logger.readEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0]?.runId, "ns-test-1");
    assert.equal(events[0]?.tokensSaved, 350);
    assert.equal(events[0]?.refs.iterationId, "iter-1");
  });
});
