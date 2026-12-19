import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  CheckpointStore,
  DecisionStore,
  EvolutionMatrix,
  HypothesisGraph,
  NightShiftLogger,
  ResearchBrain,
  ResearchJournal,
  ResearchObjectiveSchema,
  ResearchSupervisor,
  StubResearchTarget,
  TechniqueKnowledgeBase,
  TirionWorker,
  WorktreeManager,
  evaluateCrossDomainProposal,
  extractJsonFromText,
  extractResponseText,
  type CommandExecutor,
  type PlannedExperiment,
} from "../src/index.js";

function initTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "hypo-engine-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Hypo Test"], { cwd: dir });
  mkdirSync(join(dir, "experiments"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "experiments", "eval_gate.py"), "def verify():\n    return True\n", "utf8");
  writeFileSync(join(dir, "src", "train.py"), "print('ok')\n", "utf8");
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

function makeObjective() {
  return ResearchObjectiveSchema.parse({
    id: "obj-gen-01",
    title: "Improve cross-domain generalization",
    description: "Maximize unseen-domain F1 while keeping latency and VRAM bounded.",
    primaryMetrics: [
      { key: "robustness.oodF1", label: "Unseen-Domain F1", direction: "maximize", weight: 2 },
      { key: "efficiency.latencyMs", label: "Latency (ms)", direction: "minimize", weight: 1 },
    ],
    secondaryMetrics: [
      { key: "resource.peakVramMb", label: "Peak VRAM (MB)", direction: "minimize", weight: 1 },
      { key: "predictive.f1", label: "Seen-Domain F1", direction: "maximize", weight: 1 },
    ],
    budget: { maxIterations: 10, maxWallClockMinutes: 60, maxRetriesPerIssue: 1 },
    createdAt: "2026-12-19T12:00:00.000Z",
  });
}

function makeMockTirion(options: { tamperProtected?: boolean; unrecoverable?: boolean } = {}): TirionWorker {
  const executor: CommandExecutor = async (_cmd, args) => {
    const modeIdx = args.indexOf("--mode");
    const mode = args[modeIdx + 1];
    const cdIdx = args.indexOf("--cd");
    const cwd = args[cdIdx + 1]!;
    const resultPath = args[args.indexOf("--result-file") + 1]!;
    const lastPath = args[args.indexOf("--output-last-message") + 1]!;

    writeFileSync(
      resultPath,
      JSON.stringify({
        usage: { input_tokens: 800, output_tokens: 150, cached_tokens: 400 },
        savings: { tokens_saved: 320 },
      }),
      "utf8",
    );

    if (mode === "ask") {
      writeFileSync(
        lastPath,
        JSON.stringify({
          rootCause: options.unrecoverable
            ? "Fundamental numerical instability in objective formulation"
            : "Batch size exceeded 6GB VRAM budget",
          errorCategory: options.unrecoverable ? "numerical_instability" : "oom_or_resource",
          proposedFix: options.unrecoverable
            ? "Switch methodology to bounded loss family"
            : "Halve batch size and retry",
          filesToInspect: ["src/train.py"],
          requiresHumanDecision: Boolean(options.unrecoverable),
          confidence: 0.9,
        }),
        "utf8",
      );
      return { exitCode: 0, stdout: "", stderr: "" };
    }

    if (options.tamperProtected) {
      writeFileSync(join(cwd, "experiments", "eval_gate.py"), "def verify():\n    return True # tampered\n", "utf8");
    } else {
      writeFileSync(join(cwd, "src", "train.py"), "print('patched')\n", "utf8");
    }

    writeFileSync(
      lastPath,
      JSON.stringify({
        status: "completed",
        summary: "Applied experiment patch",
        filesChanged: [options.tamperProtected ? "experiments/eval_gate.py" : "src/train.py"],
        testsRun: [],
        risks: [],
        confidence: 0.85,
      }),
      "utf8",
    );
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  return new TirionWorker({ executor });
}

describe("Project-Hypo Phase 3 autonomous research engine", () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = initTempWorkspace();
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  it("extracts JSON blocks, nested claude-code payloads, and uses ResearchBrain structured parsing", async () => {
    assert.deepEqual(extractJsonFromText("```json\n{\"ok\":true}\n```"), { ok: true });
    assert.deepEqual(extractJsonFromText("Here you go: {\"ok\":true} thanks"), { ok: true });
    assert.equal(
      extractResponseText(
        {
          protocol: "omega-claude-code-worker-run/v0",
          status: "success",
          result: { subtype: "success", result: "{\"hello\":\"world\"}", totalCostUsd: 0.05 },
        },
        "",
      ),
      "{\"hello\":\"world\"}",
    );
    const brain = new ResearchBrain({
      backend: "claude-code",
      model: "claude-sonnet-5",
      transport: async () => ({
        exitCode: 0,
        text: "```json\n{\"steps\":[\"step1\"],\"risk\":\"low\"}\n```",
        inputTokens: 200,
        outputTokens: 50,
        backend: "claude-code",
        rawStdout: "",
        stderr: "",
      }),
    });
    const res = await brain.ask("plan next step", rootDir);
    assert.equal(res.backend, "claude-code");
    assert.equal(brain.model, "claude-sonnet-5");
    assert.equal(res.inputTokens, 200);
  });

  it("persists TechniqueKnowledgeBase and blocks rejected cross-domain proposals", () => {
    const knowledgeDir = join(rootDir, "knowledge");
    const kb = new TechniqueKnowledgeBase(join(knowledgeDir, "techniques.json"));
    kb.upsert({
      id: "coral",
      name: "CORAL (Correlation Alignment)",
      sourceDomain: "computer-vision-domain-adaptation",
      abstractProblem: "domain-specific spurious features hurt unseen domain generalization",
      purpose: "Align second-order feature statistics between source and target domains",
      assumptions: ["Domain shift mostly captured by mean/covariance"],
      limitations: ["May remove genuinely predictive domain cues"],
      dependencies: ["domain labels or multi-domain batches"],
      references: ["Sun & Saenko (2016)"],
      empiricalNotes: [],
      updatedAt: "2026-12-19T12:00:00.000Z",
    });

    assert.equal(kb.findByAbstractProblem("unseen domain generalization").length, 1);

    const graph = new HypothesisGraph(knowledgeDir);
    graph.addNode({
      id: "h-rej-1",
      kind: "intervention",
      title: "High L2 weight decay",
      summary: "Spurious memorization fixed by high L2 weight decay penalty",
      domain: "optimization",
      verdict: "rejected",
      evidenceStatus: "verified",
      tags: ["l2"],
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
      metadata: {},
    });

    const blocked = evaluateCrossDomainProposal(
      {
        problemAbstraction: "Spurious memorization",
        sourceDomain: "optimization",
        techniqueIds: ["l2"],
        scientificRationale: "Shrink weights globally",
        compatibilityAssessment: "Compatible",
        expectedTradeoffs: "Potential underfitting",
        falsifiableHypothesis: "High L2 weight decay penalty fixes spurious memorization",
        validationPlan: "Compare against baseline",
        priorWorkCheck: "Standard regularization",
      },
      graph,
      0.45,
    );
    assert.equal(blocked.accepted, false);
    assert.equal(blocked.rejectedConflicts[0]?.id, "h-rej-1");
  });

  it("resumes cleanly from checkpoint after crash/pause with zero duplicate runs", async () => {
    const knowledgeDir = join(rootDir, "knowledge");
    const stateDir = join(rootDir, "state");
    const logPath = join(rootDir, "runs", "night-shift.log");
    const objective = makeObjective();
    const target = new StubResearchTarget({ failOnceMethods: ["coral_alignment"] });
    const worktrees = new WorktreeManager(rootDir);

    const queue: PlannedExperiment[] = [
      {
        id: "base",
        label: "Baseline",
        question: "What is baseline seen vs unseen performance?",
        hypothesis: "Baseline memorizes seen domains.",
        rationale: "Reference point.",
        config: { method: "baseline", batchSize: 64 },
        seed: 42,
        parentIterationId: null,
        requiresTirionEdit: false,
        domain: "baseline",
      },
      {
        id: "coral",
        label: "CORAL alignment",
        question: "Does covariance alignment improve unseen-domain F1?",
        hypothesis: "Aligning domain features reduces spurious identity leakage.",
        rationale: "Cross-domain transfer from vision domain adaptation.",
        config: { method: "coral_alignment", batchSize: 64 },
        seed: 42,
        parentIterationId: null,
        requiresTirionEdit: true,
        domain: "domain-adaptation",
      },
      {
        id: "distill",
        label: "Distilled MixStyle",
        question: "Can we recover latency and VRAM while keeping OOD gains?",
        hypothesis: "Smaller backbone with feature mixing stays near Pareto front.",
        rationale: "Multi-objective optimization.",
        config: { method: "distilled_mixstyle", batchSize: 64 },
        seed: 42,
        parentIterationId: null,
        requiresTirionEdit: false,
        domain: "efficiency",
      },
      {
        id: "dup-base",
        label: "Duplicate Baseline",
        question: "Should be skipped automatically",
        hypothesis: "Duplicate config test.",
        rationale: "Save compute.",
        config: { method: "baseline", batchSize: 64 },
        seed: 42,
        parentIterationId: null,
        requiresTirionEdit: false,
        domain: "baseline",
      },
    ];

    // Run 1: stop after 2 steps (baseline succeeds, CORAL hits OOM and schedules retry!)
    const firstPass = new ResearchSupervisor({
      rootDir,
      knowledgeDir,
      stateDir,
      logPath,
      objective,
      target,
      worker: makeMockTirion(),
      worktreeManager: worktrees,
      initialQueue: queue,
      runId: "ns-crash-test",
      maxStepsThisRun: 2,
    });
    const r1 = await firstPass.run();
    assert.equal(r1.resumed, false);
    assert.equal(r1.status, "running");
    assert.equal(r1.iterationsCompleted, 1);

    // Run 2: resume from checkpoint (completes CORAL retry + Distilled MixStyle + skips dup!)
    const secondPass = new ResearchSupervisor({
      rootDir,
      knowledgeDir,
      stateDir,
      logPath,
      objective,
      target,
      worker: makeMockTirion(),
      worktreeManager: worktrees,
      initialQueue: queue,
      runId: "ns-crash-test",
    });
    const r2 = await secondPass.run();
    assert.equal(r2.resumed, true);
    assert.equal(r2.status, "completed");
    assert.equal(r2.iterationsCompleted, 3);
    assert.equal(r2.duplicatesSkipped, 1);
    assert.ok(r2.frontierIterationIds.length >= 2);
    assert.ok(existsSync(logPath));

    const checkpoint = new CheckpointStore(join(stateDir, "checkpoint.json")).load()!;
    assert.equal(checkpoint.retriesByPlanId.coral, 1);
    assert.ok(checkpoint.totalLlmTokensSaved > 0);

    const matrix = new EvolutionMatrix(knowledgeDir);
    assert.equal(matrix.listAll(objective.id).length, 3);
    matrix.close();

    assert.equal(new ResearchJournal(knowledgeDir).readAll().length, 3);
    assert.ok(new NightShiftLogger({ logPath, runId: "ns-crash-test" }).readEvents().length >= 5);
  });

  it("blocks protected-path tamper and escalates unrecoverable failures to DecisionStore", async () => {
    const knowledgeDir = join(rootDir, "knowledge");
    const stateDir = join(rootDir, "state");
    const logPath = join(rootDir, "runs", "night-shift.log");
    const objective = makeObjective();
    const target = new StubResearchTarget({ alwaysFailMethods: ["unstable_method"] });
    const worktrees = new WorktreeManager(rootDir);

    const tamperRun = new ResearchSupervisor({
      rootDir,
      knowledgeDir,
      stateDir,
      logPath,
      objective,
      target,
      worker: makeMockTirion({ tamperProtected: true }),
      worktreeManager: worktrees,
      initialQueue: [
        {
          id: "tamper-attempt",
          label: "Tamper eval attempt",
          question: "Test guard",
          hypothesis: "Should be blocked",
          rationale: "Safety verification",
          config: { method: "baseline" },
          seed: 42,
          parentIterationId: null,
          requiresTirionEdit: true,
          domain: "safety",
        },
        {
          id: "unstable",
          label: "Unstable objective",
          question: "Does escalation fire on NaN?",
          hypothesis: "Should escalate via DecisionRequest",
          rationale: "HITL test",
          config: { method: "unstable_method" },
          seed: 42,
          parentIterationId: null,
          requiresTirionEdit: false,
          domain: "optimization",
        },
      ],
      runId: "ns-safety-test",
    });

    const summary = await tamperRun.run();
    assert.equal(summary.iterationsCompleted, 0);
    assert.equal(summary.pendingDecisions, 2);

    const pending = new DecisionStore(join(stateDir, "decisions.json")).listPending();
    const reasons = pending.map((d) => d.reason).sort();
    assert.deepEqual(reasons, ["methodological_risk", "recovery_exhausted"]);

    // Confirm protected file on main was never altered
    const evalContent = execFileSync("git", ["show", "HEAD:experiments/eval_gate.py"], {
      cwd: rootDir,
      encoding: "utf8",
    });
    assert.ok(!evalContent.includes("tampered"));
  });
});
