import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EvolutionMatrix,
  HypothesisGraph,
  NightShiftLogger,
  ResearchJournal,
  compareReproducibilityContext,
  computeConfigHash,
  computeParetoFrontier,
} from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "hypo-smoke-"));

try {
  const logger = new NightShiftLogger({
    logPath: join(dir, "night-shift.log"),
    runId: "smoke-001",
    echoToConsole: true,
  });

  logger.log({
    phase: "smoke",
    agent: "system",
    severity: "info",
    event: "start",
    message: "Starting Phase 1 knowledge-layer smoke test",
    refs: {},
  });

  const journal = new ResearchJournal(dir);
  journal.append({
    id: "j-smoke-1",
    timestamp: new Date().toISOString(),
    objectiveId: "obj-smoke",
    question: "Does persistent reload keep all records intact?",
    hypothesis: "JSONL + SQLite + JSON DAG reload cleanly.",
    rationale: "Validate crash resilience foundation.",
    changes: ["Created baseline records"],
    experimentSetup: "synthetic smoke test",
    results: "3 stores written",
    interpretation: "Ready to verify reload.",
    limitations: ["Synthetic metrics only"],
    lessonsLearned: ["Keep schemas strict via Zod"],
    outcome: "success",
    evidenceStatus: "verified",
    decisionTaken: "Proceed to reload verification",
    relatedEntryIds: [],
    relatedHypothesisIds: ["h-smoke-1"],
    matrixIterationId: "iter-a",
  });

  const matrix = new EvolutionMatrix(dir);
  const rowA = matrix.record({
    iterationId: "iter-a",
    objectiveId: "obj-smoke",
    parentIterationId: null,
    timestamp: "2026-12-19T12:00:00.000Z",
    label: "baseline",
    configHash: computeConfigHash({ method: "baseline" }),
    config: { method: "baseline" },
    gitCommit: "smoke",
    datasetVersion: "stub-v1",
    splitHash: "hash-1",
    evalProtocolVersion: "proto-1",
    seed: 42,
    batchSize: 32,
    hardware: { device: "RTX 3050", vramMb: 6144, precision: "fp16" },
    cost: { computeSeconds: 60, llmInputTokens: 500, llmOutputTokens: 200, llmTokensSaved: 100 },
    metrics: { robustness: { oodF1: 0.65 }, efficiency: { latencyMs: 14 } },
    verificationStatus: "verified",
  });
  const rowB = matrix.record({
    iterationId: "iter-b",
    objectiveId: "obj-smoke",
    parentIterationId: "iter-a",
    timestamp: "2026-12-19T12:05:00.000Z",
    label: "transfer-candidate",
    configHash: computeConfigHash({ method: "coral" }),
    config: { method: "coral" },
    gitCommit: "smoke",
    datasetVersion: "stub-v1",
    splitHash: "hash-1",
    evalProtocolVersion: "proto-1",
    seed: 42,
    batchSize: 64,
    hardware: { device: "RTX 3050", vramMb: 6144, precision: "fp16" },
    cost: { computeSeconds: 90, llmInputTokens: 800, llmOutputTokens: 250, llmTokensSaved: 300 },
    metrics: { robustness: { oodF1: 0.79 }, efficiency: { latencyMs: 10 } },
    verificationStatus: "verified",
  });
  matrix.close();

  const graph = new HypothesisGraph(dir);
  graph.addNode({
    id: "h-smoke-1",
    kind: "intervention",
    title: "High dropout on embedding layer",
    summary: "Increase dropout rate to 0.7 to prevent spurious feature memorization.",
    domain: "regularization",
    verdict: "rejected",
    evidenceStatus: "verified",
    tags: ["dropout"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    metadata: {},
  });

  // Simulate fresh process reload
  const reloadedMatrix = new EvolutionMatrix(dir);
  const allRows = reloadedMatrix.listAll("obj-smoke");
  const pareto = computeParetoFrontier(
    allRows,
    [
      { key: "robustness.oodF1", label: "OOD F1", direction: "maximize", weight: 1 },
      { key: "efficiency.latencyMs", label: "Latency", direction: "minimize", weight: 1 },
    ],
    { requireVerified: true },
  );
  const mismatches = compareReproducibilityContext(rowA, rowB);
  const rejectedHit = new HypothesisGraph(dir).findSimilarRejected(
    "Increase dropout rate to 0.7 on embedding layer to stop memorization",
    0.45,
  );
  reloadedMatrix.close();

  logger.log({
    phase: "smoke",
    agent: "verifier",
    severity: "milestone",
    event: "complete",
    message: `Reloaded ${allRows.length} rows; frontier=[${pareto.frontier.map((r) => r.iterationId).join(",")}]; mismatches=${mismatches.length}; rejectedWarnings=${rejectedHit.length}`,
    refs: {},
  });

  console.log("\n--- Rendered journal.md preview ---");
  console.log(readFileSync(journal.getPaths().markdownPath, "utf8").slice(0, 400));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
