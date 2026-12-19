import { existsSync } from "node:fs";
import { join } from "node:path";
import { DecisionStore } from "../engine/decision-store.js";
import { TechniqueKnowledgeBase, type TechniqueEntry } from "../engine/cross-domain.js";
import {
  EvolutionMatrix,
  HypothesisGraph,
  ResearchJournal,
  type HypothesisGraphState,
} from "../knowledge/index.js";
import { NightShiftLogger } from "../logging/night-shift-logger.js";
import { computeParetoFrontier, type ParetoAnalysisResult } from "../pareto/frontier.js";
import type {
  DecisionRequest,
  JournalEntry,
  MatrixRow,
  NightShiftEvent,
  ObjectiveMetricSpec,
} from "../schemas/index.js";
import { SwarmCheckpointStore } from "../swarm/checkpoint.js";
import type { SwarmCheckpoint } from "../swarm/schema.js";
import { CheckpointStore, type CheckpointState } from "../engine/checkpoint.js";

export interface MorningReportStats {
  runId: string;
  status: string;
  startedAt?: string;
  updatedAt?: string;
  durationMinutes: number;
  cyclesCompleted: number;
  totalAgentsSpawned: number;
  agentsSucceeded: number;
  agentsFailed: number;
  agentsSkipped: number;
  agentsRevoked: number;
  agentsBlockedPolicy: number;
  matrixIterations: number;
  journalEntries: number;
  pendingDecisions: number;
  totalTokensUsed: number;
  totalTokensSaved: number;
  estimatedLlmUsd: number;
  estimatedComputeUsd: number;
}

export interface MorningReportData {
  generatedAt: string;
  sourceDir: string;
  title: string;
  stats: MorningReportStats;
  swarmCheckpoint?: SwarmCheckpoint;
  loopCheckpoint?: CheckpointState;
  journal: JournalEntry[];
  matrixRows: MatrixRow[];
  pareto?: ParetoAnalysisResult;
  paretoObjectives: ObjectiveMetricSpec[];
  hypothesisGraph: HypothesisGraphState;
  techniques: TechniqueEntry[];
  decisions: DecisionRequest[];
  events: NightShiftEvent[];
  verifiedFindings: string[];
  openUncertainties: string[];
  rejectedLessons: string[];
}

function inferParetoObjectives(rows: MatrixRow[]): ObjectiveMetricSpec[] {
  const candidates: ObjectiveMetricSpec[] = [
    { key: "robustness.oodF1", label: "Unseen-Domain F1", direction: "maximize", weight: 2 },
    { key: "efficiency.latencyMs", label: "Latency (ms)", direction: "minimize", weight: 1 },
    { key: "predictive.f1", label: "Seen-Domain F1", direction: "maximize", weight: 1 },
    { key: "resource.peakVramMb", label: "Peak VRAM (MB)", direction: "minimize", weight: 1 },
  ];
  const present = candidates.filter((spec) =>
    rows.some((row) => {
      const [bucket, leaf] = spec.key.split(".", 2);
      const group = row.metrics[bucket as keyof typeof row.metrics];
      return Boolean(group && leaf && typeof group[leaf] === "number");
    }),
  );
  return present.slice(0, 2);
}

function computeDurationMinutes(startedAt?: string, endedAt?: string): number {
  if (!startedAt || !endedAt) {
    return 0;
  }
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return 0;
  }
  return Number(((endMs - startMs) / 60_000).toFixed(2));
}

function collectFindingsAndUncertainties(
  swarm: SwarmCheckpoint | undefined,
  journal: JournalEntry[],
  graph: HypothesisGraphState,
): {
  verifiedFindings: string[];
  openUncertainties: string[];
  rejectedLessons: string[];
} {
  const verifiedSet = new Set<string>();
  const uncertainSet = new Set<string>();
  const rejectedSet = new Set<string>();

  if (swarm) {
    for (const cycle of swarm.cycles) {
      for (const item of cycle.reflection?.verifiedFindings ?? []) {
        verifiedSet.add(item);
      }
      for (const item of cycle.reflection?.openUncertainties ?? []) {
        uncertainSet.add(item);
      }
      for (const res of Object.values(cycle.agentResults)) {
        if (res.status === "succeeded" && res.evidenceStatus === "verified") {
          for (const finding of res.keyFindings.slice(0, 4)) {
            verifiedSet.add(`[${res.agentId}] ${finding}`);
          }
        }
        for (const u of res.uncertainties) {
          uncertainSet.add(`[${res.agentId}] ${u}`);
        }
      }
    }
  }

  for (const entry of journal) {
    if (entry.evidenceStatus === "verified" && entry.outcome === "success") {
      verifiedSet.add(`[${entry.id}] ${entry.interpretation}`);
    }
    if (entry.outcome === "failure") {
      rejectedSet.add(`${entry.question} — ${entry.interpretation}`);
    }
    for (const lim of entry.limitations) {
      uncertainSet.add(`[${entry.id}] ${lim}`);
    }
  }

  for (const node of graph.nodes) {
    if (node.verdict === "rejected" || node.verdict === "inconclusive") {
      rejectedSet.add(`${node.title} (${node.verdict}): ${node.summary}`);
    }
  }

  return {
    verifiedFindings: [...verifiedSet].slice(0, 40),
    openUncertainties: [...uncertainSet].slice(0, 40),
    rejectedLessons: [...rejectedSet].slice(0, 25),
  };
}

/**
 * Loads all available persistent research artifacts from a run directory
 * (supports dynamic swarm runs, supervisor loop runs, or combined runs).
 */
export function loadMorningReportData(
  sourceDir: string,
  options: { title?: string; paretoObjectives?: ObjectiveMetricSpec[] } = {},
): MorningReportData {
  const knowledgeDir = join(sourceDir, "knowledge");
  const stateDir = join(sourceDir, "state");
  const logPath = join(sourceDir, "runs", "night-shift.log");

  const swarmCheckpoint = new SwarmCheckpointStore(join(stateDir, "swarm-checkpoint.json")).load();
  const loopCheckpoint = new CheckpointStore(join(stateDir, "checkpoint.json")).load();
  const journal = new ResearchJournal(knowledgeDir).readAll();
  const hypothesisGraph = new HypothesisGraph(knowledgeDir).getState();
  const techniques = new TechniqueKnowledgeBase(join(knowledgeDir, "techniques.json")).listAll();
  const decisions = new DecisionStore(join(stateDir, "decisions.json")).listAll();

  const events = existsSync(logPath)
    ? new NightShiftLogger({ logPath, runId: "reader" }).readEvents()
    : [];

  let matrixRows: MatrixRow[] = [];
  let estimatedLlmUsd = 0;
  let estimatedComputeUsd = 0;
  let matrixTokensUsed = 0;
  let matrixTokensSaved = 0;
  if (existsSync(join(knowledgeDir, "matrix.sqlite"))) {
    const matrix = new EvolutionMatrix(knowledgeDir);
    try {
      matrixRows = matrix.listAll();
      const total = matrix.getTotalCost();
      estimatedLlmUsd = total.estimatedLlmUsd;
      estimatedComputeUsd = total.estimatedComputeUsd;
      matrixTokensUsed = total.llmInputTokens + total.llmOutputTokens;
      matrixTokensSaved = total.llmTokensSaved;
    } finally {
      matrix.close();
    }
  }

  const paretoObjectives = options.paretoObjectives ?? inferParetoObjectives(matrixRows);
  const pareto =
    matrixRows.length > 0 && paretoObjectives.length >= 2
      ? computeParetoFrontier(matrixRows, paretoObjectives, { requireVerified: true })
      : undefined;

  let totalAgentsSpawned = 0;
  let agentsSucceeded = 0;
  let agentsFailed = 0;
  let agentsSkipped = 0;
  let agentsRevoked = 0;
  let agentsBlockedPolicy = 0;
  for (const cycle of swarmCheckpoint?.cycles ?? []) {
    totalAgentsSpawned += cycle.plan.agents.length;
    for (const status of Object.values(cycle.agentStatuses)) {
      if (status === "succeeded") agentsSucceeded += 1;
      else if (status === "failed" || status === "timed_out") agentsFailed += 1;
      else if (status === "skipped_upstream_failed") agentsSkipped += 1;
      else if (status === "revoked") agentsRevoked += 1;
      else if (status === "blocked_policy") agentsBlockedPolicy += 1;
    }
  }

  const startedAt = swarmCheckpoint?.startedAt ?? loopCheckpoint?.startedAt ?? events[0]?.timestamp;
  const updatedAt = swarmCheckpoint?.updatedAt ?? loopCheckpoint?.updatedAt ?? events.at(-1)?.timestamp;
  const status = swarmCheckpoint?.status ?? loopCheckpoint?.status ?? (events.length > 0 ? "recorded" : "empty");
  const runId = swarmCheckpoint?.runId ?? loopCheckpoint?.runId ?? events[0]?.runId ?? "unknown";

  const totalTokensUsed = Math.max(
    (swarmCheckpoint?.totalTokensUsed ?? 0) + (loopCheckpoint?.totalLlmTokensUsed ?? 0),
    matrixTokensUsed,
    events.reduce((sum, e) => sum + (e.tokensUsed ?? 0), 0),
  );
  const totalTokensSaved = Math.max(
    (swarmCheckpoint?.totalTokensSaved ?? 0) + (loopCheckpoint?.totalLlmTokensSaved ?? 0),
    matrixTokensSaved,
    events.reduce((sum, e) => sum + (e.tokensSaved ?? 0), 0),
  );

  const { verifiedFindings, openUncertainties, rejectedLessons } = collectFindingsAndUncertainties(
    swarmCheckpoint,
    journal,
    hypothesisGraph,
  );

  return {
    generatedAt: new Date().toISOString(),
    sourceDir,
    title: options.title ?? "Autonomous ML Research — Morning Briefing",
    stats: {
      runId,
      status,
      startedAt,
      updatedAt,
      durationMinutes: computeDurationMinutes(startedAt, updatedAt),
      cyclesCompleted: swarmCheckpoint?.cycles.filter((c) => Boolean(c.completedAt)).length ?? 0,
      totalAgentsSpawned,
      agentsSucceeded,
      agentsFailed,
      agentsSkipped,
      agentsRevoked,
      agentsBlockedPolicy,
      matrixIterations: matrixRows.length,
      journalEntries: journal.length,
      pendingDecisions: decisions.filter((d) => d.status === "pending").length,
      totalTokensUsed,
      totalTokensSaved,
      estimatedLlmUsd,
      estimatedComputeUsd,
    },
    swarmCheckpoint,
    loopCheckpoint,
    journal,
    matrixRows,
    pareto,
    paretoObjectives,
    hypothesisGraph,
    techniques,
    decisions,
    events,
    verifiedFindings,
    openUncertainties,
    rejectedLessons,
  };
}
