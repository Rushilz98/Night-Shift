"use client";

import { useState } from "react";
import { AlertCircle, Check, Loader2, Navigation, X } from "lucide-react";

export interface PendingDecisionItem {
  id: string;
  title: string;
  reason: string;
  status: string;
}

interface ApprovalCardProps {
  decision: PendingDecisionItem;
  busy?: boolean;
  onResolve: (decisionId: string, status: "approved" | "steered" | "rejected", note: string) => void;
}

export function ApprovalCard({ decision, busy = false, onResolve }: ApprovalCardProps) {
  const [note, setNote] = useState("");

  function submit(status: "approved" | "steered" | "rejected") {
    const defaultNote =
      status === "approved"
        ? "Approved via Project-Hypo UI."
        : status === "rejected"
          ? "Rejected via Project-Hypo UI."
          : "Steered via Project-Hypo UI.";
    onResolve(decision.id, status, note.trim() || defaultNote);
    setNote("");
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-secondary/80 p-4 flex flex-col gap-3 anim-enter">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 w-6 h-6 rounded-md bg-surface-elevated border border-border-subtle flex items-center justify-center shrink-0 text-text-primary">
          <AlertCircle className="w-3.5 h-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-label text-[11px] uppercase tracking-wider text-text-secondary">
            Approval Needed
          </div>
          <h4 className="mt-0.5 font-title text-title-sm text-text-primary">
            {decision.title}
          </h4>
          {decision.reason && (
            <p className="mt-1 font-body text-[12.5px] text-text-secondary leading-relaxed">
              {decision.reason}
            </p>
          )}
        </div>
      </div>

      <input
        type="text"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional note or steering instruction for Omega…"
        className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-2 font-body text-[12.5px] text-text-primary placeholder:text-text-secondary/60 focus:border-primary focus:outline-none"
      />

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => submit("rejected")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 font-label text-label-sm text-text-secondary hover:text-error hover:border-error/60 disabled:opacity-50 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
          <span>Reject</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => submit("steered")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-elevated px-3 py-1.5 font-label text-label-sm text-text-primary hover:border-text-secondary/70 disabled:opacity-50 transition-colors"
        >
          <Navigation className="w-3.5 h-3.5" />
          <span>Steer</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => submit("approved")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 font-label text-label-sm text-on-primary hover:opacity-90 disabled:opacity-50 transition-opacity"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          <span>Approve</span>
        </button>
      </div>
    </div>
  );
}
