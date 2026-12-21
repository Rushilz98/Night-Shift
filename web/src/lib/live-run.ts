import type { DemoSubagent, DemoTurn, TimelineStep } from "./demo-data";
import type { TranscriptEntry } from "./agent-stream-mock";

export interface LiveAgentSnapshot {
  id: string;
  displayName?: string;
  role: string;
  objective: string;
  rationale?: string;
  backend: "omega-claude" | "tirion-gpt";
  mode: string;
  taskPrompt: string;
  successCriteria: string[];
  status: string;
  summary: string;
  keyFindings?: string[];
  evidenceStatus?: string | null;
  artifacts?: string[];
  changedFiles: string[];
  uncertainties?: string[];
  recommendedNextSteps?: string[];
  confidence?: number | null;
  durationMs?: number | null;
  tokensUsed?: number | null;
  error: string | null;
}

export interface LiveStreamEvent {
  id: string;
  kind: TimelineStep["kind"];
  label: string;
  subject?: string;
  detail: string;
  ts: string;
}

export interface LiveWaveSnapshot {
  index: number;
  reasoningSummary: string;
  reflection: string | null;
  agents: LiveAgentSnapshot[];
}

export interface LiveRunSnapshot {
  runId: string;
  targetFolder: string;
  stateDir: string;
  readOnly: boolean;
  objective: string;
  startedAt: string;
  done: boolean;
  error: string | null;
  status: string;
  reasoningSummary: string;
  reflection: string | null;
  agents: LiveAgentSnapshot[];
  waves?: LiveWaveSnapshot[];
  pendingDecisions: Array<{ id: string; title: string; reason: string; status: string }>;
  liveThinking: string[];
  liveEvents: LiveStreamEvent[];
  liveAgentTranscripts?: Record<string, TranscriptEntry[]>;
}

function mapAgentStatus(status: string): {
  state: DemoSubagent["state"];
  progress: number;
  actionWord: string;
} {
  if (status === "succeeded" || status === "done") {
    return { state: "done", progress: 100, actionWord: "Completed" };
  }
  if (status === "failed" || status === "error") {
    return { state: "done", progress: 100, actionWord: "Failed" };
  }
  if (status === "skipped_upstream_failed" || status === "skipped") {
    return { state: "done", progress: 100, actionWord: "Skipped" };
  }
  if (status === "running") {
    return { state: "running", progress: 55, actionWord: "Running" };
  }
  return { state: "creating", progress: 10, actionWord: "Queued" };
}

function fallbackNameFromId(agentId: string): string {
  const first = agentId.split(/[-_]/)[0] || agentId;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function buildLiveEntries(
  a: LiveAgentSnapshot,
  streamedItems: TranscriptEntry[] = [],
): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];

  if (a.taskPrompt || a.objective) {
    const dur = a.durationMs ? ` · ${Math.round(a.durationMs / 1000)}s` : "";
    entries.push({
      id: `${a.id}-brief`,
      type: "thought",
      label: `Mission Brief (${a.backend}${dur})`,
      lines: [a.taskPrompt || a.objective],
    });
  }

  // Live tool / thought / message stream from Tirion while running & completed
  if (streamedItems.length > 0) {
    entries.push(...streamedItems);
  }

  if (a.status === "pending") {
    entries.push({
      id: `${a.id}-wait`,
      type: "text",
      content: `Queued on ${a.backend} (${a.mode} mode). Waiting for upstream agents to finish before starting.`,
    });
    return entries;
  }

  if (a.status === "running") {
    if (streamedItems.length === 0) {
      entries.push({
        id: `${a.id}-run`,
        type: "text",
        content: `Starting ${a.backend} in ${a.mode} mode — waiting for first live event…`,
      });
    }
    return entries;
  }

  if (a.error) {
    entries.push({
      id: `${a.id}-err`,
      type: "tool",
      kind: "SHELL",
      label: `Error · ${a.status}`,
      output: a.error,
    });
  }

  if (a.summary) {
    entries.push({
      id: `${a.id}-summary`,
      type: "text",
      content: a.summary,
    });
  }

  if (a.keyFindings && a.keyFindings.length > 0) {
    entries.push({
      id: `${a.id}-findings`,
      type: "tool",
      kind: "READ",
      label: `Findings · ${a.keyFindings.length} items`,
      output: a.keyFindings.map((f, i) => `${i + 1}. ${f}`).join("\n"),
    });
  }

  if (a.changedFiles && a.changedFiles.length > 0) {
    entries.push({
      id: `${a.id}-files`,
      type: "tool",
      kind: "EDIT",
      label: `Changed files · ${a.changedFiles.length}`,
      output: a.changedFiles.join("\n"),
    });
  }

  if (a.artifacts && a.artifacts.length > 0) {
    entries.push({
      id: `${a.id}-artifacts`,
      type: "tool",
      kind: "SHELL",
      label: `Artifacts · ${a.artifacts.length}`,
      output: a.artifacts.join("\n"),
    });
  }

  if (a.uncertainties && a.uncertainties.length > 0) {
    entries.push({
      id: `${a.id}-uncertainties`,
      type: "tool",
      kind: "READ",
      label: `Uncertainties · ${a.uncertainties.length}`,
      output: a.uncertainties.map((u, i) => `${i + 1}. ${u}`).join("\n"),
    });
  }

  if (a.recommendedNextSteps && a.recommendedNextSteps.length > 0) {
    entries.push({
      id: `${a.id}-next`,
      type: "tool",
      kind: "READ",
      label: `Recommended next steps`,
      output: a.recommendedNextSteps.map((s, i) => `${i + 1}. ${s}`).join("\n"),
    });
  }

  if (entries.length === 0) {
    entries.push({
      id: `${a.id}-status`,
      type: "text",
      content: `Status: ${a.status}`,
    });
  }

  return entries;
}

export function applyLiveSnapshotToTurn(turn: DemoTurn, snap: LiveRunSnapshot): DemoTurn {
  const mapAgent = (a: LiveAgentSnapshot, waveIndex?: number): DemoSubagent => {
    const mapped = mapAgentStatus(a.status);
    const displayName = (a.displayName && a.displayName.trim()) || fallbackNameFromId(a.id);

    const briefLines = [
      a.objective,
      ...(a.successCriteria.length > 0
        ? ["Please provide:", ...a.successCriteria.map((c, i) => `${i + 1}. ${c}`)]
        : []),
      ...(a.summary ? [`Result: ${a.summary}`] : []),
      ...(a.changedFiles.length > 0 ? [`Changed files: ${a.changedFiles.join(", ")}`] : []),
      ...(a.error ? [`Error: ${a.error}`] : []),
    ];

    const transcripts = snap.liveAgentTranscripts ?? {};
    const scopedKey = waveIndex !== undefined ? `${waveIndex}:${a.id}` : a.id;
    const streamedItems = transcripts[scopedKey] ?? transcripts[a.id] ?? [];

    return {
      id: a.id,
      name: displayName,
      role: a.role,
      tagline: a.rationale || `${a.backend} · ${a.mode}`,
      backend: a.backend,
      task: a.summary || a.objective,
      briefLines,
      state: mapped.state,
      progress: mapped.progress,
      actionWord: mapped.actionWord,
      liveEntries: buildLiveEntries(a, streamedItems),
    };
  };

  const latestWaveIndex = snap.waves && snap.waves.length > 0 ? snap.waves[snap.waves.length - 1].index : undefined;
  const allAgents: DemoSubagent[] = (snap.agents ?? []).map((a) => mapAgent(a, latestWaveIndex));
  const waves = (snap.waves ?? []).map((w) => {
    const mappedAgents = w.agents.map((a) => mapAgent(a, w.index));
    const allWaveDone = mappedAgents.length > 0 && mappedAgents.every((a) => a.state === "done");
    const anyActive = mappedAgents.some((a) => a.state === "running" || a.state === "done");
    return {
      index: w.index,
      reasoningSummary: w.reasoningSummary,
      reflection: w.reflection,
      agents: mappedAgents,
      status: (allWaveDone ? "done" : anyActive ? "running" : "assigning") as
        | "assigning"
        | "running"
        | "done",
    };
  });

  const thinkingLines: string[] = [];
  if (snap.liveThinking.length > 0) {
    thinkingLines.push(...snap.liveThinking);
  } else if (!snap.done) {
    thinkingLines.push("Reading repository and planning specialist agents…");
    thinkingLines.push(`Target repo: ${snap.targetFolder}`);
  }
  if (snap.reasoningSummary) {
    thinkingLines.push(snap.reasoningSummary);
  }
  if (snap.reflection) {
    thinkingLines.push(snap.reflection);
  }
  if (snap.error) {
    thinkingLines.push(`Error: ${snap.error}`);
  }
  if (snap.pendingDecisions.length > 0) {
    thinkingLines.push(`Paused for approval: ${snap.pendingDecisions[0].title}`);
  }

  // Once real agents are mounted, hide the temporary "Designing agent" rows so nothing repeats
  const rawEvents = snap.liveEvents ?? [];
  const filteredEvents =
    allAgents.length > 0
      ? rawEvents.filter((ev) => ev.label !== "Designing agent")
      : rawEvents;

  const timelineSteps: TimelineStep[] = filteredEvents.map((ev) => ({
    id: ev.id,
    kind: ev.kind,
    label: ev.label,
    subject: ev.subject,
    detail: ev.detail,
  }));

  const swarmStatus: DemoTurn["swarmStatus"] = snap.done
    ? "done"
    : allAgents.some((a) => a.state === "running" || a.state === "done")
      ? "running"
      : "assigning";

  return {
    ...turn,
    liveRunId: snap.runId,
    pendingDecisions: snap.pendingDecisions ?? [],
    thinkingTitle: snap.done
      ? `Completed (${snap.status})`
      : allAgents.length === 0
        ? "Planning agent swarm…"
        : `Agent Swarm · ${snap.status}`,
    thinkingLines,
    thinkingDone: allAgents.length > 0 || snap.done,
    leadText:
      snap.error
        ? `Run failed: ${snap.error}`
        : (waves[0]?.reasoningSummary ||
          snap.reasoningSummary ||
          (allAgents.length > 0
            ? "Omega spawned the following specialist agents:"
            : "Omega is inspecting your repo and preparing specialist agents…")),
    timelineSteps,
    timelineVisibleCount: timelineSteps.length,
    subagents: allAgents,
    waves,
    visibleCount: allAgents.length,
    swarmLeadText:
      allAgents.length > 0
        ? snap.done
          ? `All ${allAgents.length} agents finished (${snap.status}). ${snap.pendingDecisions.length > 0 ? "Pending approval." : ""}`
          : "Running specialized agents in parallel:"
        : "",
    swarmVisibleCount: allAgents.length,
    swarmStatus,
  };
}
