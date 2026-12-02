/** A small ring that fills as steps are done, with the count in the middle (the bot's setup, a child's level). */
export function ProgressRing({
  done,
  total,
  label,
  small = false,
}: {
  done: number;
  total: number;
  label: string;
  small?: boolean;
}) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <span
      className={`relative flex shrink-0 items-center justify-center ${small ? 'size-11' : 'size-14'}`}
      role="img"
      aria-label={label}
    >
      <svg viewBox="0 0 52 52" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="26" cy="26" r={r} fill="none" strokeWidth="5" className="stroke-line" />
        <circle
          cx="26"
          cy="26"
          r={r}
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          className="stroke-brand-600"
          strokeDasharray={`${(c * done) / Math.max(total, 1)} ${c}`}
        />
      </svg>
      <span className="flex items-baseline leading-none" aria-hidden dir="ltr">
        <span className={small ? 'text-sm font-bold' : 'text-lg font-bold'}>{done}</span>
        <span className="text-[10px] text-ink-muted">/{total}</span>
      </span>
    </span>
  );
}
