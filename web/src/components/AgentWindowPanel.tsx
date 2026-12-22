"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileCode2,
  Globe,
  Lightbulb,
  Loader2,
  Monitor,
  RotateCcw,
  Terminal,
  X,
} from "lucide-react";
import { AgentAvatar } from "./AgentAvatar";
import { CodeBlock } from "./CodeBlock";
import type { DemoSubagent } from "@/lib/demo-data";
import {
  getTranscriptForAgent,
  type TranscriptEntry,
} from "@/lib/agent-stream-mock";

interface AgentWindowPanelProps {
  agents: DemoSubagent[];
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
  onClose: () => void;
}

const TOOL_ICON = {
  READ: Eye,
  EDIT: FileCode2,
  SHELL: Terminal,
  WEB: Globe,
  DOWNLOAD: Download,
} as const;

export function AgentWindowPanel({
  agents,
  selectedAgentId,
  onSelectAgent,
  onClose,
}: AgentWindowPanelProps) {
  const [visibleCount, setVisibleCount] = useState(0);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [replayKey, setReplayKey] = useState(0);
  const [hoveredStripId, setHoveredStripId] = useState<string | null>(null);
  const [completionToast, setCompletionToast] = useState<{ agentId: string; name: string } | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  function openStripHover(id: string) {
    if (hoverTimer.current) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setHoveredStripId(id);
  }

  function closeStripHover() {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      setHoveredStripId(null);
      hoverTimer.current = null;
    }, 120);
  }

  const activeIdx = Math.max(
    0,
    agents.findIndex((a) => a.id === selectedAgentId),
  );
  const active = agents[activeIdx] ?? agents[0];
  const isLive = Boolean(active?.liveEntries);
  const entries = active ? (active.liveEntries ?? getTranscriptForAgent(active.id)) : [];
  const prevStatesRef = useRef<Record<string, string>>({});

  // Fire completion toast automatically whenever ANY live agent finishes (even if viewing another)
  useEffect(() => {
    if (!isLive) return;
    const prev = prevStatesRef.current;
    let newlyDone: { id: string; name: string } | null = null;

    for (const a of agents) {
      if (prev[a.id] === "running" && a.state === "done") {
        newlyDone = { id: a.id, name: a.name };
      }
      prev[a.id] = a.state;
    }

    if (newlyDone) {
      setCompletionToast({ agentId: newlyDone.id, name: newlyDone.name });
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setCompletionToast(null), 3400);
    }
  }, [agents, isLive]);

  // In live mode show real entries immediately; in demo mode play the timed transcript stream
  useEffect(() => {
    if (!active) return;

    if (active.liveEntries) {
      setVisibleCount(active.liveEntries.length);
      return;
    }

    setVisibleCount(1);
    setExpandedIds({});
    setCompletionToast(null);
    if (toastTimer.current) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    const timers: number[] = [];

    entries.forEach((entry, idx) => {
      if (idx === 0) return;
      const delay = entry.type === "text" ? idx * 850 : idx * 850 + 120;
      timers.push(
        window.setTimeout(() => {
          setVisibleCount(idx + 1);
          if (entry.type === "tool" && entry.kind === "EDIT") {
            setExpandedIds((prev) => ({ ...prev, [entry.id]: true }));
          }
          if (idx === entries.length - 1) {
            setCompletionToast({ agentId: active.id, name: active.name });
            toastTimer.current = window.setTimeout(() => {
              setCompletionToast(null);
            }, 3400);
          }
        }, delay),
      );
    });

    return () => {
      for (const id of timers) window.clearTimeout(id);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, [active?.id, active?.state, replayKey, entries.length, isLive]);

  useEffect(() => {
    if (!isLive) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [visibleCount, isLive]);

  if (!active) return null;

  const isStreaming = isLive ? active.state === "running" : visibleCount < entries.length;
  const visibleEntries = entries.slice(0, visibleCount);
  const statusText = isLive
    ? active.actionWord
    : isStreaming
      ? "Working..."
      : "Completed";

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <aside className="flex h-screen flex-1 min-w-[440px] flex-col border-l border-border-subtle bg-surface-secondary">
      {/* Top Window Header */}
      <div className="flex items-center justify-between border-b border-border-subtle px-space-4 py-space-3 shrink-0">
        <div className="flex items-center gap-space-3 min-w-0">
          <span className="w-8 h-8 rounded-md border border-border-subtle bg-surface flex items-center justify-center shrink-0">
            <Monitor className="w-4 h-4 text-text-primary" />
          </span>
          <div className="min-w-0">
            <div className="font-title text-title-sm text-text-primary truncate">
              {active.name}&apos;s Workspace
            </div>
            <div className="flex items-center gap-1.5 font-body text-body-sm text-text-secondary">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isStreaming ? "bg-text-primary animate-pulse" : "bg-success"
                }`}
              />
              <span>{statusText}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Close Agent's Window"
          className="p-1.5 rounded-sm text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Centered Agent Sub-header */}
      <div className="relative flex items-center justify-center border-b border-border-subtle bg-surface px-space-4 py-2 shrink-0">
        <button
          type="button"
          onClick={() => setReplayKey((k) => k + 1)}
          title="Replay agent stream"
          className="absolute left-4 inline-flex items-center gap-1 text-[11px] text-text-secondary hover:text-text-primary transition-colors duration-state-change"
        >
          <RotateCcw className="w-3 h-3" />
          Replay
        </button>
        <span className="font-title text-title-sm text-text-primary">
          Agent {String(activeIdx + 1).padStart(2, "0")}
        </span>
        <span className="absolute right-4 font-label text-label-sm text-text-secondary">
          Read-only view
        </span>
      </div>

      {/* Live Read-Only Chat Transcript (no user input) */}
      <div className="flex-1 overflow-y-auto bg-surface px-space-6 py-space-5">
        <div className="mx-auto max-w-2xl flex flex-col gap-1.5">
          {visibleEntries.map((entry: TranscriptEntry) => {
            if (entry.type === "thought") {
              const open = Boolean(expandedIds[entry.id]);
              return (
                <div key={entry.id} className="text-text-secondary">
                  <button
                    type="button"
                    onClick={() => toggleExpand(entry.id)}
                    className="w-full inline-flex items-center gap-1.5 py-1 px-1 rounded hover:bg-surface-secondary/60 text-left font-body text-[13px] hover:text-text-primary transition-colors duration-150"
                  >
                    {open ? (
                      <ChevronDown className="w-3.5 h-3.5 text-text-secondary/80 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-text-secondary/80 shrink-0" />
                    )}
                    <Lightbulb className="w-3.5 h-3.5 shrink-0 text-text-secondary/80" />
                    <span className="truncate">{entry.label}</span>
                  </button>
                  {open && (
                    <div className="mt-1 mb-2 ml-5 border-l border-border-subtle pl-3 flex flex-col gap-1 font-body text-[12.5px] text-text-secondary/90 leading-relaxed whitespace-pre-wrap break-words">
                      {entry.lines.map((line, i) => (
                        <p key={i}>{line}</p>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            if (entry.type === "text") {
              return (
                <p
                  key={entry.id}
                  className="anim-enter py-2 font-body text-[13.5px] text-text-primary/95 leading-relaxed whitespace-pre-wrap break-words"
                >
                  {entry.content}
                </p>
              );
            }

            // Borderless chevron tool row matching Tirion / Claude Code / Antigravity
            const open = Boolean(expandedIds[entry.id]);
            const isError = entry.label.startsWith("Error");
            return (
              <div key={entry.id} className="anim-enter flex flex-col">
                <button
                  type="button"
                  onClick={() => toggleExpand(entry.id)}
                  className="w-full inline-flex items-center gap-1.5 py-1 px-1 rounded hover:bg-surface-secondary/60 text-left transition-colors duration-150"
                >
                  {open ? (
                    <ChevronDown className="w-3.5 h-3.5 text-text-secondary/80 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-text-secondary/80 shrink-0" />
                  )}
                  <Check
                    className={`w-3.5 h-3.5 shrink-0 ${isError ? "text-error" : "text-text-secondary/80"}`}
                  />
                  <span
                    className={`font-body text-[13px] truncate ${
                      isError ? "text-error" : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {entry.label}
                  </span>
                  {entry.meta && (
                    <span className="ml-auto font-mono text-[11px] text-text-secondary/70 shrink-0">
                      {entry.meta}
                    </span>
                  )}
                </button>

                {open && (entry.diff || entry.output) && (() => {
                  const isProse =
                    !entry.diff &&
                    (entry.label.startsWith("Findings") ||
                      entry.label.startsWith("Uncertainties") ||
                      entry.label.startsWith("Recommended") ||
                      entry.label.startsWith("Artifacts") ||
                      entry.label.startsWith("Memory"));
                  if (isProse) {
                    const rawLines = (entry.output || "")
                      .split(/\r?\n/)
                      .map((l) => l.trim())
                      .filter(Boolean);

                    const renderInlineCode = (text: string) =>
                      text.split(/(`[^`]+`)/g).map((part, idx) =>
                        part.startsWith("`") && part.endsWith("`") ? (
                          <code
                            key={idx}
                            className="inline-block whitespace-nowrap max-w-full overflow-x-auto align-baseline rounded bg-surface-secondary border border-border-subtle px-1.5 py-px font-mono text-[11px] leading-[1.35] text-text-primary"
                          >
                            {part.slice(1, -1)}
                          </code>
                        ) : (
                          <span key={idx}>{part}</span>
                        ),
                      );

                    return (
                      <div className="mt-1.5 mb-2 ml-5 border-l border-border-subtle pl-3.5 py-1 flex flex-col gap-2.5">
                        {rawLines.map((line, li) => {
                          const dotIdx = line.indexOf(". ");
                          const prefix = dotIdx > 0 ? line.slice(0, dotIdx) : "";
                          const isNumbered = dotIdx > 0 && /^\d+$/.test(prefix);
                          if (isNumbered) {
                            return (
                              <div key={li} className="flex items-start gap-2.5 font-body text-[12.5px] leading-relaxed text-text-primary/90">
                                <span className="mt-0.5 inline-flex h-4.5 min-w-[18px] items-center justify-center rounded bg-surface-elevated px-1 font-mono text-[10px] font-medium text-text-secondary shrink-0">
                                  {prefix}
                                </span>
                                <p className="flex-1 min-w-0 break-words">
                                  {renderInlineCode(line.slice(dotIdx + 2))}
                                </p>
                              </div>
                            );
                          }
                          return (
                            <p
                              key={li}
                              className="font-body text-[12.5px] leading-relaxed text-text-primary/90 break-words"
                            >
                              {renderInlineCode(line)}
                            </p>
                          );
                        })}
                      </div>
                    );
                  }
                  if (entry.diff) {
                    return (
                      <pre className="mt-1 ml-5 max-h-[380px] overflow-auto rounded-lg border border-border-subtle bg-[#141414] px-3 py-2.5 font-mono text-[11.5px] leading-5">
                        {entry.diff.map((line, li) => (
                          <div
                            key={li}
                            className={
                              line.startsWith("+")
                                ? "text-[#73C991]"
                                : line.startsWith("-")
                                  ? "text-[#F48771]"
                                  : "text-text-secondary"
                            }
                          >
                            {line}
                          </div>
                        ))}
                      </pre>
                    );
                  }
                  return (
                    <CodeBlock
                      code={entry.output || ""}
                      label={entry.label}
                      kind={entry.kind}
                    />
                  );
                })()}
              </div>
            );
          })}

          {isStreaming && (
            <div className="inline-flex items-center gap-2 pt-1 text-text-secondary font-body text-body-sm">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Working…</span>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom Agent Switcher Strip */}
      <div className="relative border-t border-border-subtle bg-surface-secondary px-4 py-3.5 shrink-0">
        {/* Playful White Completion Toast Pill (dead-centered via flex wrapper so anim-enter never overrides translate) */}
        {completionToast && (
          <div className="pointer-events-none absolute inset-x-0 bottom-full mb-3 z-50 flex justify-center px-4">
            <div className="anim-enter inline-flex items-center gap-2 rounded-full bg-[#F5F5F5] px-3.5 py-1.5 text-[#121212] shadow-xl shadow-black/50 whitespace-nowrap">
              <AgentAvatar agentId={completionToast.agentId} size="sm" />
              <span className="font-body text-body-sm">
                <strong className="font-semibold">{completionToast.name}:</strong>{" "}
                <span className="text-[#525252]">My task is completed</span>
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center justify-center gap-3">
          {agents.map((agent, idx) => {
            const isActive = agent.id === active.id;
            const isHovered = hoveredStripId === agent.id;
            const statusWord =
              agent.state === "done"
                ? "Completed"
                : agent.state === "running"
                  ? "Working"
                  : "Queued";
            return (
              <div
                key={agent.id}
                className={`relative ${isHovered ? "z-40" : "z-0"}`}
                onMouseEnter={() => openStripHover(agent.id)}
                onMouseLeave={closeStripHover}
              >
                <button
                  type="button"
                  onClick={() => onSelectAgent(agent.id)}
                  className={`w-[116px] shrink-0 rounded-xl border px-3 py-2.5 text-left transition-all duration-150 ${
                    isActive
                      ? "border-primary bg-surface-elevated shadow-md shadow-black/40"
                      : "border-border-subtle bg-surface hover:border-text-secondary/60 hover:-translate-y-0.5"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <AgentAvatar agentId={agent.id} size="md" active={isActive && isStreaming} />
                    <span className="font-mono text-[11px] text-text-secondary tabular-nums">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                  </div>
                  <div className="mt-2 font-label text-label-sm text-text-secondary truncate">
                    {statusWord}
                  </div>
                </button>

                {/* Full Brief Hover Popover above bottom card (dead-centered without transform collision) */}
                {isHovered && (
                  <div
                    onMouseEnter={() => openStripHover(agent.id)}
                    onMouseLeave={closeStripHover}
                    className={`absolute bottom-full pb-3 z-50 w-[340px] ${
                      idx === 0 ? "left-0" : idx === agents.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2"
                    }`}
                  >
                    <div className="max-h-72 overflow-y-auto overscroll-contain rounded-xl border border-border-subtle ring-1 ring-white/5 bg-surface-elevated p-4 shadow-2xl shadow-black/80 anim-enter">
                      <div className="flex items-center gap-3 mb-3">
                        <AgentAvatar agentId={agent.id} size="lg" active={isActive && isStreaming} />
                        <div className="min-w-0">
                          <div className="font-headline text-headline-md text-text-primary truncate">
                            {agent.name}
                          </div>
                          <div className="font-body text-body-sm text-text-secondary truncate">
                            {agent.role}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5 font-body text-body-sm text-text-primary/90 leading-relaxed">
                        {agent.briefLines.map((line, i) => (
                          <p
                            key={i}
                            className={line === "Please provide:" ? "mt-1.5 text-text-secondary" : ""}
                          >
                            {line}
                          </p>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
