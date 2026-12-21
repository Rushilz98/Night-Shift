"use client";

import { useState } from "react";
import { AnimatePresence, motion, useMotionValue, useSpring, useTransform } from "motion/react";
import { ArrowLeft, Monitor, UserRoundCog, X } from "lucide-react";
import type { DemoSubagent } from "@/lib/demo-data";
import { AgentAvatar } from "./AgentAvatar";

interface AgentBadgePanelProps {
  agent: DemoSubagent;
  index: number;
  total: number;
  canOpenWindow: boolean;
  onOpenWindow: () => void;
  onClose: () => void;
}

export function AgentBadgePanel({
  agent,
  index,
  total,
  canOpenWindow,
  onOpenWindow,
  onClose,
}: AgentBadgePanelProps) {
  const [showBrief, setShowBrief] = useState(false);

  // Interactive drag physics: pulling the badge tilts & stretches the lanyard
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const smoothX = useSpring(dragX, { stiffness: 220, damping: 16, mass: 0.9 });
  const smoothY = useSpring(dragY, { stiffness: 260, damping: 18, mass: 0.9 });
  const dragRotate = useTransform(smoothX, [-180, 180], [22, -22]);
  const strapScaleY = useTransform(smoothY, [-40, 180], [0.88, 1.45]);

  return (
    <aside className="flex h-screen flex-1 min-w-[440px] flex-col border-l border-border-subtle bg-surface-secondary">
      {/* Top Window Header (matches AgentWindowPanel size & alignment) */}
      <div className="flex items-center justify-between border-b border-border-subtle px-space-4 py-space-3 shrink-0">
        <div className="flex items-center gap-space-3 min-w-0">
          <span className="w-8 h-8 rounded-md border border-border-subtle bg-surface flex items-center justify-center shrink-0">
            <Monitor className="w-4 h-4 text-text-primary" />
          </span>
          <div className="min-w-0">
            <div className="font-title text-title-sm text-text-primary truncate">
              Omega&apos;s Computer
            </div>
            <div className="flex items-center gap-1.5 font-body text-body-sm text-text-secondary truncate">
              <span className="w-2 h-2 rounded-full bg-success shrink-0" />
              <span>
                Agent {index + 1}/{total}
              </span>
              <span className="text-border-subtle">|</span>
              <span className="truncate">{agent.role}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close ID badge"
          className="p-1.5 rounded-sm text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors duration-state-change"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Centered Sub-header (matches AgentWindowPanel) */}
      <div className="relative flex items-center justify-center border-b border-border-subtle bg-surface px-space-4 py-2 shrink-0">
        <div className="flex items-center gap-2 font-body text-body-sm text-text-secondary">
          <UserRoundCog className="w-3.5 h-3.5" />
          <span>Create Subagent</span>
        </div>
        {canOpenWindow && (
          <button
            type="button"
            onClick={onOpenWindow}
            className="absolute right-4 rounded-md border border-border-subtle bg-surface-secondary px-2.5 py-1 font-label text-label-sm text-text-primary hover:bg-surface-elevated transition-colors"
          >
            Open Live Window
          </button>
        )}
      </div>

      {/* Badge Stage */}
      <div className="flex-1 p-5 flex flex-col min-h-0 overflow-hidden bg-surface">
        <div className="flex-1 rounded-2xl border border-border-subtle bg-surface-secondary/50 flex flex-col overflow-hidden">
          <div className="h-10 border-b border-border-subtle flex items-center justify-center shrink-0">
            <span className="font-label text-label-sm text-text-secondary">
              Agent Swarm - Create Subagent
            </span>
          </div>

          <div className="flex-1 flex flex-col items-center justify-start px-6 pb-8 overflow-y-auto overflow-x-hidden select-none">
            {/* Pendulum drop entrance anchored at the top lanyard mount */}
            <motion.div
              key={agent.id}
              initial={{ opacity: 0, y: -210, rotate: -18 }}
              animate={{ opacity: 1, y: 0, rotate: 0 }}
              transition={{
                opacity: { duration: 0.22, ease: "easeOut" },
                y: { type: "spring", stiffness: 120, damping: 14, mass: 1.05 },
                rotate: { type: "spring", stiffness: 68, damping: 6.5, mass: 1.25 },
              }}
              style={{ transformOrigin: "top center" }}
              className="flex flex-col items-center will-change-transform"
            >
              {/* Elastic Lanyard Strap */}
              <motion.div
                style={{ scaleY: strapScaleY, transformOrigin: "top center" }}
                className="w-9 h-16 bg-[#1B1B1B] border-x border-white/10 shadow-inner relative"
              >
                <div className="absolute inset-y-0 left-1.5 border-l border-dashed border-white/15" />
                <div className="absolute inset-y-0 right-1.5 border-r border-dashed border-white/15" />
              </motion.div>

              {/* Draggable Clip + Fixed-Size ID Card */}
              <motion.div
                drag
                dragConstraints={{ top: 0, bottom: 0, left: 0, right: 0 }}
                dragElastic={0.48}
                dragTransition={{ bounceStiffness: 180, bounceDamping: 12 }}
                style={{ x: dragX, y: dragY, rotate: dragRotate, transformOrigin: "top center" }}
                whileTap={{ cursor: "grabbing", scale: 1.015 }}
                className="flex flex-col items-center cursor-grab active:cursor-grabbing will-change-transform"
              >
                <div className="w-11 h-2.5 rounded-sm bg-[#3A3A3A] border border-white/15 shadow-sm" />
                <div className="w-1.5 h-3 bg-[#4A4A4A]" />

                <div className="relative -mt-1 w-[300px] h-[390px] rounded-2xl bg-[#F5F5F5] text-[#121212] p-5 shadow-2xl shadow-black/70 border border-white/80 flex flex-col justify-between">
                  <div>
                    {/* Slot cutout */}
                    <div className="mx-auto mb-3.5 w-10 h-1.5 rounded-full bg-[#181818]" />

                    {/* Name Pill Bar */}
                    <div className="w-full rounded-md bg-[#121212] px-3.5 py-2 mb-5">
                      <span className="font-headline text-[15px] font-medium text-[#F5F5F5] tracking-tight">
                        {agent.name}
                      </span>
                    </div>

                    <AnimatePresence mode="wait">
                      {!showBrief ? (
                        <motion.div
                          key="front"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.16, ease: "easeOut" }}
                          className="flex flex-col"
                        >
                          <div className="w-24 h-24 rounded-xl bg-white border border-black/10 shadow-sm flex items-center justify-center mb-5">
                            <div className="scale-[1.7] flex items-center justify-center">
                              <AgentAvatar agentId={agent.id} size="lg" />
                            </div>
                          </div>
                          <h3 className="font-headline text-[18px] font-semibold text-[#121212] leading-snug">
                            {agent.role}
                          </h3>
                          <p className="mt-1.5 font-body text-[13px] text-[#666666] leading-relaxed">
                            {agent.tagline}
                          </p>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="brief"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.16, ease: "easeOut" }}
                          className="flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => setShowBrief(false)}
                            className="mb-2.5 inline-flex items-center gap-1.5 self-start font-label text-[11px] font-medium text-[#525252] hover:text-[#121212] transition-colors"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>Back to Badge</span>
                          </button>
                          <div className="mb-2 inline-flex self-start rounded bg-black/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#121212]">
                            {agent.backend}
                          </div>
                          <div className="flex flex-col gap-1.5 font-body text-[12px] text-[#262626] leading-relaxed max-h-[168px] overflow-y-auto pr-1">
                            {agent.briefLines.map((line, i) => (
                              <p
                                key={i}
                                className={
                                  line === "Please provide:" ? "mt-1 font-medium text-[#525252]" : ""
                                }
                              >
                                {line}
                              </p>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Dashed Footer Divider */}
                  <div className="pt-3.5 border-t border-dashed border-black/20 flex items-center justify-between gap-3">
                    <span className="font-headline text-[14px] font-bold tracking-[0.14em] text-[#121212]">
                      OMEGA
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowBrief((v) => !v)}
                      className="rounded-md bg-[#121212] px-3 py-1.5 font-label text-[11px] font-medium text-[#F5F5F5] hover:bg-[#2E2E2E] transition-colors"
                    >
                      {showBrief ? "Show Badge" : "Role Description"}
                    </button>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          </div>
        </div>
      </div>
    </aside>
  );
}
