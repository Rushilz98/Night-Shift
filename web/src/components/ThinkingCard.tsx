"use client";

import { ChevronDown, Lightbulb } from "lucide-react";

interface ThinkingCardProps {
  title: string;
  lines: string[];
  open: boolean;
  done: boolean;
  onToggle: () => void;
}

export function ThinkingCard({ title, lines, open, done, onToggle }: ThinkingCardProps) {
  return (
    <div className="rounded-lg border border-border-subtle bg-surface-secondary/70 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-space-3 py-2.5 flex items-center justify-between gap-space-2 text-left hover:bg-surface-elevated/50 transition-colors duration-state-change"
      >
        <div className="flex items-center gap-space-2 min-w-0">
          <Lightbulb
            className={`w-4 h-4 shrink-0 ${done ? "text-text-secondary" : "text-primary animate-pulse"}`}
          />
          <span
            className={`font-title text-title-sm shrink-0 ${
              done ? "text-text-primary" : "anim-shimmer-text"
            }`}
          >
            {done ? "Thought" : "Thinking"}
          </span>
          <span className="text-border-subtle shrink-0">|</span>
          <span className="font-body text-body-sm text-text-secondary truncate">{title}</span>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-text-secondary shrink-0 transition-transform duration-150 ${
            open ? "rotate-0" : "-rotate-90"
          }`}
        />
      </button>

      {open && (
        <div className="px-space-4 pb-space-3 pt-space-1 border-t border-border-subtle/60 flex flex-col gap-1.5">
          {lines.map((line, i) => (
            <div key={i} className="font-body text-body-sm text-text-secondary leading-relaxed">
              {line}
            </div>
          ))}
          {!done && (
            <span className="inline-block w-2 h-3.5 bg-text-secondary/70 rounded-[2px] animate-pulse mt-0.5" />
          )}
        </div>
      )}
    </div>
  );
}
