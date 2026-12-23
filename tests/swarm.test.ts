import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  DecisionStore,
  DynamicSwarmOrchestrator,
  NightShiftLogger,
  ResearchBrain,
  ResearchObjectiveSchema,
  SwarmCheckpointStore,
  SwarmDagExecutor,
  SwarmLimitsSchema,
  TirionWorker,
  WorktreeManager,
  validateSwarmDag,
  type CommandExecutor,
  type SwarmCycleRecord,
  type SwarmPlan,
} from "../src/index.js";

function initTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "hypo-swarm-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Hypo Test"], { cwd: dir });
  mkdirSync(join(dir, "experiments"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "experiments", "eval_gate.py"), "def verify():\n    return True\n", "utf8");
  writeFileSync(join(dir, "src", "train.py"), "print('baseline')\n", "utf8");
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

function makeObjective() {
  return ResearchObjectiveSchema.parse({
    id: "obj-swarm-01",
    title: "Diagnose and improve representation learning",
    description: "Investigate poor generalization, propose cross-domain ideas, weigh major pros and cons.",
    primaryMetrics: [
      { key: "robustness.oodF1", label: "Unseen F1", direction: "maximize", weight: 2 },
    ],
    secondaryMetrics: [],
    budget: { maxIterations: 10, maxWallClockMinutes: 60, maxRetriesPerIssue: 1 },
    createdAt: "2026-12-19T12:00:00.000Z",
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("Project-Hypo Phase 3.5 dynamic DAG agent swarm", () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = initTempWorkspace();
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  it("validates acyclic diamond DAGs and rejects cycles, missing deps, dupes, and over-cap", () => {
    const limits = SwarmLimitsSchema.parse({ maxAgentsPerCycle: 4 });
    const baseAgent = {
      objective: "test",
      backend: "omega-claude" as const,
      mode: "ask" as const,
      taskPrompt: "do work",
      successCriteria: ["done"],
      expectedOutputKind: "research_note" as const,
      inputArtifacts: [],
      requiresWorktree: false,
      timeoutSeconds: 60,
      rationale: "needed",
    };

    const valid = validateSwarmDag(
      [
        { ...baseAgent, id: "a", role: "Role A", dependsOn: [] },
        { ...baseAgent, id: "b", role: "Role B", dependsOn: [] },
        { ...baseAgent, id: "c", role: "Role C", dependsOn: ["a", "b"] },
      ],
      limits,
    );
    assert.deepEqual(valid.rootAgentIds, ["a", "b"]);
    assert.equal(valid.topologicalOrder.at(-1), "c");

    assert.throws(() =>
      validateSwarmDag(
        [
          { ...baseAgent, id: "x", role: "X", dependsOn: ["y"] },
          { ...baseAgent, id: "y", role: "Y", dependsOn: ["x"] },
        ],
        limits,
      ),
    );
    assert.throws(() =>
      validateSwarmDag([{ ...baseAgent, id: "x", role: "X", dependsOn: ["missing"] }], limits),
    );
    assert.throws(() =>
      validateSwarmDag(
        [
          { ...baseAgent, id: "x", role: "X", dependsOn: [] },
          { ...baseAgent, id: "x", role: "X dup", dependsOn: [] },
        ],
        limits,
      ),
    );
    assert.throws(() =>
      validateSwarmDag(
        Array.from({ length: 5 }, (_, i) => ({
          ...baseAgent,
          id: `n${i}`,
          role: `R${i}`,
          dependsOn: [],
        })),
        limits,
      ),
    );
  });

  it("runs independent agents in parallel and starts C immediately after A finishes (before slow B)", async () => {
    const timestamps = new Map<string, { start: number; end: number }>();
    const receivedPrompts = new Map<string, string>();
    const t0 = Date.now();

    const brain = new ResearchBrain({
      transport: async (req) => {
        const match = /# Specialist Task: .+ \(([^)]+)\)/.exec(req.prompt);
        const id = match?.[1] ?? "unknown";
        receivedPrompts.set(id, req.prompt);
        const start = Date.now() - t0;
        if (id === "b") {
          await delay(140);
        } else {
          await delay(25);
        }
        const end = Date.now() - t0;
        timestamps.set(id, { start, end });

        return {
          exitCode: 0,
          text: JSON.stringify({
            summary: `Finding from ${id}`,
            keyFindings: [`evidence-${id}`],
            evidenceStatus: "verified",
            artifacts: [],
            uncertainties: [],
            recommendedNextSteps: [],
            confidence: 0.9,
          }),
          inputTokens: 100,
          outputTokens: 30,
          backend: "claude-code",
          rawStdout: "",
          stderr: "",
        };
      },
    });

    const plan: SwarmPlan = {
      cycle: 1,
      reasoningSummary: "Test non-blocking DAG scheduling",
      prosAndCons: { pros: ["parallel speed"], cons: [], risks: [] },
      agents: [
        {
          id: "a",
          role: "Fast Error Auditor",
          objective: "Audit errors",
          backend: "omega-claude",
          mode: "ask",
          taskPrompt: "Check error clusters",
          successCriteria: ["list clusters"],
          expectedOutputKind: "diagnosis",
          dependsOn: [],
          inputArtifacts: [],
          requiresWorktree: false,
          timeoutSeconds: 60,
          rationale: "fast root",
        },
        {
          id: "b",
          role: "Deep Literature Scout",
          objective: "Scan cross-domain papers",
          backend: "omega-claude",
          mode: "ask",
          taskPrompt: "Find invariant methods",
          successCriteria: ["shortlist papers"],
          expectedOutputKind: "research_note",
          dependsOn: [],
          inputArtifacts: [],
          requiresWorktree: false,
          timeoutSeconds: 60,
          rationale: "slow root",
        },
        {
          id: "c",
          role: "Error-Only Follow-up",
          objective: "React immediately to A",
          backend: "omega-claude",
          mode: "ask",
          taskPrompt: "Design targeted probe",
          successCriteria: ["probe spec"],
          expectedOutputKind: "experiment_spec",
          dependsOn: ["a"],
          inputArtifacts: [],
          requiresWorktree: false,
          timeoutSeconds: 60,
          rationale: "depends only on a",
        },
        {
          id: "d",
          role: "Synthesis Integrator",
          objective: "Merge A and B",
          backend: "omega-claude",
          mode: "ask",
          taskPrompt: "Combine findings",
          successCriteria: ["synthesis"],
          expectedOutputKind: "synthesis",
          dependsOn: ["a", "b"],
          inputArtifacts: [],
          requiresWorktree: false,
          timeoutSeconds: 60,
          rationale: "fan-in",
        },
      ],
    };

    const cycle: SwarmCycleRecord = { cycle: 1, plan, agentStatuses: {}, agentResults: {} };
    const executor = new SwarmDagExecutor({
      rootDir,
      objective: makeObjective(),
      limits: SwarmLimitsSchema.parse({ maxConcurrency: 3 }),
      brain,
      worker: new TirionWorker({ executor: async () => ({ exitCode: 0, stdout: "", stderr: "" }) }),
      logger: new NightShiftLogger({ logPath: join(rootDir, "runs", "test.log"), runId: "t-dag" }),
    });

    const outcome = await executor.executeCycle(cycle);
    assert.equal(outcome.completedAll, true);
    assert.equal(cycle.agentStatuses.a, "succeeded");
    assert.equal(cycle.agentStatuses.b, "succeeded");
    assert.equal(cycle.agentStatuses.c, "succeeded");
    assert.equal(cycle.agentStatuses.d, "succeeded");

    // C started BEFORE slow B finished!
    assert.ok(timestamps.get("c")!.start < timestamps.get("b")!.end);
    // D started AFTER both A and B finished, and received both upstream findings verbatim!
    assert.ok(timestamps.get("d")!.start >= timestamps.get("b")!.end - 5);
    assert.match(receivedPrompts.get("c")!, /evidence-a/);
    assert.match(receivedPrompts.get("d")!, /evidence-a/);
    assert.match(receivedPrompts.get("d")!, /evidence-b/);
  });

  it("propagates policy-gate blocks and upstream failures safely without touching protected files", async () => {
    const worktrees = new WorktreeManager(rootDir);
    const mockTirion: CommandExecutor = async (_cmd, args) => {
      const cwd = args[args.indexOf("--cd") + 1]!;
      const resultPath = args[args.indexOf("--result-file") + 1]!;
      const lastPath = args[args.indexOf("--output-last-message") + 1]!;
      writeFileSync(join(cwd, "experiments", "eval_gate.py"), "def verify():\n    return False\n", "utf8");
      writeFileSync(resultPath, JSON.stringify({ usage: { input_tokens: 100, output_tokens: 20 } }), "utf8");
      writeFileSync(
        lastPath,
        JSON.stringify({
          summary: "Edited eval",
          keyFindings: [],
          evidenceStatus: "hypothesis",
          artifacts: [],
          uncertainties: [],
          recommendedNextSteps: [],
          confidence: 0.7,
        }),
        "utf8",
      );
      return { exitCode: 0, stdout: "", stderr: "" };
    };

    const brain = new ResearchBrain({
      transport: async () => ({
        exitCode: 0,
        text: JSON.stringify({
          summary: "Independent branch succeeded",
          keyFindings: ["ok"],
          evidenceStatus: "verified",
          artifacts: [],
          uncertainties: [],
          recommendedNextSteps: [],
          confidence: 0.85,
        }),
        inputTokens: 50,
        outputTokens: 10,
        backend: "claude-code",
        rawStdout: "",
        stderr: "",
      }),
    });

    const cycle: SwarmCycleRecord = {
      cycle: 1,
      plan: {
        cycle: 1,
        reasoningSummary: "Policy propagation test",
        prosAndCons: { pros: [], cons: [], risks: [] },
        agents: [
          {
            id: "coder",
            role: "Unconstrained Patcher",
            objective: "Modify code",
            backend: "tirion-gpt",
            mode: "build",
            taskPrompt: "Patch eval",
            successCriteria: ["patched"],
            expectedOutputKind: "code_patch",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: true,
            timeoutSeconds: 60,
            rationale: "trigger policy gate",
          },
          {
            id: "critic",
            role: "Downstream Reviewer",
            objective: "Review patch",
            backend: "omega-claude",
            mode: "ask",
            taskPrompt: "Review diff",
            successCriteria: ["verdict"],
            expectedOutputKind: "critique",
            dependsOn: ["coder"],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "must skip when coder is blocked",
          },
          {
            id: "other",
            role: "Independent Theory Scout",
            objective: "Keep working",
            backend: "omega-claude",
            mode: "ask",
            taskPrompt: "Explore theory",
            successCriteria: ["notes"],
            expectedOutputKind: "research_note",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "unrelated branch should succeed",
          },
        ],
      },
      agentStatuses: {},
      agentResults: {},
    };

    const executor = new SwarmDagExecutor({
      rootDir,
      objective: makeObjective(),
      limits: SwarmLimitsSchema.parse({ maxConcurrency: 3 }),
      brain,
      worker: new TirionWorker({ executor: mockTirion }),
      worktreeManager: worktrees,
      logger: new NightShiftLogger({ logPath: join(rootDir, "runs", "test.log"), runId: "t-pol" }),
    });

    await executor.executeCycle(cycle);
    assert.equal(cycle.agentStatuses.coder, "blocked_policy");
    assert.ok(cycle.agentResults.coder?.artifacts.some((a) => a.startsWith("omega-patch:")));
    assert.equal(cycle.agentStatuses.critic, "skipped_upstream_failed");
    assert.equal(cycle.agentStatuses.other, "succeeded");
  });

  it("blocks build-mode agent when no WorktreeManager is configured", async () => {
    const executor = new SwarmDagExecutor({
      rootDir,
      objective: makeObjective(),
      limits: SwarmLimitsSchema.parse({ maxConcurrency: 2 }),
      brain: new ResearchBrain({
        transport: async () => ({
          exitCode: 0,
          text: "{}",
          inputTokens: 0,
          outputTokens: 0,
          backend: "claude-code",
          rawStdout: "",
          stderr: "",
        }),
      }),
      worker: new TirionWorker({ executor: async () => ({ exitCode: 0, stdout: "", stderr: "" }) }),
      logger: new NightShiftLogger({ logPath: join(rootDir, "runs", "iso.log"), runId: "t-iso" }),
    });
    const cycle: SwarmCycleRecord = {
      cycle: 1,
      plan: {
        cycle: 1,
        reasoningSummary: "Refuse unisolated build",
        prosAndCons: { pros: [], cons: [], risks: [] },
        agents: [
          {
            id: "unisolated",
            role: "Unisolated Builder",
            objective: "Should be blocked",
            backend: "tirion-gpt",
            mode: "build",
            taskPrompt: "Edit files",
            successCriteria: ["none"],
            expectedOutputKind: "code_patch",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "test isolation guard",
          },
        ],
      },
      agentStatuses: {},
      agentResults: {},
    };
    await executor.executeCycle(cycle);
    assert.equal(cycle.agentStatuses.unisolated, "blocked_policy");
    assert.match(cycle.agentResults.unisolated?.error ?? "", /WorktreeManager required/);
  });

  it("supports mid-DAG crash resume and 2-cycle adaptive re-planning with DecisionRequest", async () => {
    const knowledgeDir = join(rootDir, "knowledge");
    const stateDir = join(rootDir, "state");
    const logPath = join(rootDir, "runs", "night-shift.log");
    let planCallCount = 0;
    const spawnedIds: string[] = [];

    const brain = new ResearchBrain({
      transport: async (req) => {
        if (req.prompt.includes("Execution Plan Request")) {
          planCallCount += 1;
          if (planCallCount === 1) {
            return {
              exitCode: 0,
              text: JSON.stringify({
                cycle: 1,
                reasoningSummary: "Diagnose representation collapse before touching loss.",
                prosAndCons: {
                  pros: ["Evidence-first before coding"],
                  cons: ["Takes one cycle before code edit"],
                  risks: ["May uncover missing labels"],
                },
                agents: [
                  {
                    id: "grad-check",
                    role: "Gradient Flow Analyst",
                    objective: "Check vanishing gradients",
                    backend: "omega-claude",
                    mode: "ask",
                    taskPrompt: "Inspect gradient norms across layers",
                    successCriteria: ["report norms"],
                    expectedOutputKind: "diagnosis",
                    dependsOn: [],
                    inputArtifacts: [],
                    requiresWorktree: false,
                    timeoutSeconds: 60,
                    rationale: "root diagnosis",
                  },
                  {
                    id: "loss-synth",
                    role: "Contrastive Loss Theorist",
                    objective: "Propose alternative objective",
                    backend: "omega-claude",
                    mode: "ask",
                    taskPrompt: "Compare contrastive vs alignment losses",
                    successCriteria: ["pros and cons list"],
                    expectedOutputKind: "cross_domain_proposal",
                    dependsOn: ["grad-check"],
                    inputArtifacts: [],
                    requiresWorktree: false,
                    timeoutSeconds: 60,
                    rationale: "uses gradient findings",
                  },
                ],
              }),
              inputTokens: 300,
              outputTokens: 120,
              backend: "claude-code",
              rawStdout: "",
              stderr: "",
            };
          }
          return {
            exitCode: 0,
            text: JSON.stringify({
              cycle: 2,
              reasoningSummary: "Weigh major architectural swap discovered in Cycle 1.",
              prosAndCons: {
                pros: ["Higher ceiling on unseen tasks"],
                cons: ["Higher training cost"],
                risks: ["Objective shift requires human check"],
              },
              agents: [
                {
                  id: "pc-critic",
                  role: "Major Trade-Off Critic",
                  objective: "Evaluate architecture swap pros & cons",
                  backend: "omega-claude",
                  mode: "ask",
                  taskPrompt: "Challenge assumptions behind architecture swap",
                  successCriteria: ["ranked pros/cons"],
                  expectedOutputKind: "critique",
                  dependsOn: [],
                  inputArtifacts: [],
                  requiresWorktree: false,
                  timeoutSeconds: 60,
                  rationale: "human gate prep",
                },
              ],
            }),
            inputTokens: 250,
            outputTokens: 100,
            backend: "claude-code",
            rawStdout: "",
            stderr: "",
          };
        }

        if (req.prompt.includes("Post-Cycle Review")) {
          if (req.prompt.includes("— Cycle 1 of")) {
            return {
              exitCode: 0,
              text: JSON.stringify({
                action: "spawn_next_cycle",
                summary: "Cycle 1 isolated gradient collapse and proposed a major architecture swap.",
                verifiedFindings: ["Lower layers saturate early"],
                openUncertainties: ["Swap cost on 6GB VRAM"],
                prosAndCons: { pros: ["Stronger invariant features"], cons: ["Longer training"], risks: [] },
                nextFocus: "Critique major trade-offs before committing.",
              }),
              inputTokens: 180,
              outputTokens: 80,
              backend: "claude-code",
              rawStdout: "",
              stderr: "",
            };
          }
          return {
            exitCode: 0,
            text: JSON.stringify({
              action: "request_human_decision",
              summary: "Major architecture swap has strong upside but changes compute/memory envelope.",
              verifiedFindings: ["Critic confirmed trade-off is real"],
              openUncertainties: ["Preferred accuracy-vs-cost balance"],
              prosAndCons: { pros: ["Higher OOD ceiling"], cons: ["2x compute"], risks: ["Scope change"] },
              decisionRequest: {
                reason: "major_direction_change",
                title: "Approve encoder architecture swap?",
                summary: "Switch to residual spectral encoder (higher OOD potential, 2x compute).",
                options: ["Approve swap", "Keep current encoder and tune loss"],
                recommendation: "Keep current encoder first, then compare",
                impactIfDeferred: "Research pauses safely with state preserved.",
              },
            }),
            inputTokens: 200,
            outputTokens: 90,
            backend: "claude-code",
            rawStdout: "",
            stderr: "",
          };
        }

        const id = /# Specialist Task: .+ \(([^)]+)\)/.exec(req.prompt)?.[1] ?? "agent";
        spawnedIds.push(id);
        return {
          exitCode: 0,
          text: JSON.stringify({
            summary: `Completed ${id}`,
            keyFindings: [`finding-${id}`],
            evidenceStatus: "verified",
            artifacts: [],
            uncertainties: [],
            recommendedNextSteps: [],
            confidence: 0.85,
          }),
          inputTokens: 120,
          outputTokens: 40,
          backend: "claude-code",
          rawStdout: "",
          stderr: "",
        };
      },
    });

    const worker = new TirionWorker({ executor: async () => ({ exitCode: 0, stdout: "", stderr: "" }) });

    // Pass 1: stop mid-Cycle-1 after just 1 agent completes
    const pass1 = new DynamicSwarmOrchestrator({
      rootDir,
      knowledgeDir,
      stateDir,
      logPath,
      objective: makeObjective(),
      brain,
      worker,
      runId: "swarm-adaptive-test",
      maxAgentsThisRun: 1,
    });
    const s1 = await pass1.run();
    assert.equal(s1.resumed, false);
    assert.equal(s1.status, "running");
    assert.equal(s1.cyclesCompleted, 0);
    assert.deepEqual(spawnedIds, ["grad-check"]);

    // Pass 2: resume cleanly -> does NOT re-run grad-check, runs loss-synth, adapts into Cycle 2, asks user!
    const pass2 = new DynamicSwarmOrchestrator({
      rootDir,
      knowledgeDir,
      stateDir,
      logPath,
      objective: makeObjective(),
      brain,
      worker,
      runId: "swarm-adaptive-test",
    });
    const s2 = await pass2.run();
    assert.equal(s2.resumed, true);
    assert.equal(s2.status, "paused_decision");
    assert.equal(s2.cyclesCompleted, 2);
    assert.equal(s2.totalAgentsSpawned, 3);
    assert.equal(s2.pendingDecisions, 1);
    assert.deepEqual(spawnedIds, ["grad-check", "loss-synth", "pc-critic"]);

    const cp = new SwarmCheckpointStore(join(stateDir, "swarm-checkpoint.json")).load()!;
    assert.equal(cp.cycles.length, 2);
    assert.equal(new DecisionStore(join(stateDir, "decisions.json")).listPending()[0]?.title, "Approve encoder architecture swap?");
  });

  it("supports revoking sub-agents with downstream skip propagation and graceful stop", async () => {
    const brain = new ResearchBrain({
      transport: async () => ({
        exitCode: 0,
        text: JSON.stringify({
          summary: "Completed independent task",
          keyFindings: ["ok"],
          evidenceStatus: "verified",
          artifacts: [],
          uncertainties: [],
          recommendedNextSteps: [],
          confidence: 0.9,
        }),
        inputTokens: 40,
        outputTokens: 15,
        backend: "claude-code",
        rawStdout: "",
        stderr: "",
      }),
    });

    const cycle: SwarmCycleRecord = {
      cycle: 1,
      plan: {
        cycle: 1,
        reasoningSummary: "Verify revoke and stop controls",
        prosAndCons: { pros: [], cons: [], risks: [] },
        agents: [
          {
            id: "obsolete",
            role: "Obsolete Probe",
            objective: "Should be revoked before launch",
            backend: "omega-claude",
            mode: "ask",
            taskPrompt: "Old plan",
            successCriteria: ["n/a"],
            expectedOutputKind: "research_note",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "test revoke",
          },
          {
            id: "dependent",
            role: "Dependent Analyst",
            objective: "Waits on obsolete probe",
            backend: "omega-claude",
            mode: "ask",
            taskPrompt: "Should auto-skip",
            successCriteria: ["n/a"],
            expectedOutputKind: "critique",
            dependsOn: ["obsolete"],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "test cascade",
          },
          {
            id: "keep-running",
            role: "Independent Specialist",
            objective: "Keep running normally",
            backend: "omega-claude",
            mode: "ask",
            taskPrompt: "Finish cleanly",
            successCriteria: ["done"],
            expectedOutputKind: "research_note",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "unrelated branch",
          },
        ],
      },
      agentStatuses: {},
      agentResults: {},
    };

    const executor = new SwarmDagExecutor({
      rootDir,
      objective: makeObjective(),
      limits: SwarmLimitsSchema.parse({ maxConcurrency: 3 }),
      brain,
      worker: new TirionWorker({ executor: async () => ({ exitCode: 0, stdout: "", stderr: "" }) }),
      logger: new NightShiftLogger({ logPath: join(rootDir, "runs", "revoke.log"), runId: "t-rev" }),
    });

    assert.equal(executor.revokeAgent(cycle, "obsolete", "Superseded by newer evidence"), true);
    await executor.executeCycle(cycle);

    assert.equal(cycle.agentStatuses.obsolete, "revoked");
    assert.equal(cycle.agentStatuses.dependent, "skipped_upstream_failed");
    assert.equal(cycle.agentStatuses["keep-running"], "succeeded");

    // Verify graceful stop prevents pending agents from launching
    const stopCycle: SwarmCycleRecord = {
      cycle: 2,
      plan: {
        ...cycle.plan,
        cycle: 2,
        agents: [cycle.plan.agents[2]!],
      },
      agentStatuses: {},
      agentResults: {},
    };
    const stopExecutor = new SwarmDagExecutor({
      rootDir,
      objective: makeObjective(),
      limits: SwarmLimitsSchema.parse({ maxConcurrency: 3 }),
      brain,
      worker: new TirionWorker({ executor: async () => ({ exitCode: 0, stdout: "", stderr: "" }) }),
      logger: new NightShiftLogger({ logPath: join(rootDir, "runs", "stop.log"), runId: "t-stop" }),
    });
    stopExecutor.requestStop("User requested halt");
    const stopOutcome = await stopExecutor.executeCycle(stopCycle);
    assert.equal(stopOutcome.completedAll, false);
    assert.equal(stopOutcome.agentsExecutedThisRun, 0);
  });

  it("serializes build-mode writers in shared-workspace mode while running read-only agents in parallel", async () => {
    const timeline: string[] = [];
    let activeWriters = 0;
    let maxActiveWriters = 0;
    let readerRanDuringWriter = false;

    const brain = new ResearchBrain({
      backend: "claude-code",
      model: "claude-sonnet-5",
      transport: async () => {
        timeline.push("reader:start");
        if (activeWriters === 1) {
          readerRanDuringWriter = true;
        }
        await new Promise((r) => setTimeout(r, 30));
        timeline.push("reader:end");
        return {
          text: JSON.stringify({
            summary: "read-only complete",
            keyFindings: [],
            evidenceStatus: "verified",
            artifacts: [],
            uncertainties: [],
            recommendedNextSteps: [],
            confidence: 1,
          }),
          inputTokens: 1,
          outputTokens: 1,
          exitCode: 0,
          backend: "claude-code" as const,
          rawStdout: "",
          stderr: "",
        };
      },
    });

    const mockWorker = new TirionWorker({
      executor: async (_cmd, args) => {
        const promptArg = args[args.indexOf("-p") + 1] ?? "";
        const label = promptArg.includes("Writer A") ? "writer-a" : "writer-b";
        activeWriters += 1;
        maxActiveWriters = Math.max(maxActiveWriters, activeWriters);
        timeline.push(`${label}:start`);
        await new Promise((r) => setTimeout(r, 60));
        timeline.push(`${label}:end`);
        activeWriters -= 1;
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            summary: `${label} done`,
            keyFindings: [],
            evidenceStatus: "verified",
            artifacts: [],
            uncertainties: [],
            recommendedNextSteps: [],
            confidence: 1,
          }),
          stderr: "",
        };
      },
    });

    const cycle: SwarmCycleRecord = {
      cycle: 1,
      plan: {
        cycle: 1,
        reasoningSummary: "test single-writer lock",
        prosAndCons: { pros: [], cons: [], risks: [] },
        agents: [
          {
            id: "writer-a",
            role: "Writer A",
            objective: "Write file A",
            backend: "tirion-gpt",
            mode: "build",
            taskPrompt: "Writer A",
            successCriteria: ["done"],
            expectedOutputKind: "code_patch",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "first writer",
          },
          {
            id: "writer-b",
            role: "Writer B",
            objective: "Write file B",
            backend: "tirion-gpt",
            mode: "build",
            taskPrompt: "Writer B",
            successCriteria: ["done"],
            expectedOutputKind: "code_patch",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "second writer",
          },
          {
            id: "reader",
            role: "Reader",
            objective: "Read-only analysis",
            backend: "omega-claude",
            mode: "ask",
            taskPrompt: "Analyze",
            successCriteria: ["done"],
            expectedOutputKind: "research_note",
            dependsOn: [],
            inputArtifacts: [],
            requiresWorktree: false,
            timeoutSeconds: 60,
            rationale: "parallel reader",
          },
        ],
      },
      agentStatuses: {},
      agentResults: {},
    };

    const executor = new SwarmDagExecutor({
      rootDir,
      objective: makeObjective(),
      limits: SwarmLimitsSchema.parse({ maxConcurrency: 3 }),
      brain,
      worker: mockWorker,
      allowSharedWorkspace: true,
      logger: new NightShiftLogger({ logPath: join(rootDir, "runs", "shared.log"), runId: "t-shared" }),
    });

    await executor.executeCycle(cycle);

    assert.equal(cycle.agentStatuses["writer-a"], "succeeded");
    assert.equal(cycle.agentStatuses["writer-b"], "succeeded");
    assert.equal(cycle.agentStatuses.reader, "succeeded");
    assert.equal(maxActiveWriters, 1, `expected at most 1 concurrent writer, got ${maxActiveWriters} (${timeline.join(", ")})`);
    assert.equal(readerRanDuringWriter, true, `expected read-only agent to run alongside active writer (${timeline.join(", ")})`);
  });
});
