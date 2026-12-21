"use client";

import { useState } from "react";
import { Check, FileText, GitBranch, GitMerge, Loader2, Trash2 } from "lucide-react";
import { ChatMarkdown } from "./ChatMarkdown";

interface WorktreeEntry {
  branch: string;
  worktreePath: string;
  agentId: string;
}

interface ReportResponse {
  ok: boolean;
  runId: string;
  mdPath: string;
  htmlPath: string;
  markdown: string;
  worktrees: WorktreeEntry[];
  error?: string;
}

interface MorningReportCardProps {
  runId: string;
}

export function MorningReportCard({ runId }: MorningReportCardProps) {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyBranch, setBusyBranch] = useState<string | null>(null);
  const [branchStatus, setBranchStatus] = useState<Record<string, { kind: "merged" | "discarded" | "error"; message: string }>>({});

  async function loadReport() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/report`);
      const data = (await res.json()) as ReportResponse;
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not generate morning report.");
        return;
      }
      setReport(data);
    } catch {
      setError("Could not reach http://127.0.0.1:4177.");
    } finally {
      setLoading(false);
    }
  }

  async function handleMerge(wt: WorktreeEntry) {
    setBusyBranch(wt.branch);
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/worktree/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branch: wt.branch }),
      });
      const data = (await res.json()) as { ok?: boolean; stdout?: string; stderr?: string; error?: string };
      if (!res.ok || !data.ok) {
        setBranchStatus((prev) => ({
          ...prev,
          [wt.branch]: { kind: "error", message: data.error || data.stderr || "Merge failed." },
        }));
        return;
      }
      setBranchStatus((prev) => ({
        ...prev,
        [wt.branch]: { kind: "merged", message: data.stdout || "Merged into current branch." },
      }));
    } catch {
      setBranchStatus((prev) => ({
        ...prev,
        [wt.branch]: { kind: "error", message: "API bridge unreachable." },
      }));
    } finally {
      setBusyBranch(null);
    }
  }

  async function handleDiscard(wt: WorktreeEntry) {
    setBusyBranch(wt.branch);
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/worktree/discard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branch: wt.branch, worktreePath: wt.worktreePath }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setBranchStatus((prev) => ({
          ...prev,
          [wt.branch]: { kind: "error", message: data.error || "Discard failed." },
        }));
        return;
      }
      setBranchStatus((prev) => ({
        ...prev,
        [wt.branch]: { kind: "discarded", message: "Worktree & branch discarded." },
      }));
    } catch {
      setBranchStatus((prev) => ({
        ...prev,
        [wt.branch]: { kind: "error", message: "API bridge unreachable." },
      }));
    } finally {
      setBusyBranch(null);
    }
  }

  if (!report) {
    return (
      <div className="pt-1 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadReport()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-1.5 font-label text-label-sm text-text-primary hover:border-primary/60 disabled:opacity-50 transition-colors"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileText className="w-3.5 h-3.5" />
          )}
          <span>{loading ? "Generating report…" : "Morning Report & Worktrees"}</span>
        </button>
        {error && <span className="font-body text-[12px] text-error">{error}</span>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-secondary/70 p-4 flex flex-col gap-3.5 anim-enter">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-text-primary shrink-0" />
          <div className="min-w-0">
            <h4 className="font-title text-title-sm text-text-primary">Morning Report</h4>
            <p className="font-mono text-[11px] text-text-secondary truncate" title={report.mdPath}>
              {report.mdPath}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setReport(null)}
          className="font-label text-[11px] text-text-secondary hover:text-text-primary transition-colors shrink-0"
        >
          Hide
        </button>
      </div>

      {report.worktrees.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="font-label text-[11px] uppercase tracking-wider text-text-secondary">
            Preserved Worktrees
          </div>
          {report.worktrees.map((wt) => {
            const st = branchStatus[wt.branch];
            const isBusy = busyBranch === wt.branch;
            return (
              <div
                key={wt.branch}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-2 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <GitBranch className="w-3.5 h-3.5 text-text-secondary shrink-0" />
                    <span className="font-mono text-[12px] text-text-primary truncate">{wt.branch}</span>
                    <span className="font-label text-[11px] text-text-secondary">({wt.agentId})</span>
                  </div>
                  {!st || st.kind === "error" ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDiscard(wt)}
                        className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-secondary px-2.5 py-1 font-label text-[11px] text-text-secondary hover:text-error hover:border-error/60 disabled:opacity-50 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Discard</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleMerge(wt)}
                        className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 font-label text-[11px] text-on-primary hover:opacity-90 disabled:opacity-50 transition-opacity"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <GitMerge className="w-3 h-3" />
                        )}
                        <span>Merge into main</span>
                      </button>
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-label text-[11px] text-text-secondary">
                      <Check className="w-3 h-3" />
                      {st.kind === "merged" ? "Merged" : "Discarded"}
                    </span>
                  )}
                </div>
                {st && (
                  <p
                    className={`font-mono text-[11px] ${
                      st.kind === "error" ? "text-error" : "text-text-secondary"
                    }`}
                  >
                    {st.message}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {report.markdown ? (
        <div className="max-h-[420px] overflow-y-auto rounded-lg border border-border-subtle bg-surface px-3.5 py-3 text-[12.5px] leading-relaxed">
          <ChatMarkdown text={report.markdown} />
        </div>
      ) : (
        <p className="font-body text-[12.5px] text-text-secondary">
          Report generated at <code className="font-mono">{report.htmlPath}</code>.
        </p>
      )}
    </div>
  );
}
