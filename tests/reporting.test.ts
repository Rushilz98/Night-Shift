import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  DecisionStore,
  EvolutionMatrix,
  HypothesisGraph,
  NightShiftLogger,
  ResearchJournal,
  SwarmCheckpointStore,
  computeConfigHash,
  generateMorningReports,
  loadMorningReportData,
  renderMorningReportHtml,
  renderMorningReportMarkdown,
} from "../src/index.js";

describe("Project-Hypo Phase 4 Morning Report and HITL CLI", () => {
  let runDir: string;

  beforeEach(() => {
    runDir = mkdtempSync(join(tmpdir(), "hypo-report-test-"));
  });

  afterEach(() => {
    rmSync(runDir, { recursive: true, force: true });
  });

  it("handles an empty run directory gracefully with honest empty states", () => {
    const data = loadMorningReportData(runDir);
    assert.equal(data.stats.status, "empty");
    assert.equal(data.stats.totalAgentsSpawned, 0);
    assert.equal(data.matrixRows.length, 0);

    const md = renderMorningReportMarkdown(data);
    assert.match(md, /No blocking decisions waiting/);
    assert.match(md, /No verified findings recorded yet/);

    const html = renderMorningReportHtml(data);
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /id="report-data"/);
  });

  it("renders swarm DAG, Pareto matrix, verified vs uncertain split, and escapes XSS safely", () => {
    const knowledgeDir = join(runDir, "knowledge");
    const stateDir = join(runDir, "state");
    const logPath = join(runDir, "runs", "night-shift.log");

    const xssTitle = 'Test <script>alert("xss")</script> & </script>';
    new DecisionStore(join(stateDir, "decisions.json")).add({
      id: "dec-1",
      createdAt: "2026-12-19T12:00:00.000Z",
      reason: "major_direction_change",
      title: xssTitle,
      summary: "Major trade-off between unseen robustness and latency.",
      options: ["Approve invariance", "Keep baseline"],
      recommendation: "Approve invariance",
      status: "pending",
    });

    const matrix = new EvolutionMatrix(knowledgeDir);
    matrix.record({
      iterationId: "iter-1",
      objectiveId: "obj-1",
      parentIterationId: null,
      timestamp: "2026-12-19T12:00:00.000Z",
      label: "baseline",
      configHash: computeConfigHash({ m: "base" }),
      config: { m: "base" },
      gitCommit: "abc",
      datasetVersion: "v1",
      splitHash: "s1",
      evalProtocolVersion: "p1",
      seed: 42,
      hardware: { device: "RTX 3050" },
      metrics: { robustness: { oodF1: 0.61 }, efficiency: { latencyMs: 11 } },
      verificationStatus: "verified",
    });
    matrix.record({
      iterationId: "iter-2",
      objectiveId: "obj-1",
      parentIterationId: "iter-1",
      timestamp: "2026-12-19T12:05:00.000Z",
      label: "coral",
      configHash: computeConfigHash({ m: "coral" }),
      config: { m: "coral" },
      gitCommit: "def",
      datasetVersion: "v1",
      splitHash: "s1",
      evalProtocolVersion: "p1",
      seed: 42,
      hardware: { device: "RTX 3050" },
      metrics: { robustness: { oodF1: 0.78 }, efficiency: { latencyMs: 9 } },
      verificationStatus: "verified",
    });
    matrix.close();

    new ResearchJournal(knowledgeDir).append({
      id: "j-1",
      timestamp: "2026-12-19T12:05:00.000Z",
      objectiveId: "obj-1",
      question: "Did CORAL beat baseline?",
      hypothesis: "Covariance alignment helps unseen domains.",
      rationale: "Cross-domain transfer.",
      changes: ["Added CORAL loss"],
      experimentSetup: "seed=42",
      results: "oodF1=0.78",
      interpretation: "CORAL dominated baseline on both primary objectives.",
      limitations: ["Single seed check"],
      lessonsLearned: ["Scale to 3 seeds next"],
      outcome: "success",
      evidenceStatus: "verified",
      decisionTaken: "Keep on frontier",
      relatedEntryIds: [],
      relatedHypothesisIds: [],
    });

    new HypothesisGraph(knowledgeDir).addNode({
      id: "h-rej",
      kind: "intervention",
      title: "High L2 penalty",
      summary: "Underfit both seen and unseen domains.",
      domain: "optimization",
      verdict: "rejected",
      evidenceStatus: "verified",
      tags: [],
      createdAt: "2026-12-19T12:06:00.000Z",
      updatedAt: "2026-12-19T12:06:00.000Z",
      metadata: {},
    });

    new SwarmCheckpointStore(join(stateDir, "swarm-checkpoint.json")).save({
      version: 1,
      runId: "ns-report-1",
      objectiveId: "obj-1",
      status: "paused_decision",
      limits: { maxCycles: 5, maxAgentsPerCycle: 6, maxConcurrency: 3, maxUpstreamContextChars: 6000 },
      currentCycle: 1,
      cycles: [
        {
          cycle: 1,
          plan: {
            cycle: 1,
            reasoningSummary: "Parallel root checks followed by synthesis.",
            prosAndCons: { pros: ["fast"], cons: [], risks: [] },
            agents: [
              {
                id: "scout-a",
                role: "Code Scout",
                objective: "Inspect repo",
                backend: "tirion-gpt",
                mode: "ask",
                taskPrompt: "Read src/ safely",
                successCriteria: ["map files"],
                expectedOutputKind: "research_note",
                dependsOn: [],
                inputArtifacts: [],
                requiresWorktree: false,
                timeoutSeconds: 60,
                rationale: "grounding",
              },
              {
                id: "synth-b",
                role: "Trade-Off Critic",
                objective: "Synthesize",
                backend: "omega-claude",
                mode: "ask",
                taskPrompt: "Weigh pros and cons",
                successCriteria: ["recommendation"],
                expectedOutputKind: "critique",
                dependsOn: ["scout-a"],
                inputArtifacts: [],
                requiresWorktree: false,
                timeoutSeconds: 60,
                rationale: "decision prep",
              },
            ],
          },
          agentStatuses: { "scout-a": "succeeded", "synth-b": "succeeded" },
          agentResults: {
            "scout-a": {
              agentId: "scout-a",
              role: "Code Scout",
              backend: "tirion-gpt",
              status: "succeeded",
              summary: "Mapped 12 modules",
              keyFindings: ["Module boundaries clean"],
              evidenceStatus: "verified",
              artifacts: [],
              changedFiles: [],
              uncertainties: [],
              recommendedNextSteps: [],
              confidence: 0.9,
              durationMs: 1500,
              tokensUsed: 12000,
              tokensSaved: 3000,
              upstreamIds: [],
              startedAt: "2026-12-19T12:00:00.000Z",
              finishedAt: "2026-12-19T12:00:01.500Z",
            },
          },
          reflection: {
            action: "request_human_decision",
            summary: "Ready for approval",
            verifiedFindings: ["Module boundaries clean"],
            openUncertainties: ["Single seed only"],
            prosAndCons: { pros: ["Strong OOD gain"], cons: ["Extra step"], risks: [] },
            revokeAgentIds: ["old-probe"],
          },
          completedAt: "2026-12-19T12:00:03.000Z",
        },
      ],
      totalTokensUsed: 12000,
      totalTokensSaved: 3000,
      pendingDecisionIds: ["dec-1"],
      startedAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:03.000Z",
    });

    new NightShiftLogger({ logPath, runId: "ns-report-1" }).log({
      phase: "swarm",
      agent: "scout-a",
      severity: "milestone",
      event: "done",
      message: "Completed cleanly",
      tokensUsed: 12000,
      tokensSaved: 3000,
      refs: {},
    });

    const outDir = join(runDir, "reports");
    const paths = generateMorningReports(runDir, outDir);
    assert.ok(existsSync(paths.markdownPath));
    assert.ok(existsSync(paths.htmlPath));

    const md = readFileSync(paths.markdownPath, "utf8");
    assert.match(md, /Code Scout/);
    assert.match(md, /Pareto/);
    assert.match(md, /old-probe/);
    assert.match(md, /High L2 penalty/);
    assert.match(md, /Single seed check/);

    const html = readFileSync(paths.htmlPath, "utf8");
    // Ensure script-breaking XSS payload is escaped in embedded JSON and never raw in HTML.
    assert.ok(!html.includes('<script>alert("xss")</script>'));
    assert.ok(html.includes("\\u003cscript\\u003ealert"));
    assert.match(html, /Agent Swarm DAG/);
    assert.match(html, /Pareto &amp; Matrix/);
  });
});
