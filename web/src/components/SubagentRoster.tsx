"use client";

import { AnimatePresence, motion } from "motion/react";
import {
  ChevronRight,
  FileText,
  ListTodo,
  Loader2,
  Search,
  Terminal,
  UserRoundCog,
} from "lucide-react";
import type { DemoSubagent, TimelineStep } from "@/lib/demo-data";
import { AgentAvatar } from "./AgentAvatar";

interface SubagentRosterProps {
  steps: TimelineStep[];
  expandedStepId: string | null;
  onToggleStep: (stepId: string) => void;
  agents: DemoSubagent[];
  selectedAgentId: string | null;
  onSelectAgent: (agentId: string) => void;
}

function StepIcon({ kind }: { kind: TimelineStep["kind"] }) {
  if (kind === "think" || kind === "note") {
    return (
      <span className="w-5 h-5 flex items-center justify-center shrink-0">
        <span className="w-1.5 h-1.5 rounded-full bg-text-secondary/80" />
      </span>
    );
  }
  const Icon =
    kind === "read"
      ? FileText
      : kind === "todo"
        ? ListTodo
        : kind === "terminal"
          ? Terminal
          : Search;
  return (
    <span className="w-5 h-5 flex items-center justify-center shrink-0 text-text-secondary">
      <Icon className="w-3.5 h-3.5" />
    </span>
  );
}

export function SubagentRoster({
  steps,
  expandedStepId,
  onToggleStep,
  agents,
  selectedAgentId,
  onSelectAgent,
}: SubagentRosterProps) {
  const totalRows = steps.length + agents.length;
  if (totalRows === 0) return null;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-xl border border-white/[0.08] bg-[#181818]/75 px-3 py-2 flex flex-col shadow-sm shadow-black/25"
    >
      {steps.map((step, idx) => {
        const expanded = expandedStepId === step.id;
        const isLast = idx === totalRows - 1;
        const isNote = step.kind === "note";

        return (
          <motion.div
            key={step.id}
            layout
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="relative"
          >
            {!isLast && (
              <span
                aria-hidden="true"
                className="absolute left-[13px] top-6 bottom-[-6px] border-l border-white/[0.08]"
              />
            )}
            <button
              type="button"
              onClick={() => onToggleStep(step.id)}
              className="w-full py-1.5 px-1 flex items-center justify-between gap-2 text-left rounded-md hover:bg-white/[0.04] transition-colors duration-150"
            >
              <div className="flex items-center gap-2 min-w-0">
                <StepIcon kind={step.kind} />
                <span
                  className={`font-body text-[12.5px] shrink-0 ${
                    isNote ? "text-text-secondary truncate" : "text-text-primary/90 font-medium"
                  }`}
                >
                  {step.label}
                </span>
                {step.subject && (
                  <>
                    <span className="text-white/15 shrink-0">|</span>
                    <span className="font-body text-[12.5px] text-text-secondary truncate">
                      {step.subject}
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {step.meta && (
                  <span className="font-mono text-[11px] text-text-secondary tabular-nums">
                    {step.meta}
                  </span>
                )}
                <ChevronRight
                  className={`w-3.5 h-3.5 text-text-secondary transition-transform duration-200 ${
                    expanded ? "rotate-90" : ""
                  }`}
                />
              </div>
            </button>

            <AnimatePresence initial={false}>
              {expanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <pre className="ml-7 mb-2 whitespace-pre-wrap rounded-md border border-white/[0.08] bg-surface px-3 py-2 font-mono text-[11px] leading-relaxed text-text-secondary">
                    {step.detail}
                  </pre>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        );
      })}

      {agents.map((agent, idx) => {
        const rowIndex = steps.length + idx;
        const isLast = rowIndex === totalRows - 1;
        const isSelected = selectedAgentId === agent.id;
        const statusLabel =
          agent.state === "running" ? "Running Subagent" : "Create Subagent";

        return (
          <motion.div
            key={agent.id}
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, delay: Math.min(idx * 0.04, 0.2), ease: [0.22, 1, 0.36, 1] }}
            className="relative"
          >
            {!isLast && (
              <span
                aria-hidden="true"
                className="absolute left-[13px] top-6 bottom-[-6px] border-l border-white/[0.08]"
              />
            )}
            <button
              type="button"
              onClick={() => onSelectAgent(agent.id)}
              className={`w-full py-1.5 px-1 flex items-center justify-between gap-2 text-left rounded-md transition-colors duration-150 ${
                isSelected ? "bg-white/[0.07]" : "hover:bg-white/[0.04]"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 flex items-center justify-center shrink-0 text-text-secondary">
                  {agent.state === "running" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-text-primary" />
                  ) : (
                    <UserRoundCog className="w-3.5 h-3.5" />
                  )}
                </span>
                <span className="font-body text-[12.5px] text-text-primary/85 w-[116px] shrink-0">
                  {statusLabel}
                </span>
                <span className="text-white/15 shrink-0">|</span>
                <AgentAvatar agentId={agent.id} size="sm" active={agent.state === "running"} />
                <span className="font-title text-[13px] font-medium text-text-primary truncate">
                  {agent.name}
                </span>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-text-secondary shrink-0" />
            </button>
          </motion.div>
        );
      })}
    </motion.div>
  );
}
