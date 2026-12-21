"use client";

import { useRef, useState } from "react";
import { GitFork } from "lucide-react";
import type { DemoSubagent } from "@/lib/demo-data";
import { AgentAvatar } from "./AgentAvatar";

interface AgentSwarmBoardProps {
  agents: DemoSubagent[];
  totalTasks: number;
  status: "assigning" | "running" | "done";
  onSelectAgent: (agentId: string) => void;
}

export function AgentSwarmBoard({
  agents,
  totalTasks,
  status,
  onSelectAgent,
}: AgentSwarmBoardProps) {
  const [hoveredAgentId, setHoveredAgentId] = useState<string | null>(null);
  const closeTimer = useRef<number | null>(null);

  function openHover(agentId: string) {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setHoveredAgentId(agentId);
  }

  function scheduleCloseHover() {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
    }
    closeTimer.current = window.setTimeout(() => {
      setHoveredAgentId(null);
      closeTimer.current = null;
    }, 140);
  }

  return (
    <div
      className="relative rounded-lg border border-border-subtle bg-surface-secondary/60 p-space-3 flex flex-col gap-space-2"
      onMouseLeave={scheduleCloseHover}
    >
      {/* Header */}
      <div className="flex items-center gap-space-2 px-space-1 pb-space-1 text-text-secondary">
        <GitFork className="w-3.5 h-3.5 shrink-0" />
        <span className="font-title text-title-sm text-text-primary">Agent Swarm</span>
        <span className="text-border-subtle">|</span>
        <span className="font-label text-label-sm">{totalTasks} Tasks</span>
      </div>

      {/* Task Cards */}
      <div className="flex flex-col gap-space-2">
        {agents.map((agent, idx) => {
          const isHovered = hoveredAgentId === agent.id;
          const openAbove = idx >= Math.ceil(agents.length / 2);

          return (
            <div
              key={agent.id}
              className={`relative anim-enter ${isHovered ? "z-40" : "z-0"}`}
              onMouseEnter={() => openHover(agent.id)}
              onMouseLeave={scheduleCloseHover}
            >
              <button
                type="button"
                onClick={() => onSelectAgent(agent.id)}
                className={`w-full rounded-md border bg-surface px-space-3 py-2.5 text-left transition-all duration-150 ${
                  isHovered
                    ? "border-text-secondary/60 bg-surface-elevated/50 -translate-y-0.5 shadow-lg shadow-black/40"
                    : "border-border-subtle hover:border-text-secondary/50"
                }`}
              >
                <div className="flex items-center justify-between gap-space-2">
                  <div className="flex items-center gap-space-2 min-w-0">
                    <AgentAvatar agentId={agent.id} size="sm" active={agent.state === "running"} />
                    <span className="font-title text-title-sm text-text-primary truncate">
                      {agent.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-label text-label-sm ${
                        isHovered
                          ? "text-text-primary"
                          : agent.state === "done"
                            ? "text-success"
                            : agent.state === "running"
                              ? "text-text-secondary"
                              : "text-text-secondary/60"
                      }`}
                    >
                      {isHovered
                        ? "Viewing"
                        : agent.state === "done"
                          ? "Completed"
                          : agent.actionWord}
                    </span>
                    <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                  </div>
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-space-3 pl-1">
                  <div className="flex items-center gap-1.5 min-w-0 text-text-secondary">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 14 14"
                      className="w-3.5 h-3.5 shrink-0 text-border-subtle"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M3 1v5a5 5 0 0 0 5 5h4" />
                    </svg>
                    <span className="font-body text-body-sm truncate">{agent.task}</span>
                  </div>

                  {/* Dot-matrix progressive gauge (fills left-to-right column by column) */}
                  <div
                    aria-hidden="true"
                    title={`${Math.round(agent.progress)}%`}
                    className="grid grid-cols-10 gap-[2.5px] shrink-0"
                  >
                    {Array.from({ length: 20 }).map((_, d) => {
                      const col = d % 10;
                      const filledCols =
                        agent.state === "done"
                          ? 10
                          : Math.min(10, Math.round((agent.progress / 100) * 10));
                      const isFilled = col < filledCols;
                      const isLeading = agent.state === "running" && col === filledCols;
                      const cls =
                        agent.state === "done"
                          ? "bg-success"
                          : isFilled
                            ? "bg-success/85"
                            : isLeading
                              ? "bg-text-primary anim-dot-wave"
                              : "bg-border-subtle/60";
                      return (
                        <span
                          key={d}
                          className={`w-[2.5px] h-[2.5px] rounded-full transition-colors duration-300 ${cls}`}
                        />
                      );
                    })}
                  </div>
                </div>
              </button>

              {/* Dynamic Hover Card: BELOW for top rows, ABOVE for bottom rows */}
              {isHovered && (
                <div
                  onMouseEnter={() => openHover(agent.id)}
                  onMouseLeave={scheduleCloseHover}
                  className={`absolute right-0 z-50 w-[78%] max-w-[420px] ${
                    openAbove ? "bottom-full pb-1.5" : "top-full pt-1.5"
                  }`}
                >
                  <div className="max-h-56 overflow-y-auto overscroll-contain rounded-lg border border-border-subtle bg-surface-elevated p-space-4 shadow-2xl shadow-black/70 anim-enter">
                    <div className="flex items-center gap-space-3 mb-space-3">
                      <AgentAvatar agentId={agent.id} size="lg" active={agent.state === "running"} />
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

      {/* Footer */}
      <div className="rounded-md border border-border-subtle bg-surface/60 px-space-3 py-2 flex items-center justify-between">
        <span
          className={`font-body text-body-sm ${
            status === "done" ? "text-text-secondary" : "anim-shimmer-text"
          }`}
        >
          {status === "assigning"
            ? "Assigning tasks.."
            : status === "running"
              ? `Running tasks in parallel (${agents.filter((a) => a.state === "done").length}/${totalTasks})..`
              : `All ${totalTasks} tasks completed`}
        </span>
        {status === "running" && (
          <span className="w-2 h-2 rounded-full bg-text-primary/80 animate-pulse" />
        )}
      </div>
    </div>
  );
}
