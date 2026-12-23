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
import { AttachMenuButton, type UploadedAttachment } from "@/components/AttachMenuButton";
// import { MorningReportCard } from "@/components/MorningReportCard";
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
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [isChatStreaming, setIsChatStreaming] = useState(false);
  const chatAbortRef = useRef<AbortController | null>(null);
  const [activeRunId, setActiveRunId] = useState("");
  const [turns, setTurns] = useState<DemoTurn[]>([]);
  const [runs, setRuns] = useState<RunItem[]>([]);
  const [sidePanel, setSidePanel] = useState<{
    kind: "badge" | "window";
    turnId: string;
    agentId: string;
    waveIndex?: number;
  } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  }, [objective]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const sourcesRef = useRef<EventSource[]>([]);
  const hydratedChatRef = useRef(false);

  // Restore last target folder and chat thread on reload
  useEffect(() => {
    try {
      const savedFolder = window.localStorage.getItem("hypo-last-folder") || "";
      if (savedFolder && !targetFolder) {
        setTargetFolder(savedFolder);
      }
      const key = `hypo-chat-turns:${savedFolder || "global"}`;
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          setTurns(parsed as DemoTurn[]);
        }
      }
    } catch {
      // Ignore corrupt localStorage
    } finally {
      hydratedChatRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist normal chat & active thread automatically across refreshes
  useEffect(() => {
    if (!hydratedChatRef.current) return;
    try {
      const folder = targetFolder.trim();
      if (folder) {
        window.localStorage.setItem("hypo-last-folder", folder);
      }
      const key = `hypo-chat-turns:${folder || "global"}`;
      if (turns.length === 0) {
        window.localStorage.removeItem(key);
      } else {
        // Keep last 40 turns so localStorage never overflows
        window.localStorage.setItem(key, JSON.stringify(turns.slice(-40)));
      }
    } catch {
      // Ignore quota errors
    }
  }, [turns, targetFolder]);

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

  function refreshSavedRuns(folder = targetFolder) {
    if (runMode === "demo") {
      setRuns(INITIAL_RUNS);
      return;
    }
    if (!folder.trim()) {
      setRuns([]);
      return;
    }
    void fetch(`/api/runs/list?targetFolder=${encodeURIComponent(folder.trim())}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; runs?: Array<{ runId: string; title: string; status: string }> } | null) => {
        if (!data?.ok || !Array.isArray(data.runs)) {
          setRuns([]);
          return;
        }
        const mapped: RunItem[] = data.runs.map((item) => ({
          id: item.runId,
          title: item.title,
          status:
            item.status === "completed"
              ? "success"
              : item.status === "failed" || item.status === "aborted"
                ? "error"
                : item.status === "paused_decision" || item.status === "interrupted"
                  ? "warning"
                  : "running",
          group: "Today",
        }));
        setRuns(mapped);
      })
      .catch(() => {
        // API server may not be started yet
      });
  }

  async function handleDeleteRun(runId: string) {
    if (runMode === "demo") {
      setRuns((prev) => prev.filter((r) => r.id !== runId));
      return;
    }
    if (!targetFolder.trim()) return;
    try {
      const res = await fetch(
        `/api/runs/${encodeURIComponent(runId)}?targetFolder=${encodeURIComponent(targetFolder.trim())}`,
        { method: "DELETE" },
      );
      if (!res.ok) return;
      setRuns((prev) => prev.filter((r) => r.id !== runId));
      if (activeRunId === runId) {
        clearTimers();
        setActiveRunId("");
        setTurns([]);
        setSidePanel(null);
      }
    } catch {
      // Ignore transient delete error
    }
  }

  // Load real saved runs from disk whenever mode or target folder changes
  useEffect(() => {
    refreshSavedRuns(targetFolder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      if (snap.approvalMode) setApprovalMode(snap.approvalMode);
      if (snap.planner) setPlanner(snap.planner);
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
    try {
      window.localStorage.removeItem(`hypo-chat-turns:${targetFolder.trim() || "global"}`);
    } catch {
      // Ignore storage error
    }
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
    return turns.slice(-6).map((t) => {
      const waveSummaries = (t.waves ?? [])
        .flatMap((w) => [
          ...w.agents.flatMap((a) => {
            if (a.state !== "done") return [];
            const lines: string[] = [];
            if (a.task) lines.push(`${a.name}: ${a.task}`);
            const findingsEntry = (a.liveEntries ?? []).find(
              (e) => e.type === "tool" && e.label.startsWith("Findings"),
            );
            if (findingsEntry && findingsEntry.type === "tool" && findingsEntry.output) {
              lines.push(`${a.name} findings:\n${findingsEntry.output.slice(0, 900)}`);
            }
            return lines;
          }),
          ...(w.reflection ? [`Wave ${w.index} summary: ${w.reflection}`] : []),
        ]);
      const summaryParts = [
        waveSummaries.length > 0 ? waveSummaries.join("\n") : (t.leadText || t.swarmLeadText || ""),
      ];
      return {
        prompt: t.prompt,
        summary: summaryParts.filter(Boolean).join("\n"),
        changedFiles: t.subagents.flatMap((a) =>
          (a.briefLines ?? [])
            .filter((l) => l.startsWith("Changed files: "))
            .flatMap((l) => l.replace("Changed files: ", "").split(",").map((s) => s.trim())),
        ),
      };
    });
  }

  async function handleFilesSelected(files: FileList) {
    setUploadingFiles(true);
    try {
      const uploaded: UploadedAttachment[] = [];
      for (const file of Array.from(files)) {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const contentBase64 = btoa(binary);
        const res = await fetch("/api/uploads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: file.name,
            contentBase64,
            targetFolder: targetFolder.trim(),
          }),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as UploadedAttachment & { ok?: boolean };
        if (data.ok) uploaded.push(data);
      }
      if (uploaded.length > 0) {
        setAttachments((prev) => [...prev, ...uploaded]);
      }
    } finally {
      setUploadingFiles(false);
    }
  }

  async function sendLiveMessage(promptText: string, attached: UploadedAttachment[] = []) {
    const turnId = `t-${Date.now()}`;
    const folderForRun = targetFolder.trim();
    const history = buildHistoryPayload();
    const resumableTurn = [...turns]
      .reverse()
      .find(
        (t) =>
          t.liveRunId &&
          (t.thinkingTitle.toLowerCase().includes("stopped") ||
            t.thinkingTitle.toLowerCase().includes("interrupted") ||
            t.leadText.startsWith("Run failed:")),
      );
    const runningTurn = [...turns]
      .reverse()
      .find(
        (t) =>
          t.liveRunId &&
          !t.thinkingDone &&
          t.swarmStatus !== "done" &&
          !t.leadText.startsWith("Run failed:"),
      ) ?? [...turns]
      .reverse()
      .find(
        (t) =>
          t.liveRunId &&
          t.swarmStatus === "running" &&
          !t.leadText.startsWith("Run failed:"),
      );

    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        targetFolder: folderForRun,
        prompt: promptText,
        thinkingTitle: "Thinking…",
        thinkingLines: ["Deciding whether to answer directly or launch agents…"],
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

    const controller = new AbortController();
    chatAbortRef.current = controller;
    setIsChatStreaming(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          targetFolder: folderForRun,
          message: promptText,
          planner,
          history,
          attachments: attached,
          resumableRunId: resumableTurn?.liveRunId,
          resumableRunSummary: resumableTurn?.prompt,
          activeRunId: runningTurn?.liveRunId,
          activeRunSummary: runningTurn?.prompt,
          stream: true,
        }),
      });

      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuf = "";
        let streamed = "";
        let finalEvent: {
          ok?: boolean;
          action?: "reply" | "launch_swarm" | "resume_swarm" | "stop_swarm";
          runId?: string;
          reply?: string;
          error?: string;
        } | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const frames = sseBuf.split("\n\n");
          sseBuf = frames.pop() ?? "";
          for (const frame of frames) {
            const lines = frame.split("\n");
            let eventName = "message";
            let dataLine = "";
            for (const ln of lines) {
              if (ln.startsWith("event:")) eventName = ln.slice(6).trim();
              else if (ln.startsWith("data:")) dataLine += ln.slice(5).trim();
            }
            if (!dataLine) continue;
            const payload = JSON.parse(dataLine) as {
              text?: string;
              title?: string;
              line?: string;
              ok?: boolean;
              action?: "reply" | "launch_swarm" | "resume_swarm" | "stop_swarm";
              runId?: string;
              reply?: string;
              error?: string;
            };
            if (eventName === "status") {
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === turnId
                    ? {
                        ...t,
                        thinkingDone: false,
                        thinkingTitle: payload.title || "Searching web…",
                        thinkingLines: payload.line ? [payload.line] : t.thinkingLines,
                      }
                    : t,
                ),
              );
            } else if (eventName === "delta" && payload.text) {
              streamed += payload.text;
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === turnId
                    ? {
                        ...t,
                        thinkingDone: true,
                        thinkingTitle: "Answered directly",
                        thinkingLines: [],
                        leadText: streamed,
                      }
                    : t,
                ),
              );
            } else if (eventName === "done" || eventName === "error") {
              finalEvent = payload;
            }
          }
        }

        if (!finalEvent || finalEvent.ok === false) {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    thinkingDone: true,
                    thinkingTitle: "Reply failed",
                    thinkingLines: [],
                    leadText: `Error: ${finalEvent?.error || "Could not get reply from Omega."}`,
                  }
                : t,
            ),
          );
          return;
        }
        if (finalEvent.action === "stop_swarm" && finalEvent.runId) {
          setRuns((prev) => prev.map((r) => (r.id === finalEvent!.runId ? { ...r, status: "warning" } : r)));
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    thinkingDone: true,
                    thinkingTitle: "Stop requested",
                    thinkingLines: [],
                    leadText: finalEvent?.reply || "Stopping the active agent swarm cleanly.",
                  }
                : t,
            ),
          );
          return;
        }
        if (finalEvent.action === "resume_swarm" && resumableTurn?.liveRunId) {
          const maxWave = (resumableTurn.waves ?? []).reduce((m, w) => Math.max(m, w.index), 0);
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    thinkingDone: true,
                    thinkingTitle: "Resumed from checkpoint",
                    thinkingLines: [],
                    resumedFromTurnId: resumableTurn.id,
                    resumeAfterWave: maxWave,
                    leadText: `Resuming agent swarm \`${resumableTurn.liveRunId}\` from checkpoint.`,
                  }
                : t,
            ),
          );
          await handleResumeRun(resumableTurn.id, resumableTurn.liveRunId);
          return;
        }
        if (finalEvent.action === "launch_swarm") {
          await launchLiveTurn(promptText, turnId, attached);
          return;
        }
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  thinkingDone: true,
                  thinkingTitle: "Answered directly",
                  thinkingLines: [],
                  leadText: finalEvent?.reply || streamed || "Done.",
                }
              : t,
          ),
        );
        return;
      }

      const data = (await res.json()) as {
        ok?: boolean;
        action?: "reply" | "launch_swarm" | "resume_swarm";
        runId?: string;
        reply?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  thinkingDone: true,
                  thinkingTitle: "Reply failed",
                  thinkingLines: [],
                  leadText: `Error: ${data.error || "Could not get reply from Omega."}`,
                }
              : t,
          ),
        );
        return;
      }

      if (data.action === "resume_swarm" && resumableTurn?.liveRunId) {
        const maxWave = (resumableTurn.waves ?? []).reduce((m, w) => Math.max(m, w.index), 0);
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  thinkingDone: true,
                  thinkingTitle: "Resumed from checkpoint",
                  thinkingLines: [],
                  resumedFromTurnId: resumableTurn.id,
                  resumeAfterWave: maxWave,
                  leadText: `Resuming agent swarm \`${resumableTurn.liveRunId}\` from checkpoint.`,
                }
              : t,
          ),
        );
        await handleResumeRun(resumableTurn.id, resumableTurn.liveRunId);
        return;
      }

      if (data.action === "launch_swarm") {
        await launchLiveTurn(promptText, turnId, attached);
        return;
      }

      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                thinkingDone: true,
                thinkingTitle: "Answered directly",
                thinkingLines: [],
                leadText: data.reply || "Done.",
              }
            : t,
        ),
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  thinkingDone: true,
                  thinkingTitle: "Stopped",
                  thinkingLines: [],
                }
              : t,
          ),
        );
        return;
      }
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                thinkingDone: true,
                thinkingTitle: "API bridge unreachable",
                thinkingLines: [],
                leadText: "Could not reach http://127.0.0.1:4177.",
              }
            : t,
        ),
      );
    } finally {
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
      }
      setIsChatStreaming(false);
    }
  }

  async function launchLiveTurn(
    promptText: string,
    existingTurnId?: string,
    attached: UploadedAttachment[] = [],
  ) {
    const turnId = existingTurnId ?? `t-${Date.now()}`;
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

    if (existingTurnId) {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === existingTurnId
            ? {
                ...t,
                thinkingTitle: "Starting Omega orchestrator…",
                thinkingLines: [`Connecting to ${folderForRun}…`],
                thinkingOpen: true,
                thinkingDone: false,
              }
            : t,
        ),
      );
    } else {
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
    }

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
          attachments: attached,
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
        const qs = folderForRun ? `?targetFolder=${encodeURIComponent(folderForRun)}` : "";
        void fetch(`/api/runs/${encodeURIComponent(data.runId!)}/status${qs}`)
          .then(async (r) => {
            if (r.status === 404) {
              finished = true;
              window.clearInterval(pollTimer);
              es.close();
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === turnId
                    ? {
                        ...t,
                        thinkingDone: true,
                        thinkingTitle: "Interrupted — checkpoint saved",
                        swarmStatus: "done",
                      }
                    : t,
                ),
              );
              setRuns((prev) =>
                prev.map((run) => (run.id === tempRunId ? { ...run, status: "warning" } : run)),
              );
              return null;
            }
            return r.ok ? r.json() : null;
          })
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
            // Keep retrying while backend comes back online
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
    const pendingAttachments = attachments;
    setAttachments([]);
    setObjective("");
    if (runMode === "live") {
      // Let Omega itself decide whether to reply directly or launch the agent swarm (no regex/string matching)
      void sendLiveMessage(trimmed, pendingAttachments);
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
      {attachments.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-1">
          {attachments.map((att, idx) => (
            <span
              key={`${att.savedPath}-${idx}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-secondary px-2.5 py-0.5 font-mono text-[11px] text-text-primary"
            >
              <span className="max-w-[160px] truncate">{att.name}</span>
              <span className="text-text-secondary">
                {att.bytes >= 1024 * 1024
                  ? `${(att.bytes / (1024 * 1024)).toFixed(1)} MB`
                  : `${Math.max(1, Math.round(att.bytes / 1024))} KB`}
              </span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                className="text-text-secondary hover:text-text-primary ml-0.5"
                title="Remove attachment"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <form
        onSubmit={handleSubmit}
        className="w-full bg-surface-secondary border border-border-subtle rounded-2xl px-space-3 pt-2.5 pb-2 flex flex-col gap-2 focus-within:border-primary transition-colors duration-state-change"
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={
            targetFolder
              ? "How can Omega help you today?"
              : "Pick a repo folder above, then enter your objective…"
          }
          className="w-full resize-none bg-transparent border-0 text-body-md font-body text-text-primary placeholder:text-text-secondary focus:ring-0 focus:outline-none px-space-1 leading-relaxed max-h-44 overflow-y-auto whitespace-pre-wrap break-words"
        />
        <div className="flex items-center justify-between gap-space-2">
          <AttachMenuButton
            direction={turns.length === 0 ? "down" : "up"}
            busy={uploadingFiles}
            onFilesSelected={(files) => void handleFilesSelected(files)}
            onPickFolder={() => setFolderPickerOpen(true)}
          />
          <div className="flex items-center gap-space-2">
            <ApprovalModePill
              value={approvalMode}
              onChange={setApprovalMode}
              direction={turns.length === 0 ? "down" : "up"}
            />
            {(activeLiveRunId || isChatStreaming) && !objective.trim() ? (
              <button
                type="button"
                onClick={() => {
                  if (isChatStreaming && chatAbortRef.current) {
                    chatAbortRef.current.abort();
                  } else {
                    void handleStopRun(activeLiveRunId);
                  }
                }}
                title={isChatStreaming ? "Stop streaming reply" : "Stop active run"}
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
          </div>
        </div>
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
          repoLabel={targetFolder.trim() ? targetFolder.trim().split(/[\\/]/).pop() : undefined}
          hasFolder={Boolean(targetFolder.trim())}
          onSearchChange={setSearchQuery}
          onSelectRun={(id) => void handleSelectRun(id)}
          onDeleteRun={(id) => void handleDeleteRun(id)}
          onRefreshRuns={() => refreshSavedRuns(targetFolder)}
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
                {turns.map((turn, ti) => {
                  const sourceTurn = turn.resumedFromTurnId
                    ? turns.find((x) => x.id === turn.resumedFromTurnId)
                    : undefined;
                  const waveOwnerTurn = sourceTurn ?? turn;
                  const resumeTurnsForOwner = turns
                    .slice(sourceTurn ? turns.indexOf(sourceTurn) + 1 : ti + 1)
                    .filter(
                      (x) =>
                        x.resumedFromTurnId === waveOwnerTurn.id &&
                        typeof x.resumeAfterWave === "number",
                    );
                  const allOwnerWaves = waveOwnerTurn.waves ?? [];
                  let displayWaves = allOwnerWaves;
                  let showPlanningHere = Boolean(
                    turn.liveRunId &&
                      turn.swarmStatus !== "done" &&
                      !turn.leadText.startsWith("Run failed:") &&
                      allOwnerWaves.length > 0 &&
                      allOwnerWaves[allOwnerWaves.length - 1].status === "done",
                  );

                  if (sourceTurn && typeof turn.resumeAfterWave === "number") {
                    const myResumeIdx = resumeTurnsForOwner.findIndex((x) => x.id === turn.id);
                    const nextResumeAfter =
                      myResumeIdx >= 0 && myResumeIdx + 1 < resumeTurnsForOwner.length
                        ? resumeTurnsForOwner[myResumeIdx + 1].resumeAfterWave
                        : undefined;
                    displayWaves = allOwnerWaves.filter(
                      (w) =>
                        w.index > turn.resumeAfterWave! &&
                        (nextResumeAfter === undefined || w.index <= nextResumeAfter),
                    );
                    showPlanningHere = Boolean(
                      nextResumeAfter === undefined &&
                        sourceTurn.liveRunId &&
                        sourceTurn.swarmStatus !== "done" &&
                        !sourceTurn.leadText.startsWith("Run failed:") &&
                        allOwnerWaves.length > 0 &&
                        allOwnerWaves[allOwnerWaves.length - 1].status === "done",
                    );
                  } else if (resumeTurnsForOwner.length > 0 && typeof resumeTurnsForOwner[0].resumeAfterWave === "number") {
                    displayWaves = allOwnerWaves.filter(
                      (w) => w.index <= resumeTurnsForOwner[0].resumeAfterWave!,
                    );
                    showPlanningHere = false;
                  }

                  return (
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
                        {(turn.thinkingLines.length > 0 || !turn.thinkingDone) && (
                          <ThinkingCard
                            title={turn.thinkingTitle}
                            lines={turn.thinkingLines}
                            open={turn.thinkingOpen}
                            done={turn.thinkingDone}
                            onToggle={() => toggleThinking(turn.id)}
                          />
                        )}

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

                        {displayWaves.length > 0 ? (
                          <div className="flex flex-col gap-4 mt-space-1">
                            {displayWaves.map((wave, wi) => (
                              <div key={wave.index} className="flex flex-col gap-2.5">
                                {(wi > 0 || Boolean(sourceTurn)) && (() => {
                                  const waveKey = `${waveOwnerTurn.id}-${wave.index}`;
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
                                          sidePanel.turnId === waveOwnerTurn.id &&
                                          sidePanel.waveIndex === wave.index
                                            ? sidePanel.agentId
                                            : null
                                        }
                                        onSelectAgent={(agentId) =>
                                          openAgentBadge(waveOwnerTurn.id, agentId, wave.index)
                                        }
                                      />
                                    </>
                                  );
                                })()}
                                <AgentSwarmBoard
                                  agents={wave.agents}
                                  totalTasks={wave.agents.length}
                                  status={wave.status}
                                  onSelectAgent={(agentId) => openAgentWindow(waveOwnerTurn.id, agentId, wave.index)}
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
                            {showPlanningHere && (() => {
                                const nextWaveNum = allOwnerWaves.length + 1;
                                const nextWaveKey = `${waveOwnerTurn.id}-planning-${nextWaveNum}`;
                                const priorRoleKeys = new Set<string>();
                                for (const pw of allOwnerWaves) {
                                  for (const pa of pw.agents) {
                                    priorRoleKeys.add(`${pa.name} — ${pa.role}`.toLowerCase());
                                    priorRoleKeys.add(pa.role.toLowerCase());
                                  }
                                }
                                const designLines = Array.from(
                                  new Set(
                                    waveOwnerTurn.timelineSteps
                                      .filter((s) => s.label === "Designing agent" && s.subject)
                                      .map((s) => s.subject!.trim())
                                      .filter((subj) => !priorRoleKeys.has(subj.toLowerCase()))
                                      .map((subj) => `Designing agent: ${subj}`),
                                  ),
                                );
                                const lines =
                                  designLines.length > 0
                                    ? designLines
                                    : [`Evaluating wave ${allOwnerWaves.length} findings and designing wave ${nextWaveNum} specialists…`];
                                const isOpen =
                                  openWaveThoughts[nextWaveKey] !== undefined
                                    ? openWaveThoughts[nextWaveKey]
                                    : true;
                                return (
                                  <ThinkingCard
                                    key={nextWaveKey}
                                    title={`Planning wave ${nextWaveNum}…`}
                                    lines={lines}
                                    open={isOpen}
                                    done={false}
                                    onToggle={() =>
                                      setOpenWaveThoughts((prev) => ({
                                        ...prev,
                                        [nextWaveKey]: !isOpen,
                                      }))
                                    }
                                  />
                                );
                              })()}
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

                        {turn.liveRunId &&
                          (turn.leadText.startsWith("Run failed:") ||
                            turn.leadText.includes("interrupted") ||
                            turn.thinkingTitle.startsWith("Interrupted")) && (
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

                        {/* {turn.liveRunId &&
                          turn.thinkingDone &&
                          turn.swarmStatus === "done" && (
                            <MorningReportCard runId={turn.liveRunId} />
                          )} */}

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
                  );
                })}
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
