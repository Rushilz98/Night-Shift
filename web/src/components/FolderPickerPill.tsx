"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Folder, FolderOpen, Loader2, X } from "lucide-react";

const STORAGE_KEY = "hypo_recent_folders_v1";

interface FolderMeta {
  exists: boolean;
  isDirectory: boolean;
  isGitRepo: boolean;
  path: string;
  name: string;
}

interface FolderPickerPillProps {
  value: string;
  onChange: (folder: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  error?: boolean;
}

function folderBasename(raw: string): string {
  let cleaned = raw.trim();
  while (cleaned.endsWith("\\") || cleaned.endsWith("/")) {
    cleaned = cleaned.slice(0, -1);
  }
  if (!cleaned) return "";
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function FolderPickerPill({
  value,
  onChange,
  open,
  onOpenChange,
  error = false,
}: FolderPickerPillProps) {
  const [draft, setDraft] = useState(value);
  const [recents, setRecents] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [validating, setValidating] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "warn" | "err"; text: string } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setRecents(parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0));
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open, onOpenChange]);

  function saveRecent(resolvedPath: string) {
    setRecents((prev) => {
      const next = [resolvedPath, ...prev.filter((item) => item !== resolvedPath)].slice(0, 5);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  async function commitFolder(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setValidating(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/folder/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: trimmed }),
      });
      const data = (await res.json()) as Partial<FolderMeta> & { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setStatusMsg({ kind: "err", text: data.error || "Failed to validate folder." });
        return;
      }
      if (!data.exists || !data.isDirectory) {
        setStatusMsg({ kind: "err", text: "Folder not found on disk. Check the path." });
        return;
      }
      const finalPath = data.path || trimmed;
      onChange(finalPath);
      saveRecent(finalPath);
      setStatusMsg({
        kind: data.isGitRepo ? "ok" : "warn",
        text: data.isGitRepo ? "Valid git repository" : "Valid folder (not a git repo yet)",
      });
      onOpenChange(false);
    } catch {
      setStatusMsg({
        kind: "err",
        text: "API server not running. Start `npm run ui:api` in a second terminal.",
      });
    } finally {
      setValidating(false);
    }
  }

  async function handleNativeBrowse() {
    setPicking(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/folder/pick", { method: "POST" });
      const data = (await res.json()) as Partial<FolderMeta> & {
        ok?: boolean;
        cancelled?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setStatusMsg({ kind: "err", text: data.error || "Could not open folder picker." });
        return;
      }
      if (data.cancelled || !data.path) {
        return;
      }
      onChange(data.path);
      saveRecent(data.path);
      setStatusMsg({
        kind: data.isGitRepo ? "ok" : "warn",
        text: data.isGitRepo ? "Valid git repository" : "Valid folder (not a git repo yet)",
      });
      onOpenChange(false);
    } catch {
      setStatusMsg({
        kind: "err",
        text: "API server not running. Start `npm run ui:api` in a second terminal.",
      });
    } finally {
      setPicking(false);
    }
  }

  const label = folderBasename(value);

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-label text-label-sm transition-colors duration-150 ${
          error
            ? "border-error/80 bg-error/10 text-error"
            : value
              ? "border-border-subtle bg-surface-secondary text-text-primary hover:border-text-secondary/60"
              : "border-dashed border-border-subtle bg-transparent text-text-secondary hover:text-text-primary hover:border-text-secondary/60"
        }`}
      >
        {value ? (
          <FolderOpen className="w-3.5 h-3.5 shrink-0 text-text-primary" />
        ) : (
          <Folder className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="max-w-[260px] truncate">
          {value ? label : error ? "Select a folder to start" : "Select repo folder…"}
        </span>
        {value && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear selected folder"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
              setStatusMsg(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                onChange("");
                setStatusMsg(null);
              }
            }}
            className="ml-0.5 rounded-full p-0.5 text-text-secondary hover:text-text-primary hover:bg-surface-elevated"
          >
            <X className="w-3 h-3" />
          </span>
        )}
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 z-50 w-[390px] rounded-xl border border-border-subtle bg-surface-elevated p-3.5 shadow-2xl shadow-black/75 anim-enter">
          <div className="flex items-center justify-between mb-2">
            <span className="font-title text-title-sm text-text-primary">Target repository folder</span>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="p-1 rounded text-text-secondary hover:text-text-primary hover:bg-surface"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="mb-2.5 font-body text-[12px] text-text-secondary leading-relaxed">
            No default repo is used. Paste a full local path or open the native Windows folder picker.
          </p>

          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setStatusMsg(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitFolder(draft);
                }
              }}
              placeholder="C:\path\to\your-repo"
              className="flex-1 min-w-0 rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 font-mono text-[12px] text-text-primary placeholder:text-text-secondary/60 focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void commitFolder(draft)}
              disabled={!draft.trim() || validating || picking}
              className="rounded-md bg-primary px-3 py-1.5 font-label text-label-sm text-on-primary hover:opacity-90 disabled:opacity-40 transition-opacity shrink-0 inline-flex items-center gap-1.5"
            >
              {validating && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>Use</span>
            </button>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void handleNativeBrowse()}
              disabled={picking || validating}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 font-label text-label-sm text-text-primary hover:bg-surface-secondary disabled:opacity-50 transition-colors"
            >
              {picking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5" />
              )}
              <span>{picking ? "Waiting for dialog…" : "Browse…"}</span>
            </button>
            <span className="font-body text-[11px] text-text-secondary">
              Native Windows picker · full path
            </span>
          </div>

          {statusMsg && (
            <div
              className={`mt-2.5 flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-body text-[11px] ${
                statusMsg.kind === "ok"
                  ? "border-success/40 bg-success/10 text-success"
                  : statusMsg.kind === "warn"
                    ? "border-warning/40 bg-warning/10 text-warning"
                    : "border-error/40 bg-error/10 text-error"
              }`}
            >
              {statusMsg.kind === "ok" ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {recents.length > 0 && (
            <div className="mt-3 pt-2.5 border-t border-border-subtle">
              <div className="flex items-center gap-1.5 mb-1.5 font-label text-[11px] text-text-secondary">
                <Clock className="w-3 h-3" />
                <span>Recent folders</span>
              </div>
              <div className="flex flex-col gap-1">
                {recents.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => void commitFolder(item)}
                    title={item}
                    className="w-full text-left rounded-md px-2 py-1.5 font-mono text-[11px] text-text-primary/90 hover:bg-surface truncate transition-colors"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
