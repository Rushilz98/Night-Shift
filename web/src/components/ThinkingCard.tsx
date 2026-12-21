"use client";

import { AnimatePresence, motion } from "motion/react";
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
    <motion.div
      layout
      initial={{ opacity: 0, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-xl border border-white/[0.08] bg-[#181818]/90 overflow-hidden shadow-sm shadow-black/30"
    >
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition-colors duration-150"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Lightbulb
            className={`w-3.5 h-3.5 shrink-0 transition-colors ${
              done ? "text-text-secondary" : "text-primary"
            }`}
          />
          <span
            className={`font-title text-[13px] font-medium shrink-0 ${
              done ? "text-text-primary/90" : "anim-shimmer-text"
            }`}
          >
            {done ? "Thought" : "Thinking"}
          </span>
          <span className="text-white/15 shrink-0">|</span>
          <span className="font-body text-[12.5px] text-text-secondary truncate">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!done && (
            <span className="flex items-center gap-0.5" aria-hidden="true">
              {[0, 1, 2].map((d) => (
                <span
                  key={d}
                  style={{ animationDelay: `${d * 140}ms` }}
                  className="w-1 h-1 rounded-full bg-text-secondary anim-dot-wave"
                />
              ))}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-text-secondary transition-transform duration-200 ${
              open ? "rotate-0" : "-rotate-90"
            }`}
          />
        </div>
      </button>

      <AnimatePresence initial={false}>
        {open && lines.length > 0 && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-3.5 pt-2 border-t border-white/[0.06] flex flex-col gap-2">
              {lines.map((line, i) => (
                <motion.p
                  key={`${i}-${line.slice(0, 18)}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="font-body text-[12.5px] text-text-secondary/95 leading-relaxed break-words"
                >
                  {line}
                </motion.p>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
