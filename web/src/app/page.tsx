"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  Command,
  FolderOpen,
  PanelLeftOpen,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  User,
} from "lucide-react";
import {
  INITIAL_RUNS,
  MODES,
  SUGGESTED,
  buildMockSubagents,
  buildMockThinkingLines,
  buildMockTimelineSteps,
  type DemoTurn,
  type RunItem,
} from "@/lib/demo-data";
import { OmegaLogo } from "@/components/OmegaLogo";
import { Sidebar } from "@/components/Sidebar";
import { ThinkingCard } from "@/components/ThinkingCard";
import { SubagentRoster } from "@/components/SubagentRoster";
import { AgentSwarmBoard } from "@/components/AgentSwarmBoard";
import { AgentWindowPanel } from "@/components/AgentWindowPanel";
import { AgentBadgePanel } from "@/components/AgentBadgePanel";
import { FolderPickerPill } from "@/components/FolderPickerPill";
import { ApprovalModePill, type ApprovalMode } from "@/components/ApprovalModePill";
import { ApprovalCard } from "@/components/ApprovalCard";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { applyLiveSnapshotToTurn, type LiveRunSnapshot } from "@/lib/live-run";

export default function HomePage() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [modeIndex, setModeIndex] = useState(0);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>("manual");
  const isReadOnly = approvalMode === "readonly";
  const [resolvingDecisionId, setResolvingDecisionId] = useState<string | null>(null);
  const [openWaveThoughts, setOpenWaveThoughts] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [objective, setObjective] = useState("");
  const [targetFolder, setTargetFolder] = useState("");
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [folderError, setFolderError] = useState(false);
  const [runMode, setRunMode] = useState<"live" | "demo">("live");
  const [planner, setPlanner] = useState<"codex" | "claude">("codex");
  const [activeRunId, setActiveRunId] = useState("r1");
  const [turns, setTurns] = useState<DemoTurn[]>([]);
  const [runs, setRuns] = useState<RunItem[]>(INITIAL_RUNS);
  const [sidePanel, setSidePanel] = useState<{
    kind: "badge" | "window";
    turnId: string;
    agentId: string;
    waveIndex?: number;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const sourcesRef = useRef<EventSource[]>([]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
      for (const es of sourcesRef.current) {
        es.close();
      }
      sourcesRef.current = [];
    };
  }, []);

  // Only scroll to bottom when a NEW chat turn is added — never yank the user down during live updates
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns.length]);

  // Load real saved runs from disk whenever a target folder is selected in Live mode
  useEffect(() => {
    if (runMode !== "live" || !targetFolder.trim()) return;
    let cancelled = false;
    void fetch(`/api/runs/list?targetFolder=${encodeURIComponent(targetFolder.trim())}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; runs?: Array<{ runId: string; title: string; status: string }> } | null) => {
        if (cancelled || !data?.ok || !Array.isArray(data.runs)) return;
        const mapped: RunItem[] = data.runs.map((item) => ({
          id: item.runId,
          title: item.title,
          status:
            item.status === "completed"
              ? "success"
              : item.status === "failed" || item.status === "aborted"
                ? "error"
                : item.status === "paused_decision"
                  ? "warning"
                  : "running",
          group: "Today",
        }));
        if (mapped.length > 0) setRuns(mapped);
      })
      .catch(() => {
        // API server may not be started yet
      });
    return () => {
      cancelled = true;
    };
  }, [runMode, targetFolder]);

  function attachLiveStream(turnId: string, runId: string, sidebarRunId: string) {
    const es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/events`);
    sourcesRef.current.push(es);

    let finished = false;
    const pollTimer = window.setInterval(() => {
      if (finished) {
        window.clearInterval(pollTimer);
        return;
      }
      void fetch(`/api/runs/${encodeURIComponent(runId)}/status`)
        .then((r) => (r.ok ? r.json() : null))
        .then((snap) => {
          if (!snap || !snap.runId) return;
          setTurns((prev) =>
            prev.map((t) => (t.id === turnId ? applyLiveSnapshotToTurn(t, snap as LiveRunSnapshot) : t)),
          );
          if (snap.done) {
            finished = true;
            window.clearInterval(pollTimer);
            setRuns((prev) =>
              prev.map((r) =>
                r.id === sidebarRunId ? { ...r, status: snap.error ? "error" : "success" } : r,
              ),
            );
            es.close();
          }
        })
        .catch(() => {
          // Keep retrying
        });
    }, 2500);
    timersRef.current.push(pollTimer);

    const handleSnap = (ev: MessageEvent) => {
      const snap = JSON.parse(ev.data) as LiveRunSnapshot;
      setTurns((prev) => prev.map((t) => (t.id === turnId ? applyLiveSnapshotToTurn(t, snap) : t)));
    };
    es.addEventListener("snapshot", handleSnap);
    es.addEventListener("run_done", (ev) => {
      finished = true;
      window.clearInterval(pollTimer);
      handleSnap(ev as MessageEvent);
      setRuns((prev) => prev.map((r) => (r.id === sidebarRunId ? { ...r, status: "success" } : r)));
      es.close();
    });
    es.addEventListener("run_error", (ev) => {
      finished = true;
      window.clearInterval(pollTimer);
      handleSnap(ev as MessageEvent);
      setRuns((prev) => prev.map((r) => (r.id === sidebarRunId ? { ...r, status: "error" } : r)));
      es.close();
    });
  }

  async function handleSelectRun(runId: string) {
    setActiveRunId(runId);
    if (runMode !== "live" || !targetFolder.trim() || !runId.startsWith("hypo-")) return;
    clearTimers();
    setSidePanel(null);
    try {
      const res = await fetch(
        `/api/runs/${encodeURIComponent(runId)}/load?targetFolder=${encodeURIComponent(targetFolder.trim())}`,
      );
      if (!res.ok) return;
      const snap = (await res.json()) as LiveRunSnapshot;
      const turnId = `loaded-${snap.runId}`;
      const baseTurn: DemoTurn = {
        id: turnId,
        liveRunId: snap.runId,
        targetFolder: snap.targetFolder,
        prompt: snap.objective,
        thinkingTitle: snap.status,
        thinkingLines: [],
        thinkingOpen: false,
        thinkingDone: snap.done,
        leadText: "",
        timelineSteps: [],
        timelineVisibleCount: 0,
        expandedStepId: null,
        visibleCount: 0,
        swarmLeadText: "",
        swarmVisibleCount: 0,
        swarmStatus: snap.done ? "done" : "running",
        subagents: [],
        expandedAgentId: null,
      };
      setTurns([applyLiveSnapshotToTurn(baseTurn, snap)]);
      if (!snap.done) {
        attachLiveStream(turnId, snap.runId, runId);
      }
    } catch {
      // Ignore load error
    }
  }

  async function handleResumeRun(turnId: string, liveRunId: string | undefined) {
    if (!liveRunId || !targetFolder.trim()) return;
    clearTimers();
    const res = await fetch(`/api/runs/${encodeURIComponent(liveRunId)}/resume`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetFolder: targetFolder.trim(),
        approvalMode,
        planner,
      }),
    });
    if (!res.ok) return;
    const snap = (await res.json()) as LiveRunSnapshot;
    setTurns((prev) => prev.map((t) => (t.id === turnId ? applyLiveSnapshotToTurn(t, snap) : t)));
    setRuns((prev) => prev.map((r) => (r.id === liveRunId ? { ...r, status: "running" } : r)));
    attachLiveStream(turnId, snap.runId, liveRunId);
  }

  function clearTimers() {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
    for (const es of sourcesRef.current) {
      es.close();
    }
    sourcesRef.current = [];
  }

  function resetComposer() {
    clearTimers();
    setTurns([]);
    setSidePanel(null);
    setObjective("");
    inputRef.current?.focus();
  }

  function openAgentBadge(turnId: string, agentId: string, waveIndex?: number) {
    setSidebarOpen(false);
    setSidePanel({ kind: "badge", turnId, agentId, waveIndex });
  }

  function openAgentWindow(turnId: string, agentId: string, waveIndex?: number) {
    setSidebarOpen(false);
    setSidePanel({ kind: "window", turnId, agentId, waveIndex });
  }

  function fillPrompt(text: string) {
    setObjective(text);
    inputRef.current?.focus();
  }

  function launchDemoTurn(promptText: string) {
    const turnId = `t-${Date.now()}`;
    const fullLines = buildMockThinkingLines(promptText);
    const shortTitle = promptText.length > 42 ? `${promptText.slice(0, 42)}...` : promptText;
    const newRunId = `r-${Date.now()}`;

    setRuns((prev) => [
      { id: newRunId, title: shortTitle, status: "running", group: "Today" },
      ...prev,
    ]);
    setActiveRunId(newRunId);

    const timelineSteps = buildMockTimelineSteps(promptText);
    const subagents = buildMockSubagents(isReadOnly);
    const folderForRun = targetFolder.trim();
    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        targetFolder: folderForRun,
        prompt: promptText,
        thinkingTitle: `Orchestrating: ${shortTitle}`,
        thinkingLines: [],
        thinkingOpen: true,
        thinkingDone: false,
        leadText: "",
        timelineSteps,
        timelineVisibleCount: 0,
        expandedStepId: null,
        visibleCount: 0,
        swarmLeadText: "",
        swarmVisibleCount: 0,
        swarmStatus: "assigning",
        subagents,
        expandedAgentId: null,
      },
    ]);

    fullLines.forEach((_, idx) => {
      timersRef.current.push(
        window.setTimeout(() => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId ? { ...t, thinkingLines: fullLines.slice(0, idx + 1) } : t,
            ),
          );
        }, 450 * (idx + 1)),
      );
    });

    const thinkEndMs = 450 * (fullLines.length + 1);
    timersRef.current.push(
      window.setTimeout(() => {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  thinkingDone: true,
                  leadText:
                    "I'll coordinate specialized subagents step by step, focusing on the key areas you mentioned.",
                }
              : t,
          ),
        );
      }, thinkEndMs),
    );

    const stepDelayMs = 420;
    timelineSteps.forEach((_, idx) => {
      timersRef.current.push(
        window.setTimeout(() => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId ? { ...t, timelineVisibleCount: idx + 1 } : t,
            ),
          );
        }, thinkEndMs + 350 + idx * stepDelayMs),
      );
    });

    const createStartMs = thinkEndMs + 350 + timelineSteps.length * stepDelayMs + 250;
    const createStepMs = 550;
    const totalAgents = subagents.length;
    subagents.forEach((_, idx) => {
      timersRef.current.push(
        window.setTimeout(() => {
          setTurns((prev) =>
            prev.map((t) => (t.id === turnId ? { ...t, visibleCount: idx + 1 } : t)),
          );
        }, createStartMs + idx * createStepMs),
      );
    });

    const swarmStartMs = createStartMs + totalAgents * createStepMs + 350;
    timersRef.current.push(
      window.setTimeout(() => {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? { ...t, swarmLeadText: "Now let me assign parallel tasks to these subagents:" }
              : t,
          ),
        );
      }, swarmStartMs),
    );

    subagents.forEach((_, idx) => {
      timersRef.current.push(
        window.setTimeout(() => {
          setTurns((prev) =>
            prev.map((t) => (t.id === turnId ? { ...t, swarmVisibleCount: idx + 1 } : t)),
          );
        }, swarmStartMs + 350 + idx * 550),
      );
    });

    const swarmRunMs = swarmStartMs + 350 + totalAgents * 550 + 500;
    const progressStages: Record<string, Array<{ word: string; pct: number }>> = {
      diag: [
        { word: "Reading", pct: 25 },
        { word: "Profiling", pct: 55 },
        { word: "Analyzing", pct: 85 },
        { word: "Completed", pct: 100 },
      ],
      scout: [
        { word: "Searching", pct: 20 },
        { word: "Reading", pct: 55 },
        { word: "Summarizing", pct: 80 },
        { word: "Completed", pct: 100 },
      ],
      worker: [
        { word: "Branching", pct: 20 },
        { word: isReadOnly ? "Reading" : "Editing", pct: 50 },
        { word: isReadOnly ? "Reviewing" : "Patching", pct: 80 },
        { word: "Completed", pct: 100 },
      ],
      verifier: [
        { word: "Downloading", pct: 20 },
        { word: "Training", pct: 50 },
        { word: "Evaluating", pct: 80 },
        { word: "Completed", pct: 100 },
      ],
    };

    timersRef.current.push(
      window.setTimeout(() => {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  swarmStatus: "running",
                  subagents: t.subagents.map((a) => ({
                    ...a,
                    state: "running",
                    progress: 10,
                    actionWord: progressStages[a.id]?.[0]?.word ?? "Working",
                  })),
                }
              : t,
          ),
        );
      }, swarmRunMs),
    );

    const completedSet = new Set<string>();
    subagents.forEach((agent, idx) => {
      const stages = progressStages[agent.id] ?? [
        { word: "Working", pct: 40 },
        { word: "Reviewing", pct: 80 },
        { word: "Completed", pct: 100 },
      ];
      stages.forEach((stage, sIdx) => {
        const delay = swarmRunMs + 650 + sIdx * 850 + idx * 320;
        timersRef.current.push(
          window.setTimeout(() => {
            const isDone = stage.pct >= 100;
            if (isDone) completedSet.add(agent.id);
            const allDone = completedSet.size === totalAgents;

            setTurns((prev) =>
              prev.map((t) =>
                t.id === turnId
                  ? {
                      ...t,
                      swarmStatus: allDone ? "done" : "running",
                      subagents: t.subagents.map((a) =>
                        a.id === agent.id
                          ? {
                              ...a,
                              state: isDone ? "done" : "running",
                              progress: stage.pct,
                              actionWord: stage.word,
                            }
                          : a,
                      ),
                    }
                  : t,
              ),
            );
            if (allDone) {
              setRuns((prev) =>
                prev.map((r) => (r.id === newRunId ? { ...r, status: "success" } : r)),
              );
            }
          }, delay),
        );
      });
    });
  }

  function buildHistoryPayload() {
    return turns.slice(-6).map((t) => ({
      prompt: t.prompt,
      summary: t.leadText || t.swarmLeadText || "",
      changedFiles: t.subagents.flatMap((a) =>
        (a.briefLines ?? [])
          .filter((l) => l.startsWith("Changed files: "))
          .flatMap((l) => l.replace("Changed files: ", "").split(",").map((s) => s.trim())),
      ),
    }));
  }

  function looksLikeEditOrAction(text: string): boolean {
    return /\b(edit|fix|change|modify|patch|update|add|remove|delete|refactor|run|test|train|eval|implement|build|create|write)\b/i.test(
      text,
    );
  }

  async function launchFollowUpChat(promptText: string) {
    const turnId = `chat-${Date.now()}`;
    const folderForRun = targetFolder.trim();
    const history = buildHistoryPayload();

    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        targetFolder: folderForRun,
        prompt: promptText,
        thinkingTitle: "Replying with chat context…",
        thinkingLines: ["Reading prior conversation context…"],
        thinkingOpen: false,
        thinkingDone: false,
        leadText: "",
        timelineSteps: [],
        timelineVisibleCount: 0,
        expandedStepId: null,
        visibleCount: 0,
        swarmLeadText: "",
        swarmVisibleCount: 0,
        swarmStatus: "assigning",
        subagents: [],
        expandedAgentId: null,
      },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetFolder: folderForRun,
          message: promptText,
          planner,
          history,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; reply?: string; error?: string };
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                thinkingDone: true,
                thinkingTitle: data.ok ? "Answered directly" : "Reply failed",
                thinkingLines: [],
                leadText: data.ok
                  ? data.reply || "Done."
                  : `Error: ${data.error || "Could not get reply from Omega."}`,
              }
            : t,
        ),
      );
    } catch {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                thinkingDone: true,
                thinkingTitle: "API bridge unreachable",
                leadText: "Could not reach http://127.0.0.1:4177.",
              }
            : t,
        ),
      );
    }
  }

  async function launchLiveTurn(promptText: string) {
    const turnId = `t-${Date.now()}`;
    const shortTitle = promptText.length > 42 ? `${promptText.slice(0, 42)}...` : promptText;
    const folderForRun = targetFolder.trim();
    const tempRunId = `live-${Date.now()}`;
    const history = buildHistoryPayload();
    const isFollowUp = history.length > 0;

    setRuns((prev) => [
      { id: tempRunId, title: shortTitle, status: "running", group: "Today" },
      ...prev,
    ]);
    setActiveRunId(tempRunId);

    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        targetFolder: folderForRun,
        prompt: promptText,
        thinkingTitle: "Starting Omega orchestrator…",
        thinkingLines: [`Connecting to ${folderForRun}…`],
        thinkingOpen: true,
        thinkingDone: false,
        leadText: "",
        timelineSteps: [],
        timelineVisibleCount: 0,
        expandedStepId: null,
        visibleCount: 0,
        swarmLeadText: "",
        swarmVisibleCount: 0,
        swarmStatus: "assigning",
        subagents: [],
        expandedAgentId: null,
      },
    ]);

    try {
      const res = await fetch("/api/runs/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetFolder: folderForRun,
          objective: promptText,
          readOnly: isReadOnly,
          approvalMode,
          planner,
          history,
          maxCycles: approvalMode === "auto" ? 999 : 20,
          maxAgentsPerCycle: approvalMode === "auto" ? 24 : isFollowUp ? 6 : 12,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; runId?: string; error?: string };
      if (!res.ok || !data.ok || !data.runId) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  thinkingDone: true,
                  thinkingTitle: "Failed to start Omega run",
                  thinkingLines: [data.error || "Unknown error from /api/runs/start"],
                  leadText: data.error || "Could not start run.",
                }
              : t,
          ),
        );
        setRuns((prev) => prev.map((r) => (r.id === tempRunId ? { ...r, status: "error" } : r)));
        return;
      }

      const es = new EventSource(`/api/runs/${encodeURIComponent(data.runId)}/events`);
      sourcesRef.current.push(es);

      let finished = false;
      const pollTimer = window.setInterval(() => {
        if (finished) {
          window.clearInterval(pollTimer);
          return;
        }
        void fetch(`/api/runs/${encodeURIComponent(data.runId!)}/status`)
          .then((r) => (r.ok ? r.json() : null))
          .then((snap) => {
            if (!snap || !snap.runId) return;
            setTurns((prev) =>
              prev.map((t) => (t.id === turnId ? applyLiveSnapshotToTurn(t, snap as LiveRunSnapshot) : t)),
            );
            if (snap.done) {
              finished = true;
              window.clearInterval(pollTimer);
              setRuns((prev) =>
                prev.map((r) =>
                  r.id === tempRunId ? { ...r, status: snap.error ? "error" : "success" } : r,
                ),
              );
              es.close();
            }
          })
          .catch(() => {
            // Keep retrying while run is active
          });
      }, 2500);
      timersRef.current.push(pollTimer);

      const handleSnap = (ev: MessageEvent) => {
        const snap = JSON.parse(ev.data) as LiveRunSnapshot;
        setTurns((prev) => prev.map((t) => (t.id === turnId ? applyLiveSnapshotToTurn(t, snap) : t)));
      };

      es.addEventListener("snapshot", handleSnap);
      es.addEventListener("run_done", (ev) => {
        finished = true;
        window.clearInterval(pollTimer);
        handleSnap(ev as MessageEvent);
        setRuns((prev) => prev.map((r) => (r.id === tempRunId ? { ...r, status: "success" } : r)));
        es.close();
      });
      es.addEventListener("run_error", (ev) => {
        finished = true;
        window.clearInterval(pollTimer);
        handleSnap(ev as MessageEvent);
        setRuns((prev) => prev.map((r) => (r.id === tempRunId ? { ...r, status: "error" } : r)));
        es.close();
      });
      // Do not permanently close EventSource on transient proxy drops; let browser reconnect & fallback poll keep UI synced
    } catch {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                thinkingDone: true,
                thinkingTitle: "API bridge unreachable",
                thinkingLines: ["Start `npm run ui:api` in a terminal and try again."],
                leadText: "Could not reach http://127.0.0.1:4177.",
              }
            : t,
        ),
      );
      setRuns((prev) => prev.map((r) => (r.id === tempRunId ? { ...r, status: "error" } : r)));
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = objective.trim();
    if (!targetFolder.trim()) {
      setFolderError(true);
      setFolderPickerOpen(true);
      return;
    }
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    setFolderError(false);
    setObjective("");
    if (runMode === "live") {
      // On follow-up messages: answer questions directly from context; keep edits focused (no redundant full swarm)
      if (turns.length > 0 && !looksLikeEditOrAction(trimmed)) {
        void launchFollowUpChat(trimmed);
      } else {
        void launchLiveTurn(trimmed);
      }
    } else {
      launchDemoTurn(trimmed);
    }
  }

  async function handleStopRun(liveRunId: string | undefined) {
    if (!liveRunId) return;
    try {
      await fetch(`/api/runs/${encodeURIComponent(liveRunId)}/stop`, { method: "POST" });
      setRuns((prev) =>
        prev.map((r) => (r.id === liveRunId ? { ...r, status: "warning" } : r)),
      );
    } catch {
      // Ignore transient stop error
    }
  }

  async function handleResolveDecision(
    turnId: string,
    liveRunId: string | undefined,
    decisionId: string,
    status: "approved" | "steered" | "rejected",
    note: string,
  ) {
    if (!liveRunId) return;
    setResolvingDecisionId(decisionId);
    try {
      const res = await fetch(
        `/api/runs/${encodeURIComponent(liveRunId)}/decisions/${encodeURIComponent(decisionId)}/resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status, note }),
        },
      );
      if (res.ok) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  pendingDecisions: (t.pendingDecisions ?? []).filter((d) => d.id !== decisionId),
                }
              : t,
          ),
        );
      }
    } finally {
      setResolvingDecisionId(null);
    }
  }

  function toggleThinking(turnId: string) {
    setTurns((prev) =>
      prev.map((t) => (t.id === turnId ? { ...t, thinkingOpen: !t.thinkingOpen } : t)),
    );
  }

  function toggleStep(turnId: string, stepId: string) {
    setTurns((prev) =>
      prev.map((t) =>
        t.id === turnId
          ? { ...t, expandedStepId: t.expandedStepId === stepId ? null : stepId }
          : t,
      ),
    );
  }

  const activeLiveRunId = [...turns]
    .reverse()
    .find(
      (t) =>
        t.liveRunId &&
        !t.thinkingDone &&
        t.swarmStatus !== "done" &&
        !t.leadText.startsWith("Run failed:"),
    )?.liveRunId
    ?? [...turns]
      .reverse()
      .find(
        (t) =>
          t.liveRunId &&
          t.swarmStatus === "running" &&
          !t.leadText.startsWith("Run failed:"),
      )?.liveRunId;

  const composerBar = (
    <div className="w-full flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <FolderPickerPill
          value={targetFolder}
          onChange={(next) => {
            setTargetFolder(next);
            if (next.trim()) setFolderError(false);
          }}
          open={folderPickerOpen}
          onOpenChange={setFolderPickerOpen}
          error={folderError}
        />
        <div className="flex items-center gap-2">
          {runMode === "live" && (
            <div className="inline-flex items-center rounded-full border border-border-subtle bg-surface-secondary p-0.5 text-[11px] font-label">
              <button
                type="button"
                onClick={() => setPlanner("codex")}
                className={`rounded-full px-2.5 py-0.5 transition-colors ${
                  planner === "codex"
                    ? "bg-primary text-on-primary"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                Codex OAuth
              </button>
              <button
                type="button"
                onClick={() => setPlanner("claude")}
                className={`rounded-full px-2.5 py-0.5 transition-colors ${
                  planner === "claude"
                    ? "bg-primary text-on-primary"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                Claude
              </button>
            </div>
          )}
          <div className="inline-flex items-center rounded-full border border-border-subtle bg-surface-secondary p-0.5 text-[11px] font-label">
            <button
              type="button"
              onClick={() => setRunMode("live")}
              className={`rounded-full px-2.5 py-0.5 transition-colors ${
                runMode === "live"
                  ? "bg-primary text-on-primary"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Live
            </button>
            <button
              type="button"
              onClick={() => setRunMode("demo")}
              className={`rounded-full px-2.5 py-0.5 transition-colors ${
                runMode === "demo"
                  ? "bg-primary text-on-primary"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Demo
            </button>
          </div>
        </div>
      </div>
      <form
        onSubmit={handleSubmit}
        className="w-full bg-surface-secondary border border-border-subtle rounded-full px-space-3 py-2 flex items-center gap-space-2 focus-within:border-primary transition-colors duration-state-change"
      >
        <button
          type="button"
          onClick={() => setFolderPickerOpen((v) => !v)}
          title="Choose target repository folder"
          className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change shrink-0"
        >
          <Plus className="w-4 h-4" />
        </button>
        <input
          ref={inputRef}
          type="text"
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
          placeholder={
            targetFolder
              ? "How can Omega help you today?"
              : "Pick a repo folder above, then enter your objective…"
          }
          className="flex-1 bg-transparent border-0 text-body-md font-body text-text-primary placeholder:text-text-secondary focus:ring-0 focus:outline-none px-space-1"
        />
        <ApprovalModePill
          value={approvalMode}
          onChange={setApprovalMode}
          direction={turns.length === 0 ? "down" : "up"}
        />
        {activeLiveRunId && !objective.trim() ? (
          <button
            type="button"
            onClick={() => void handleStopRun(activeLiveRunId)}
            title="Stop active run"
            className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center hover:opacity-90 transition-opacity duration-state-change shrink-0"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            title="Launch research run"
            className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center hover:opacity-90 transition-opacity duration-state-change shrink-0"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        )}
      </form>
    </div>
  );

  return (
    <div className="h-screen w-full flex bg-surface overflow-hidden">
      {sidebarOpen && (
        <Sidebar
          runs={runs}
          activeRunId={activeRunId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSelectRun={(id) => void handleSelectRun(id)}
          onNewRun={resetComposer}
          onCollapse={() => setSidebarOpen(false)}
        />
      )}

      <main className="flex-1 h-screen flex flex-col justify-between bg-surface relative min-w-0">
        <header className="h-14 px-space-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-space-2">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                title="Expand sidebar"
                className="p-space-1.5 rounded-sm text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <div className="flex flex-col">
              <div className="flex items-center gap-space-2">
                <button
                  type="button"
                  onClick={() => setModeIndex((i) => (i + 1) % MODES.length)}
                  className="flex items-center gap-1.5 text-text-primary hover:text-primary transition-colors duration-state-change"
                >
                  <span className="font-headline text-headline-md">{MODES[modeIndex]}</span>
                  <ChevronDown className="w-4 h-4 text-text-secondary" />
                </button>
                <button
                  type="button"
                  onClick={resetComposer}
                  title="Add secondary agent"
                  className="p-1 rounded-xs text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                className="text-left font-label text-label-sm text-text-secondary hover:text-text-primary transition-colors duration-state-change"
              >
                Set as default
              </button>
            </div>
          </div>

          <div className="flex items-center gap-space-3">
            <button
              type="button"
              title="Run parameters"
              className="p-space-1.5 rounded-sm text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
            <div className="w-7 h-7 rounded-full bg-surface-elevated border border-border-subtle flex items-center justify-center text-text-secondary">
              <User className="w-4 h-4" />
            </div>
          </div>
        </header>

        {turns.length === 0 ? (
          <section className="flex-1 flex flex-col items-center justify-center px-space-6 pb-space-6">
            <div className="w-full max-w-2xl flex flex-col items-center gap-space-5">
              <div className="flex flex-col items-center text-center gap-space-2">
                <div className="flex items-center gap-space-3">
                  <span className="w-9 h-9 rounded-full bg-surface-secondary border border-border-subtle flex items-center justify-center">
                    <OmegaLogo className="w-5 h-5 text-primary" />
                  </span>
                  <h1 className="font-headline text-headline-lg text-text-primary">Omega Research</h1>
                </div>
                <p className="font-body text-body-md text-text-secondary max-w-lg text-pretty">
                  Submit a research or engineering objective to spawn autonomous agents and review validated diffs.
                </p>
              </div>

              {composerBar}

              <div className="w-full max-w-xl pt-space-1 flex flex-col gap-space-2">
                <div className="flex items-center gap-1.5 px-space-2 text-text-secondary">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span className="font-label text-label-sm">Suggested</span>
                </div>
                <div className="flex flex-col">
                  {SUGGESTED.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => fillPrompt(item.prompt)}
                      className="w-full text-left px-space-2 py-space-2 rounded-sm hover:bg-surface-secondary transition-colors duration-state-change group"
                    >
                      <div className="font-title text-title-sm text-text-primary group-hover:text-primary transition-colors duration-state-change">
                        {item.title}
                      </div>
                      <div className="font-body text-body-sm text-text-secondary">
                        {item.subtitle}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
        ) : (
          <>
            <div
              className="flex-1 overflow-y-auto px-space-6 py-space-4 pb-32"
              style={{ scrollbarGutter: "stable" }}
            >
              <div className="mx-auto w-full max-w-2xl flex flex-col gap-space-6">
                {turns.map((turn) => (
                  <div key={turn.id} className="flex flex-col gap-space-4">
                    <div className="flex flex-col items-end gap-1.5">
                      {turn.targetFolder && (
                        <span
                          title={turn.targetFolder}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-secondary/70 px-2.5 py-0.5 font-mono text-[11px] text-text-secondary max-w-[82%] truncate"
                        >
                          <FolderOpen className="w-3 h-3 shrink-0" />
                          <span className="truncate">{turn.targetFolder}</span>
                        </span>
                      )}
                      <div className="max-w-[82%] rounded-lg bg-surface-secondary border border-border-subtle px-space-4 py-space-3 font-body text-body-md text-text-primary leading-relaxed">
                        {turn.prompt}
                      </div>
                    </div>

                    <div className="flex items-start gap-space-3">
                      <span className="mt-0.5 w-7 h-7 rounded-full bg-primary-container border border-primary/40 flex items-center justify-center shrink-0">
                        <OmegaLogo className="w-3.5 h-3.5 text-primary" />
                      </span>

                      <div className="flex-1 min-w-0 flex flex-col gap-space-3">
                        <ThinkingCard
                          title={turn.thinkingTitle}
                          lines={turn.thinkingLines}
                          open={turn.thinkingOpen}
                          done={turn.thinkingDone}
                          onToggle={() => toggleThinking(turn.id)}
                        />

                        {turn.leadText && (
                          <div className="font-body text-body-md text-text-primary leading-relaxed">
                            <ChatMarkdown text={turn.leadText} />
                          </div>
                        )}

                        {(turn.timelineVisibleCount > 0 || turn.visibleCount > 0) && (
                          <SubagentRoster
                            steps={turn.timelineSteps.slice(0, turn.timelineVisibleCount)}
                            expandedStepId={turn.expandedStepId}
                            onToggleStep={(stepId) => toggleStep(turn.id, stepId)}
                            agents={
                              turn.waves && turn.waves.length > 0
                                ? turn.waves[0].agents
                                : turn.subagents.slice(0, turn.visibleCount)
                            }
                            selectedAgentId={
                              sidePanel?.kind === "badge" && sidePanel.turnId === turn.id
                                ? sidePanel.agentId
                                : null
                            }
                            onSelectAgent={(agentId) =>
                              openAgentBadge(
                                turn.id,
                                agentId,
                                turn.waves && turn.waves.length > 0 ? turn.waves[0].index : undefined,
                              )
                            }
                          />
                        )}

                        {turn.waves && turn.waves.length > 0 ? (
                          <div className="flex flex-col gap-4 mt-space-1">
                            {turn.waves.map((wave, wi) => (
                              <div key={wave.index} className="flex flex-col gap-2.5">
                                {wi > 0 && (() => {
                                  const waveKey = `${turn.id}-${wave.index}`;
                                  const isOpen = Boolean(openWaveThoughts[waveKey]);
                                  return (
                                    <>
                                      <ThinkingCard
                                        title={
                                          wave.status === "done"
                                            ? `Completed wave ${wave.index}`
                                            : `Running wave ${wave.index}`
                                        }
                                        lines={
                                          wave.reasoningSummary
                                            ? [wave.reasoningSummary]
                                            : ["Continuing autonomous verification…"]
                                        }
                                        open={isOpen}
                                        done={wave.status === "done"}
                                        onToggle={() =>
                                          setOpenWaveThoughts((prev) => ({
                                            ...prev,
                                            [waveKey]: !prev[waveKey],
                                          }))
                                        }
                                      />
                                      {wave.reasoningSummary && (
                                        <p className="font-body text-[13.5px] text-text-primary/95 leading-relaxed pt-1">
                                          {wave.reasoningSummary}
                                        </p>
                                      )}
                                      <SubagentRoster
                                        steps={[]}
                                        expandedStepId={null}
                                        onToggleStep={() => {}}
                                        agents={wave.agents}
                                        selectedAgentId={
                                          sidePanel?.kind === "badge" &&
                                          sidePanel.turnId === turn.id &&
                                          sidePanel.waveIndex === wave.index
                                            ? sidePanel.agentId
                                            : null
                                        }
                                        onSelectAgent={(agentId) =>
                                          openAgentBadge(turn.id, agentId, wave.index)
                                        }
                                      />
                                    </>
                                  );
                                })()}
                                <AgentSwarmBoard
                                  agents={wave.agents}
                                  totalTasks={wave.agents.length}
                                  status={wave.status}
                                  onSelectAgent={(agentId) => openAgentWindow(turn.id, agentId, wave.index)}
                                />
                                {wave.agents.some((a) => a.state === "done" && a.task) && (
                                  <div className="flex flex-col gap-2 pl-1 pt-1">
                                    {wave.agents
                                      .filter((a) => a.state === "done" && a.task)
                                      .map((a) => (
                                        <div
                                          key={`${wave.index}-${a.id}-upd`}
                                          className="font-body text-[12.5px] leading-relaxed text-text-secondary"
                                        >
                                          <ChatMarkdown text={`**${a.name}:** ${a.task}`} />
                                        </div>
                                      ))}
                                  </div>
                                )}
                                {wave.reflection && (
                                  <div className="font-body text-[13px] text-text-primary/95 leading-relaxed pl-3 pt-1 border-l border-white/[0.12]">
                                    <ChatMarkdown text={wave.reflection} />
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          turn.swarmLeadText && (
                            <>
                              <p className="font-body text-body-md text-text-primary leading-relaxed mt-space-1">
                                {turn.swarmLeadText}
                              </p>
                              <AgentSwarmBoard
                                agents={turn.subagents.slice(0, turn.swarmVisibleCount)}
                                totalTasks={turn.subagents.length}
                                status={turn.swarmStatus}
                                onSelectAgent={(agentId) => openAgentWindow(turn.id, agentId)}
                              />
                            </>
                          )
                        )}

                        {turn.liveRunId && turn.swarmStatus === "running" && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => void handleStopRun(turn.liveRunId)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-1.5 font-label text-label-sm text-text-secondary hover:text-error hover:border-error/60 transition-colors"
                            >
                              Stop run
                            </button>
                          </div>
                        )}

                        {turn.liveRunId &&
                          turn.leadText.startsWith("Run failed:") && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => void handleResumeRun(turn.id, turn.liveRunId)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-elevated px-3 py-1.5 font-label text-label-sm text-text-primary hover:border-primary transition-colors"
                              >
                                Resume from checkpoint
                              </button>
                            </div>
                          )}

                        {turn.pendingDecisions && turn.pendingDecisions.length > 0 && (
                          <div className="flex flex-col gap-2.5 mt-1">
                            {turn.pendingDecisions.map((decision) => (
                              <ApprovalCard
                                key={decision.id}
                                decision={decision}
                                busy={resolvingDecisionId === decision.id}
                                onResolve={(decisionId, status, note) =>
                                  void handleResolveDecision(
                                    turn.id,
                                    turn.liveRunId,
                                    decisionId,
                                    status,
                                    note,
                                  )
                                }
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>
            </div>

            <div className="px-space-6 pb-space-3 pt-space-2 shrink-0">
              <div className="mx-auto w-full max-w-2xl">{composerBar}</div>
            </div>
          </>
        )}

        <div className="px-space-5 py-space-3 flex items-center justify-end shrink-0">
          <button
            type="button"
            title="Workspace shortcuts"
            className="w-7 h-7 rounded-full bg-surface-secondary border border-border-subtle flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors duration-state-change"
          >
            <Command className="w-3.5 h-3.5" />
          </button>
        </div>
      </main>

      {sidePanel && (() => {
        const activeTurn = turns.find((t) => t.id === sidePanel.turnId);
        if (!activeTurn) return null;

        // Resolve the exact wave's agent list so clicking Wave 1 agents ALWAYS shows Wave 1 (even after Wave 2 spawns)
        const targetWave =
          sidePanel.waveIndex !== undefined
            ? activeTurn.waves?.find((w) => w.index === sidePanel.waveIndex)
            : activeTurn.waves?.find((w) => w.agents.some((a) => a.id === sidePanel.agentId));
        const panelAgents = targetWave
          ? targetWave.agents
          : activeTurn.subagents.slice(0, activeTurn.swarmVisibleCount || activeTurn.subagents.length);

        if (sidePanel.kind === "badge") {
          const idx = panelAgents.findIndex((a) => a.id === sidePanel.agentId);
          const agent = idx >= 0 ? panelAgents[idx] : panelAgents[0];
          if (!agent) return null;
          return (
            <AgentBadgePanel
              agent={agent}
              index={Math.max(0, idx)}
              total={panelAgents.length}
              canOpenWindow={panelAgents.length > 0}
              onOpenWindow={() => openAgentWindow(activeTurn.id, agent.id, targetWave?.index)}
              onClose={() => setSidePanel(null)}
            />
          );
        }

        if (panelAgents.length === 0) return null;
        return (
          <AgentWindowPanel
            agents={panelAgents}
            selectedAgentId={sidePanel.agentId}
            onSelectAgent={(agentId) =>
              setSidePanel({
                kind: "window",
                turnId: activeTurn.id,
                agentId,
                waveIndex: targetWave?.index,
              })
            }
            onClose={() => setSidePanel(null)}
          />
        );
      })()}
    </div>
  );
}
