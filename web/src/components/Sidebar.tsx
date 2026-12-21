"use client";

import {
  ChevronDown,
  GitBranch,
  LayoutGrid,
  PanelLeftClose,
  Plus,
  Search,
} from "lucide-react";
import type { RunItem } from "@/lib/demo-data";
import { OmegaLogo } from "./OmegaLogo";

const DOT_COLOR: Record<RunItem["status"], string> = {
  running: "bg-running",
  warning: "bg-warning",
  success: "bg-success",
  error: "bg-error",
};

interface SidebarProps {
  runs: RunItem[];
  activeRunId: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectRun: (id: string) => void;
  onNewRun: () => void;
  onCollapse: () => void;
}

export function Sidebar({
  runs,
  activeRunId,
  searchQuery,
  onSearchChange,
  onSelectRun,
  onNewRun,
  onCollapse,
}: SidebarProps) {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleRuns = runs.filter(
    (run) => normalizedQuery === "" || run.title.toLowerCase().includes(normalizedQuery),
  );
  const todayRuns = visibleRuns.filter((r) => r.group === "Today");
  const yesterdayRuns = visibleRuns.filter((r) => r.group === "Yesterday");

  return (
    <aside className="w-64 shrink-0 h-screen bg-surface-secondary border-r border-border-subtle flex flex-col justify-between transition-all duration-panel-toggle ease-panel-toggle">
      <div className="p-space-3 flex flex-col gap-space-2 overflow-y-auto">
        <div className="flex items-center justify-between px-space-2 py-space-1">
          <button
            type="button"
            onClick={onNewRun}
            className="flex items-center gap-space-2 text-text-primary hover:text-primary transition-colors duration-state-change"
          >
            <span className="w-6 h-6 rounded-sm bg-primary-container border border-border-subtle flex items-center justify-center shrink-0">
              <OmegaLogo className="w-3.5 h-3.5 text-primary" />
            </span>
            <span className="font-title text-title-sm">New Run</span>
          </button>
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse sidebar"
            className="p-space-1 rounded-xs text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          className="w-full flex items-center gap-space-2 px-space-2 py-space-2 rounded-sm text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change text-left"
        >
          <LayoutGrid className="w-4 h-4 shrink-0" />
          <span className="font-body text-body-md">Workspace</span>
        </button>

        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-text-secondary absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search runs"
            className="w-full bg-surface border border-border-subtle rounded-sm pl-8 pr-8 py-1.5 font-body text-body-sm text-text-primary placeholder:text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <button
            type="button"
            onClick={onNewRun}
            title="New objective"
            className="absolute right-2 text-text-secondary hover:text-text-primary"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-space-2 flex flex-col gap-space-1">
          <div className="flex items-center gap-space-1 px-space-2 py-space-1 text-text-secondary">
            <ChevronDown className="w-3.5 h-3.5" />
            <span className="font-label text-label-sm">All runs</span>
          </div>

          {todayRuns.length > 0 && (
            <>
              <div className="px-space-2 pt-space-2 pb-space-1">
                <span className="font-label text-label-sm text-text-secondary">Today</span>
              </div>
              <div className="flex flex-col gap-0.5">
                {todayRuns.map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => onSelectRun(run.id)}
                    className={`w-full flex items-center gap-space-2 px-space-2 py-1.5 rounded-sm text-left hover:bg-surface-elevated transition-colors duration-state-change ${
                      activeRunId === run.id
                        ? "text-text-primary bg-surface-elevated/60"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_COLOR[run.status]}`} />
                    <span className="font-body text-body-sm truncate">{run.title}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {yesterdayRuns.length > 0 && (
            <>
              <div className="px-space-2 pt-space-3 pb-space-1">
                <span className="font-label text-label-sm text-text-secondary">Yesterday</span>
              </div>
              <div className="flex flex-col gap-0.5">
                {yesterdayRuns.map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => onSelectRun(run.id)}
                    className={`w-full flex items-center gap-space-2 px-space-2 py-1.5 rounded-sm text-left hover:bg-surface-elevated transition-colors duration-state-change ${
                      activeRunId === run.id
                        ? "text-text-primary bg-surface-elevated/60"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_COLOR[run.status]}`} />
                    <span className="font-body text-body-sm truncate">{run.title}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="p-space-3 border-t border-border-subtle flex items-center justify-between">
        <div className="flex items-center gap-space-2 min-w-0">
          <GitBranch className="w-3.5 h-3.5 text-text-secondary shrink-0" />
          <span className="font-mono text-mono-sm text-text-secondary truncate">
            canine-encoder-opt
          </span>
        </div>
        <span className="flex items-center gap-1.5 shrink-0">
          <span className="w-2 h-2 rounded-full bg-success" />
          <span className="font-mono text-mono-sm text-text-secondary tabular-nums">14ms</span>
        </span>
      </div>
    </aside>
  );
}
