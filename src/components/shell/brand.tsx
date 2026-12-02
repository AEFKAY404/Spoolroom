/** Spoolroom wordmark: a spool glyph + set in tight sans. */
export function Brand({ compact }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
        <circle cx="16" cy="16" r="15" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="16" cy="16" r="11" fill="var(--accent)" />
        <circle cx="16" cy="16" r="5" fill="var(--bg)" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      {!compact && <span className="text-[17px] font-semibold tracking-[-0.03em]">Spoolroom</span>}
    </span>
  );
}
