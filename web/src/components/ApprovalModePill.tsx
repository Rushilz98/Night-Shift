"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Eye, Hand, Zap } from "lucide-react";

export type ApprovalMode = "readonly" | "manual" | "auto";

interface ApprovalModePillProps {
  value: ApprovalMode;
  onChange: (mode: ApprovalMode) => void;
  direction?: "up" | "down";
}

const OPTIONS: Array<{
  id: ApprovalMode;
  label: string;
  shortLabel: string;
  desc: string;
  Icon: typeof Eye;
}> = [
  {
    id: "readonly",
    label: "Read-Only Audit",
    shortLabel: "Read-Only",
    desc: "Inspect and plan only. Zero file edits.",
    Icon: Eye,
  },
  {
    id: "manual",
    label: "Manual Approval",
    shortLabel: "Manual",
    desc: "Pauses for Approve / Steer / Reject on decisions.",
    Icon: Hand,
  },
  {
    id: "auto",
    label: "Auto (Overnight)",
    shortLabel: "Auto",
    desc: "Runs continuously (e.g. 6h straight) — auto-approves safe checkpoints.",
    Icon: Zap,
  },
];

export function ApprovalModePill({
  value,
  onChange,
  direction = "up",
}: ApprovalModePillProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const current = OPTIONS.find((o) => o.id === value) ?? OPTIONS[1];
  const CurrentIcon = current.Icon;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Approval mode: ${current.label}`}
        className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 font-label text-[12px] whitespace-nowrap transition-colors duration-150 ${
          value === "auto"
            ? "border-primary bg-primary text-on-primary"
            : value === "readonly"
              ? "border-border-subtle bg-surface text-text-primary hover:border-text-secondary/60"
              : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:border-text-secondary/60"
        }`}
      >
        <CurrentIcon className="w-3.5 h-3.5 shrink-0" />
        <span>{current.shortLabel}</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-75 shrink-0" />
      </button>

      {open && (
        <div
          className={`absolute right-0 z-50 w-[248px] rounded-xl border border-border-subtle ring-1 ring-white/5 bg-surface-elevated p-1.5 shadow-2xl shadow-black/80 anim-enter ${
            direction === "down" ? "top-full mt-2" : "bottom-full mb-2"
          }`}
        >
          {OPTIONS.map(({ id, label, desc, Icon }) => {
            const active = id === value;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  onChange(id);
                  setOpen(false);
                }}
                className={`w-full rounded-lg px-2.5 py-2 text-left transition-colors ${
                  active ? "bg-surface text-text-primary" : "text-text-secondary hover:bg-surface/60 hover:text-text-primary"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-title text-[12.5px] font-medium">{label}</span>
                  {active && (
                    <span className="ml-auto w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                  )}
                </div>
                <p className="mt-0.5 pl-[22px] font-body text-[11px] text-text-secondary leading-snug">
                  {desc}
                </p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
