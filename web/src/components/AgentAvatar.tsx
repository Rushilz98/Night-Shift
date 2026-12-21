interface AgentAvatarProps {
  agentId: string;
  size?: "sm" | "md" | "lg";
  active?: boolean;
}

/**
 * Playful monochrome Kimi-inspired geometric character badges for each specialist agent.
 */
export function AgentAvatar({ agentId, size = "sm", active = false }: AgentAvatarProps) {
  const dim =
    size === "lg"
      ? "w-10 h-10 rounded-xl"
      : size === "md"
        ? "w-6 h-6 rounded-md"
        : "w-5 h-5 rounded-md";

  const iconDim = size === "lg" ? "w-7 h-7" : size === "md" ? "w-4 h-4" : "w-3.5 h-3.5";

  return (
    <span
      className={`${dim} bg-text-primary text-on-primary flex items-center justify-center shrink-0 shadow-sm transition-transform duration-150 ${
        active ? "anim-bob" : ""
      }`}
    >
      {agentId === "diag" && (
        /* Diagnostician: glasses + focused eyes */
        <svg viewBox="0 0 24 24" className={iconDim} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="11" r="3" />
          <circle cx="16" cy="11" r="3" />
          <path d="M11 11h2" />
          <path d="M9 17c1.5 1.2 4.5 1.2 6 0" />
        </svg>
      )}
      {agentId === "scout" && (
        /* Literature Scout: curious tilted hat / spark eyes */
        <svg viewBox="0 0 24 24" className={iconDim} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 9h16" />
          <path d="M7 9l2-4h6l2 4" />
          <circle cx="9.5" cy="14" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="14.5" cy="14" r="1.1" fill="currentColor" stroke="none" />
          <path d="M9.5 18c1.2.9 3.8.9 5 0" />
        </svg>
      )}
      {agentId === "worker" && (
        /* Tirion: sharp visor / builder bot */
        <svg viewBox="0 0 24 24" className={iconDim} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 4v3" />
          <rect x="4" y="7" width="16" height="12" rx="4" />
          <path d="M8.5 13h2" />
          <path d="M13.5 13h2" />
          <path d="M10 16h4" />
        </svg>
      )}
      {agentId === "verifier" && (
        /* Verifier: mustache / strict inspector */
        <svg viewBox="0 0 24 24" className={iconDim} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="10" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="15" cy="10" r="1.1" fill="currentColor" stroke="none" />
          <path d="M6.5 15c1.5-2 4-2 5.5 0 1.5-2 4-2 5.5 0" />
          <path d="M10 19h4" />
        </svg>
      )}
      {agentId !== "diag" && agentId !== "scout" && agentId !== "worker" && agentId !== "verifier" && (
        <svg viewBox="0 0 24 24" className={iconDim} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="10" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="15" cy="10" r="1.1" fill="currentColor" stroke="none" />
          <path d="M8 15c2 2 6 2 8 0" />
        </svg>
      )}
    </span>
  );
}
