import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  DynamicSwarmOrchestrator,
  ResearchBrain,
  ResearchObjectiveSchema,
  TirionWorker,
} from "../src/index.js";

/**
 * Offline demo of Phase 3.5's Dynamic DAG Agent Swarm Orchestrator.
 * Demonstrates:
 * - Cycle 1: Orchestrator invents 4 unique roles, runs 2 in parallel, hands off results
 *   into a Tirion coding specialist, then into a Major P&C Critic.
 * - Cycle 2: Reads Cycle 1's outputs, spawns a completely different specialist team,
 *   and escalates a major trade-off via DecisionRequest.
 */
async function main(): Promise<void> {
  const outDir = join(process.cwd(), "tmp", "dry-run-swarm");
  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(outDir, { recursive: true });

  const objective = ResearchObjectiveSchema.parse({
    id: "obj-swarm-demo",
    title: "Improve Model Generalization & Investigate Training Failure",
    description:
      "Autonomously spawn specialist agents to diagnose representation issues, search cross-domain ideas, propose improvements, and surface major pros & cons.",
    primaryMetrics: [
      { key: "robustness.oodF1", label: "Unseen-Domain F1", direction: "maximize", weight: 2 },
    ],
    secondaryMetrics: [],
    budget: { maxIterations: 12, maxWallClockMinutes: 120, maxRetriesPerIssue: 2 },
    createdAt: new Date().toISOString(),
  });

  let planCalls = 0;
  const brain = new ResearchBrain({
    transport: async (req) => {
      if (req.prompt.includes("<lifecycle_controls>")) {
        planCalls += 1;
        if (planCalls === 1) {
          return {
            exitCode: 0,
            text: JSON.stringify({
              cycle: 1,
              reasoningSummary:
                "Start by diagnosing the root cause in parallel with cross-domain literature scanning, then draft a minimal patch and run a P&C critique.",
              prosAndCons: {
                pros: ["Parallel investigation cuts wait time", "Evidence precedes code changes"],
                cons: ["Extra critique step uses one more turn"],
                risks: ["Draft patch may expose secondary trade-offs"],
              },
              agents: [
                {
                  id: "leak-auditor",
                  role: "Spurious Feature & Shortcut Auditor",
                  objective: "Identify whether model memorizes environment identity instead of signal",
                  backend: "omega-claude",
                  mode: "ask",
                  taskPrompt: "Inspect feature separability and shortcut correlations across seen vs unseen groups.",
                  successCriteria: ["Report top shortcut hypothesis and supporting signal"],
                  expectedOutputKind: "diagnosis",
                  dependsOn: [],
                  inputArtifacts: [],
                  requiresWorktree: false,
                  timeoutSeconds: 120,
                  rationale: "Diagnose root cause before jumping to interventions.",
                },
                {
                  id: "cross-domain-scout",
                  role: "Cross-Domain Invariance Researcher",
                  objective: "Find transferable principles from causal/domain-adaptation literature",
                  backend: "omega-claude",
                  mode: "ask",
                  taskPrompt: "Search beyond the immediate domain for invariant representation techniques and assumptions.",
                  successCriteria: ["Shortlist 2 transferable techniques with failure modes"],
                  expectedOutputKind: "cross_domain_proposal",
                  dependsOn: [],
                  inputArtifacts: [],
                  requiresWorktree: false,
                  timeoutSeconds: 120,
                  rationale: "Runs in parallel with diagnosis to widen solution space.",
                },
                {
                  id: "ablation-coder",
                  role: "Minimal Experiment Engineer",
                  objective: "Turn audit + literature findings into a clean single-change ablation spec",
                  backend: "tirion-gpt",
                  mode: "plan",
                  taskPrompt: "Draft the minimal controlled code change combining the top validated insight.",
                  successCriteria: ["Single-variable ablation plan with rollback steps"],
                  expectedOutputKind: "experiment_spec",
                  dependsOn: ["leak-auditor", "cross-domain-scout"],
                  inputArtifacts: [],
                  requiresWorktree: false,
                  timeoutSeconds: 120,
                  rationale: "Waits for both upstream agents so implementation reflects real evidence.",
                },
                {
                  id: "pc-critic",
                  role: "Major Pros & Cons Critic",
                  objective: "Stress-test the proposed change for hidden regressions and assumption breaks",
                  backend: "omega-claude",
                  mode: "ask",
                  taskPrompt: "Critique the experiment spec: when could removing domain cues hurt real predictive accuracy?",
                  successCriteria: ["Balanced pros/cons and falsifiable kill criteria"],
                  expectedOutputKind: "critique",
                  dependsOn: ["ablation-coder"],
                  inputArtifacts: [],
                  requiresWorktree: false,
                  timeoutSeconds: 120,
                  rationale: "Guard against blind method stacking.",
                },
              ],
            }),
            inputTokens: 420,
            outputTokens: 260,
            backend: "claude-code",
            rawStdout: "",
            stderr: "",
          };
        }

        return {
          exitCode: 0,
          text: JSON.stringify({
            cycle: 2,
            reasoningSummary:
              "Cycle 1 revealed a real trade-off between invariant features and predictive context — spawn a focused Decision Synthesis Analyst.",
            prosAndCons: {
              pros: ["Gives researcher clear options before major pivot"],
              cons: ["Pauses autonomous changes pending sign-off"],
              risks: ["Proceeding unilaterally could alter scientific objective"],
            },
            agents: [
              {
                id: "tradeoff-synth",
                role: "Decision & Trade-Off Synthesizer",
                objective: "Compare keeping predictive context vs enforcing strict invariance",
                backend: "omega-claude",
                mode: "ask",
                taskPrompt: "Synthesize Cycle 1 findings into two concrete options with clear pros, cons, and risks.",
                successCriteria: ["Actionable decision memo for researcher"],
                expectedOutputKind: "synthesis",
                dependsOn: [],
                inputArtifacts: [],
                requiresWorktree: false,
                timeoutSeconds: 120,
                rationale: "Prepare transparent HITL choice.",
              },
            ],
          }),
          inputTokens: 300,
          outputTokens: 160,
          backend: "claude-code",
          rawStdout: "",
          stderr: "",
        };
      }

      if (req.prompt.includes("Post-Cycle Review")) {
        if (req.prompt.includes('current="1"')) {
          return {
            exitCode: 0,
            text: JSON.stringify({
              action: "spawn_next_cycle",
              summary: "Shortcut leakage confirmed; invariance loss has a notable precision/recall trade-off.",
              verifiedFindings: ["Environment identity leaks into top embeddings"],
              openUncertainties: ["Whether strict invariance discards genuine task signal"],
              prosAndCons: {
                pros: ["Better unseen-group robustness"],
                cons: ["Possible drop on familiar groups"],
                risks: ["Requires human direction if objective shifts"],
              },
              nextFocus: "Synthesize major pros & cons into a researcher decision.",
            }),
            inputTokens: 250,
            outputTokens: 110,
            backend: "claude-code",
            rawStdout: "",
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          text: JSON.stringify({
            action: "request_human_decision",
            summary: "Ready for researcher call between strict invariance vs partial conditioning.",
            verifiedFindings: ["Both options cleanly scoped with falsifiable checks"],
            openUncertainties: ["Preferred balance between familiar and unseen groups"],
            prosAndCons: {
              pros: ["Transparent scientific control"],
              cons: ["Waits on user input"],
              risks: [],
            },
            decisionRequest: {
              reason: "major_direction_change",
              title: "Choose invariance strategy: strict vs soft conditioning?",
              summary: "Cycle 1 showed environment cues leak shortcuts but may still help edge cases.",
              options: [
                "Strict invariance (prioritize unseen groups)",
                "Soft regularization (balanced trade-off)",
                "Run controlled head-to-head ablation of both",
              ],
              recommendation: "Run controlled head-to-head ablation of both",
              impactIfDeferred: "State saved safely; ready to resume immediately after approval.",
            },
          }),
          inputTokens: 220,
          outputTokens: 120,
          backend: "claude-code",
          rawStdout: "",
          stderr: "",
        };
      }

      const id = /<role id="([^"]+)">/.exec(req.prompt)?.[1] ?? "specialist";
      return {
        exitCode: 0,
        text: JSON.stringify({
          summary: `Completed dynamic specialist task for "${id}"`,
          keyFindings: [`Evidence gathered by ${id}`],
          evidenceStatus: "verified",
          artifacts: [],
          uncertainties: ["Pending real ML dataset run in Phase 5"],
          recommendedNextSteps: [`Feed ${id} findings to downstream/orchestrator`],
          confidence: 0.86,
        }),
        inputTokens: 150,
        outputTokens: 60,
        backend: "claude-code",
        rawStdout: "",
        stderr: "",
      };
    },
  });

  const worker = new TirionWorker({
    executor: async (_cmd, args) => {
      const { writeFileSync } = await import("node:fs");
      const resultPath = args[args.indexOf("--result-file") + 1]!;
      const lastPath = args[args.indexOf("--output-last-message") + 1]!;
      writeFileSync(
        resultPath,
        JSON.stringify({
          usage: { input_tokens: 410, output_tokens: 95, cached_tokens: 200 },
          savings: { tokens_saved: 180 },
        }),
        "utf8",
      );
      writeFileSync(
        lastPath,
        JSON.stringify({
          summary: "Drafted single-change controlled ablation combining upstream findings",
          keyFindings: ["Isolates invariance penalty from optimizer settings"],
          evidenceStatus: "hypothesis",
          artifacts: ["ablation-plan.json"],
          uncertainties: ["Exact regularization coefficient needs sweep"],
          recommendedNextSteps: ["Critique assumptions before running"],
          confidence: 0.84,
        }),
        "utf8",
      );
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  });

  const orchestrator = new DynamicSwarmOrchestrator({
    rootDir: outDir,
    knowledgeDir: join(outDir, "knowledge"),
    stateDir: join(outDir, "state"),
    logPath: join(outDir, "runs", "night-shift.log"),
    objective,
    brain,
    worker,
    runId: "swarm-dry-run-001",
    echoLogs: true,
  });

  const summary = await orchestrator.run();
  console.log("\n=== Dynamic Swarm Dry-Run Summary ===");
  console.log(JSON.stringify(summary, null, 2));
}

void main();
