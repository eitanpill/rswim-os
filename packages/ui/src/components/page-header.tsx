import type { ReactNode } from 'react';

export function PageHeader({
  title,
  subtitle,
  actions,
  icon,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** A small emoji or glyph shown beside the title. */
  icon?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-[min(100%,16rem)] flex-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          {icon ? (
            <span
              aria-hidden
              data-glow-icon=""
              className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-50 text-xl text-brand-ink [&_svg]:size-[22px]"
            >
              {icon}
            </span>
          ) : null}
          {title}
        </h1>
        {/* A div, not a paragraph: a subtitle may be a block of its own (the owner home's date line), and a block
            inside a paragraph is invalid HTML that React answers by drawing the whole page again in the browser. */}
        {subtitle ? <div className="mt-1 text-ink-muted">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
