import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  DynamicSwarmOrchestrator,
  ResearchBrain,
  ResearchObjectiveSchema,
  SwarmCheckpointStore,
  TirionWorker,
} from "../src/index.js";

/**
 * Live 1-cycle end-to-end verification of the Dynamic DAG Agent Swarm.
 * Uses:
 * - Orchestrator: Omega `claude-code` (claude-sonnet-5)
 * - Sub-agents: real `omega-claude` + real `tirion-gpt` (gpt-6-luna)
 * Strictly READ-ONLY: asks the Orchestrator to use `mode: "ask"` / `"plan"` with
 * `requiresWorktree: false` so your repository files are never modified.
 *
 * Run in your host PowerShell (where your Claude & Tirion logins live):
 *   npm run test:live-swarm
 */
async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const outDir = join(repoRoot, "tmp", "live-swarm");
  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(outDir, { recursive: true });

  const checkpointPath = join(outDir, "state", "swarm-checkpoint.json");
  const logPath = join(outDir, "runs", "night-shift.log");

  const objective = ResearchObjectiveSchema.parse({
    id: "live-swarm-audit-01",
    title: "Read-only architecture audit & next-step research strategy",
    description: [
      "Audit the repository's autonomous ML research framework against autonomous_ai_research_engineer.md.",
      "Spawn EXACTLY 4 distinct specialist sub-agents in Cycle 1:",
      "- 3 independent sub-agents with dependsOn: [] so they run in parallel (use at least one tirion-gpt worker for code/repo inspection and at least one omega-claude worker for scientific/reasoning analysis).",
      "- 1 synthesis/critic sub-agent that dependsOn the other 3 agents to weigh major pros & cons and recommend the single highest-impact next step.",
      "All sub-agents MUST stay strictly read-only (mode: \"ask\" or \"plan\", requiresWorktree: false). Do NOT edit repository files.",
    ].join(" "),
    primaryMetrics: [
      { key: "quality.clarity", label: "Actionable Insight Clarity", direction: "maximize", weight: 1 },
    ],
    secondaryMetrics: [],
    protectedPaths: ["src/", "tests/", "scripts/", "omega/", "omega.agent.json", "autonomous_ai_research_engineer.md"],
    budget: { maxIterations: 4, maxWallClockMinutes: 15, maxRetriesPerIssue: 1 },
    createdAt: new Date().toISOString(),
  });

  const brain = new ResearchBrain({
    backend: "claude-code",
    model: "claude-sonnet-5",
  });

  const worker = new TirionWorker();

  console.log("=== Starting Live 1-Cycle Dynamic DAG Swarm Test ===");
  console.log(`Repo: ${repoRoot}`);
  console.log(`Output artifacts: ${outDir}\n`);

  const orchestrator = new DynamicSwarmOrchestrator({
    rootDir: repoRoot,
    knowledgeDir: join(outDir, "knowledge"),
    stateDir: join(outDir, "state"),
    logPath,
    objective,
    limits: {
      maxCycles: 1,
      maxAgentsPerCycle: 4,
      maxConcurrency: 3,
      maxUpstreamContextChars: 4000,
    },
    brain,
    worker,
    runId: `live-${Date.now()}`,
    echoLogs: true,
  });

  const summary = await orchestrator.run();
  console.log("\n=== Summary ===");
  console.log(JSON.stringify(summary, null, 2));

  const checkpoint = new SwarmCheckpointStore(checkpointPath).load();
  const cycle = checkpoint?.cycles[0];
  if (!cycle) {
    console.log("\nNo cycle recorded — check errors above.");
    return;
  }

  console.log("\n=== ACTUAL Dynamic Graph Built Live by Orchestrator ===");
  console.log(`Cycle reasoning: ${cycle.plan.reasoningSummary}`);
  console.log("Plan Pros:", cycle.plan.prosAndCons.pros);
  console.log("Plan Cons:", cycle.plan.prosAndCons.cons);
  console.log("Plan Risks:", cycle.plan.prosAndCons.risks);
  console.log("");

  for (const agent of cycle.plan.agents) {
    const res = cycle.agentResults[agent.id];
    const deps = agent.dependsOn.length > 0 ? agent.dependsOn.join(", ") : "NONE (parallel root)";
    console.log(`- [${agent.id}] ${agent.role}`);
    console.log(`    backend=${agent.backend} | mode=${agent.mode} | dependsOn=[${deps}]`);
    console.log(`    stopCondition: ${agent.stopCondition ?? "(default)"}`);
    console.log(`    promptPreview: ${agent.taskPrompt.slice(0, 180).replaceAll(/\r?\n/g, " ")}...`);
    if (res) {
      console.log(
        `    result: status=${res.status} | evidence=${res.evidenceStatus} | conf=${res.confidence} | dur=${res.durationMs}ms | tok=${res.tokensUsed} | saved=${res.tokensSaved}`,
      );
      console.log(`    timing: ${res.startedAt} -> ${res.finishedAt}`);
      console.log(`    summary: ${res.summary}`);
    }
    console.log("");
  }

  if (cycle.reflection) {
    console.log("=== Orchestrator Post-Cycle Review ===");
    console.log(`Action: ${cycle.reflection.action}`);
    console.log(`Summary: ${cycle.reflection.summary}`);
    console.log("Verified findings:", cycle.reflection.verifiedFindings);
    console.log("Open uncertainties:", cycle.reflection.openUncertainties);
    console.log("Revoke agent IDs:", cycle.reflection.revokeAgentIds);
  }

  const journalPath = join(outDir, "knowledge", "journal.md");
  if (existsSync(journalPath)) {
    console.log(`\nJournal preview (${journalPath}):`);
    console.log(readFileSync(journalPath, "utf8").slice(0, 500));
  }
}

main().catch((error: unknown) => {
  console.error("Live swarm test failed:", error);
  process.exit(1);
});
