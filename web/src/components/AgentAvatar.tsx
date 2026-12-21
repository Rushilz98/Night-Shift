"use client";

import { createAvatar } from "@dicebear/core";
import { notionists } from "@dicebear/collection";

export type AvatarSize = "sm" | "md" | "lg" | "xl";

interface AgentAvatarProps {
  agentId: string;
  size?: AvatarSize;
  active?: boolean;
}

const SEED_MAP: Record<string, string> = {
  diag: "hypo-diagnostician-felix",
  scout: "hypo-literature-scout-clara",
  worker: "hypo-tirion-builder-nova",
  verifier: "hypo-verifier-auditor-arthur",
};

const uriCache = new Map<string, string>();

function getAvatarUri(agentId: string): string {
  const seed = SEED_MAP[agentId] ?? `hypo-agent-${agentId}`;
  const cached = uriCache.get(seed);
  if (cached) return cached;

  const uri = createAvatar(notionists, {
    seed,
    backgroundColor: ["ffffff"],
    radius: 0,
    scale: 112,
  }).toDataUri();

  uriCache.set(seed, uri);
  return uri;
}

/**
 * Monochrome DiceBear Notionists character portraits for each specialist agent.
 * Deterministic per agent ID so dynamically spawned agents always get a unique face.
 */
export function AgentAvatar({ agentId, size = "sm", active = false }: AgentAvatarProps) {
  const dim =
    size === "xl"
      ? "w-24 h-24 rounded-xl"
      : size === "lg"
        ? "w-11 h-11 rounded-xl"
        : size === "md"
          ? "w-7 h-7 rounded-md"
          : "w-5 h-5 rounded-md";

  const src = getAvatarUri(agentId);

  return (
    <span
      className={`${dim} bg-white border border-black/10 overflow-hidden flex items-center justify-center shrink-0 shadow-sm transition-transform duration-150 ${
        active ? "anim-bob" : ""
      }`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        draggable={false}
        className="w-full h-full object-cover grayscale contrast-125"
      />
    </span>
  );
}
