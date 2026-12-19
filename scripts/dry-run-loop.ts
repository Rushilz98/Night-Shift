import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ResearchObjectiveSchema,
  ResearchSupervisor,
  StubResearchTarget,
  TechniqueKnowledgeBase,
  TirionWorker,
  type CommandExecutor,
  type PlannedExperiment,
} from "../src/index.js";

/**
 * Deterministic offline dry-run of Project-Hypo's Phase 3 autonomous research loop.
 * Populates `tmp/dry-run/` with Journal, Evolution Matrix, Hypothesis Graph,
 * Technique KB, DecisionRequests, Checkpoint, and `night-shift.log`.
 */
async function main(): Promise<void> {
  const outDir = join(process.cwd(), "tmp", "dry-run");
  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(outDir, { recursive: true });

  const knowledgeDir = join(outDir, "knowledge");
  const stateDir = join(outDir, "state");
  const logPath = join(outDir, "runs", "night-shift.log");

  const kb = new TechniqueKnowledgeBase(join(knowledgeDir, "techniques.json"));
  kb.upsert({
    id: "coral",
    name: "CORAL (Correlation Alignment)",
    sourceDomain: "computer-vision-domain-adaptation",
    abstractProblem: "domain-specific spurious information impairs unseen-domain generalization",
    purpose: "Align covariance statistics across domains to learn invariant representations",
    assumptions: ["Domain shift reflected in second-order feature statistics"],
    limitations: ["Can discard predictive domain cues when domain label carries signal"],
    dependencies: ["multi-domain training batches"],
    references: ["Sun & Saenko (2016)"],
    empiricalNotes: [],
    updatedAt: new Date().toISOString(),
  });
  kb.upsert({
    id: "mixstyle",
    name: "MixStyle",
    sourceDomain: "image-style-generalization",
    abstractProblem: "overfitting to domain style statistics on limited seen domains",
    purpose: "Mix instance-level feature statistics during training for lightweight domain generalization",
    assumptions: ["Lower-layer statistics correlate with domain identity"],
    limitations: ["Needs careful tuning on discrete/text embeddings"],
    dependencies: ["feature normalization layers"],
    references: ["Zhou et al. (2021)"],
    empiricalNotes: [],
    updatedAt: new Date().toISOString(),
  });

  const objective = ResearchObjectiveSchema.parse({
    id: "obj-dry-run",
    title: "Cross-Domain Generalization (Offline Dry-Run)",
    description: "Demonstrate full autonomous loop: baseline -> failure recovery -> cross-domain transfer -> rejection -> Pareto frontier -> escalation.",
    primaryMetrics: [
      { key: "robustness.oodF1", label: "Unseen-Domain F1", direction: "maximize", weight: 2 },
      { key: "efficiency.latencyMs", label: "Latency (ms)", direction: "minimize", weight: 1 },
    ],
    secondaryMetrics: [
      { key: "resource.peakVramMb", label: "Peak VRAM (MB)", direction: "minimize", weight: 1 },
      { key: "predictive.f1", label: "Seen-Domain F1", direction: "maximize", weight: 1 },
      { key: "complexity.paramsM", label: "Params (M)", direction: "minimize", weight: 0.5 },
    ],
    budget: { maxIterations: 10, maxWallClockMinutes: 60, maxRetriesPerIssue: 1 },
    createdAt: new Date().toISOString(),
  });

  const mockExecutor: CommandExecutor = async (_cmd, args) => {
    const mode = args[args.indexOf("--mode") + 1];
    const resultPath = args[args.indexOf("--result-file") + 1]!;
    const lastPath = args[args.indexOf("--output-last-message") + 1]!;
    writeFileSync(
      resultPath,
      JSON.stringify({
        usage: { input_tokens: 950, output_tokens: 180, cached_tokens: 420 },
        savings: { tokens_saved: 380 },
      }),
      "utf8",
    );
    if (mode === "ask") {
      writeFileSync(
        lastPath,
        JSON.stringify({
          rootCause: "Batch size 64 exceeded 6 GB VRAM headroom during covariance alignment.",
          errorCategory: "oom_or_resource",
          proposedFix: "Halve batch size to 32 and re-run without altering objective.",
          filesToInspect: ["experiments/train.py"],
          requiresHumanDecision: false,
          confidence: 0.91,
        }),
        "utf8",
      );
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    writeFileSync(
      lastPath,
      JSON.stringify({
        status: "completed",
        summary: "Added CORAL alignment loss term (dry-run mock).",
        filesChanged: [],
        testsRun: [],
        risks: ["May increase peak VRAM slightly"],
        confidence: 0.87,
      }),
      "utf8",
    );
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const queue: PlannedExperiment[] = [
    {
      id: "baseline",
      label: "Baseline Classifier",
      question: "What is the baseline seen vs unseen domain gap?",
      hypothesis: "Standard ERM achieves strong seen F1 but drops on unseen domains.",
      rationale: "Establish verified reference run before interventions.",
      config: { method: "baseline", batchSize: 64 },
      seed: 42,
      parentIterationId: null,
      requiresTirionEdit: false,
      domain: "baseline",
    },
    {
      id: "high-wd",
      label: "High Weight Decay (Ablation)",
      question: "Does stronger L2 shrinkage close the unseen-domain gap?",
      hypothesis: "Higher weight decay prevents memorization of domain cues.",
      rationale: "Test simplest regularization baseline first.",
      config: { method: "high_weight_decay", batchSize: 64 },
      seed: 42,
      parentIterationId: null,
      requiresTirionEdit: false,
      domain: "regularization",
    },
    {
      id: "coral",
      label: "CORAL Covariance Alignment",
      question: "Does cross-domain CORAL alignment improve unseen-domain F1?",
      hypothesis: "Aligning second-order feature statistics reduces domain-identity leakage.",
      rationale: "Transferred from computer vision domain adaptation (Sun & Saenko 2016).",
      config: { method: "coral_alignment", batchSize: 64 },
      seed: 42,
      parentIterationId: null,
      requiresTirionEdit: false,
      crossDomainTechniqueId: "coral",
      domain: "domain-adaptation",
    },
    {
      id: "mixstyle",
      label: "Distilled MixStyle",
      question: "Can MixStyle on a smaller backbone improve latency and VRAM while keeping OOD gains?",
      hypothesis: "Feature-statistic mixing preserves generalization at lower compute cost.",
      rationale: "Multi-objective follow-up addressing secondary VRAM/latency trade-offs.",
      config: { method: "distilled_mixstyle", batchSize: 64 },
      seed: 42,
      parentIterationId: null,
      requiresTirionEdit: false,
      crossDomainTechniqueId: "mixstyle",
      domain: "efficiency",
    },
  ];

  const supervisor = new ResearchSupervisor({
    rootDir: outDir,
    knowledgeDir,
    stateDir,
    logPath,
    objective,
    target: new StubResearchTarget({ failOnceMethods: ["coral_alignment"] }),
    worker: new TirionWorker({ executor: mockExecutor }),
    initialQueue: queue,
    runId: "dry-run-001",
    echoLogs: true,
  });

  const summary = await supervisor.run();
  console.log("\n=== Dry-Run Summary ===");
  console.log(JSON.stringify(summary, null, 2));
}

void main();
