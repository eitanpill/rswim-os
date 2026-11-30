import type { ReactNode } from 'react';

/** A friendly "nothing here (yet)" block: an icon in a floating bubble, a title, a hint and an optional action. */
export function EmptyState({
  icon,
  art,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  /** An illustration (image path) shown instead of the icon bubble. */
  art?: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 py-6 text-center text-ink-muted">
      {art ? (
        <img src={art} alt="" width={140} height={100} className="bob h-24 w-auto" />
      ) : (
        <div
          className="pop-in grid size-14 place-items-center rounded-full bg-brand-50 text-2xl text-brand-ink ring-4 ring-brand-50/50 [&_svg]:size-7"
          aria-hidden
        >
          <span className="bob">{icon ?? '🫧'}</span>
        </div>
      )}
      <p className="font-medium text-ink">{title}</p>
      {children ? <div className="max-w-xs text-sm">{children}</div> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
