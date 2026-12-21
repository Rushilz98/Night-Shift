"use client";

import { useEffect, useRef, useState } from "react";
import { FolderOpen, Loader2, Paperclip, Plus } from "lucide-react";

export interface UploadedAttachment {
  name: string;
  savedPath: string;
  bytes: number;
  extractedText: string;
  extractor?: string;
}

interface AttachMenuButtonProps {
  direction?: "up" | "down";
  busy?: boolean;
  onFilesSelected: (files: FileList) => void;
  onPickFolder: () => void;
}

const ACCEPT_EXTENSIONS = [
  ".pdf",
  ".py",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".txt",
  ".csv",
  ".tsv",
  ".yaml",
  ".yml",
  ".toml",
  ".sh",
  ".ps1",
  ".sql",
  ".html",
  ".css",
  ".go",
  ".rs",
  ".java",
  ".c",
  ".cpp",
  ".h",
  ".ipynb",
].join(",");

export function AttachMenuButton({
  direction = "up",
  busy = false,
  onFilesSelected,
  onPickFolder,
}: AttachMenuButtonProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (ev: MouseEvent) => {
      if (!wrapRef.current?.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={ACCEPT_EXTENSIONS}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onFilesSelected(e.target.files);
          }
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={busy}
        title="Attach files or choose repository folder"
        className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-surface-elevated disabled:opacity-50 transition-colors duration-state-change shrink-0"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
      </button>

      {open && (
        <div
          className={`absolute left-0 z-40 w-56 rounded-xl border border-border-subtle bg-surface-elevated p-1.5 shadow-xl ${
            direction === "up" ? "bottom-full mb-2" : "top-full mt-2"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              fileRef.current?.click();
            }}
            className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-body text-text-primary hover:bg-surface-secondary transition-colors"
          >
            <Paperclip className="w-3.5 h-3.5 text-text-secondary shrink-0" />
            <span>Attach PDF / code files</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onPickFolder();
            }}
            className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-body text-text-primary hover:bg-surface-secondary transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5 text-text-secondary shrink-0" />
            <span>Select repo folder</span>
          </button>
        </div>
      )}
    </div>
  );
}
