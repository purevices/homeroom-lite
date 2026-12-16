/** The Homeroom mark: an "H" built from three equalizer bars. Same shape as the app icon. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="14" fill="var(--surface-active)" />
      <rect x="14" y="14" width="10" height="36" rx="5" fill="var(--accent)" />
      <rect x="27" y="24" width="10" height="16" rx="5" fill="var(--accent)" />
      <rect x="40" y="14" width="10" height="36" rx="5" fill="var(--accent)" />
    </svg>
  );
}
