export function OmegaLogo({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
