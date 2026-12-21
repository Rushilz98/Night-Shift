"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  Command,
  PanelLeftOpen,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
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

export default function HomePage() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [modeIndex, setModeIndex] = useState(0);
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [objective, setObjective] = useState("");
  const [activeRunId, setActiveRunId] = useState("r1");
  const [turns, setTurns] = useState<DemoTurn[]>([]);
  const [runs, setRuns] = useState<RunItem[]>(INITIAL_RUNS);
  const [sidePanel, setSidePanel] = useState<{
    kind: "badge" | "window";
    turnId: string;
    agentId: string;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns]);

  function clearTimers() {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }

  function resetComposer() {
    clearTimers();
    setTurns([]);
    setSidePanel(null);
    setObjective("");
    inputRef.current?.focus();
  }

  function openAgentBadge(turnId: string, agentId: string) {
    setSidebarOpen(false);
    setSidePanel({ kind: "badge", turnId, agentId });
  }

  function openAgentWindow(turnId: string, agentId: string) {
    setSidebarOpen(false);
    setSidePanel({ kind: "window", turnId, agentId });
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
    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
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

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = objective.trim();
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    setObjective("");
    launchDemoTurn(trimmed);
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

  const composerBar = (
    <form
      onSubmit={handleSubmit}
      className="w-full bg-surface-secondary border border-border-subtle rounded-full px-space-3 py-2 flex items-center gap-space-2 focus-within:border-primary transition-colors duration-state-change"
    >
      <button
        type="button"
        title="Attach repository files"
        className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change shrink-0"
      >
        <Plus className="w-4 h-4" />
      </button>
      <input
        ref={inputRef}
        type="text"
        value={objective}
        onChange={(e) => setObjective(e.target.value)}
        placeholder="How can Omega help you today?"
        className="flex-1 bg-transparent border-0 text-body-md font-body text-text-primary placeholder:text-text-secondary focus:ring-0 focus:outline-none px-space-1"
      />
      <button
        type="button"
        onClick={() => setIsReadOnly((v) => !v)}
        title="Toggle read-only audit mode"
        className={`w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-elevated transition-colors duration-state-change shrink-0 ${
          isReadOnly ? "text-primary bg-primary-container" : "text-text-secondary hover:text-text-primary"
        }`}
      >
        <ShieldCheck className="w-4 h-4" />
      </button>
      <button
        type="submit"
        title="Launch research run"
        className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center hover:opacity-90 transition-opacity duration-state-change shrink-0"
      >
        <ArrowUp className="w-4 h-4" />
      </button>
    </form>
  );

  return (
    <div className="h-screen w-full flex bg-surface overflow-hidden">
      {sidebarOpen && (
        <Sidebar
          runs={runs}
          activeRunId={activeRunId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSelectRun={setActiveRunId}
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
                    <div className="flex justify-end">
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
                          <p className="font-body text-body-md text-text-primary leading-relaxed">
                            {turn.leadText}
                          </p>
                        )}

                        {(turn.timelineVisibleCount > 0 || turn.visibleCount > 0) && (
                          <SubagentRoster
                            steps={turn.timelineSteps.slice(0, turn.timelineVisibleCount)}
                            expandedStepId={turn.expandedStepId}
                            onToggleStep={(stepId) => toggleStep(turn.id, stepId)}
                            agents={turn.subagents.slice(0, turn.visibleCount)}
                            selectedAgentId={
                              sidePanel?.kind === "badge" && sidePanel.turnId === turn.id
                                ? sidePanel.agentId
                                : null
                            }
                            onSelectAgent={(agentId) => openAgentBadge(turn.id, agentId)}
                          />
                        )}

                        {turn.swarmLeadText && (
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

        if (sidePanel.kind === "badge") {
          const idx = activeTurn.subagents.findIndex((a) => a.id === sidePanel.agentId);
          const agent = idx >= 0 ? activeTurn.subagents[idx] : activeTurn.subagents[0];
          if (!agent) return null;
          return (
            <AgentBadgePanel
              agent={agent}
              index={Math.max(0, idx)}
              total={activeTurn.subagents.length}
              canOpenWindow={activeTurn.swarmVisibleCount > 0}
              onOpenWindow={() => openAgentWindow(activeTurn.id, agent.id)}
              onClose={() => setSidePanel(null)}
            />
          );
        }

        if (activeTurn.swarmVisibleCount === 0) return null;
        return (
          <AgentWindowPanel
            agents={activeTurn.subagents.slice(0, activeTurn.swarmVisibleCount)}
            selectedAgentId={sidePanel.agentId}
            onSelectAgent={(agentId) =>
              setSidePanel({ kind: "window", turnId: activeTurn.id, agentId })
            }
            onClose={() => setSidePanel(null)}
          />
        );
      })()}
    </div>
  );
}
