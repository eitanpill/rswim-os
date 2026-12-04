'use client';

import { useRef, type ReactNode } from 'react';

/**
 * A button that opens its content in a dialog: a sheet from the bottom on phones, a centred window on wider screens.
 * The content is rendered on the server and stays in the page, so forms inside work as usual and the dialog stays
 * open while they refresh the page.
 */
export function Modal({
  trigger,
  title,
  closeLabel,
  children,
  triggerClassName,
  testId,
  disabled = false,
}: {
  trigger: ReactNode;
  title: string;
  closeLabel: string;
  children: ReactNode;
  /** The trigger's look (e.g. `buttonVariants(...)`). */
  triggerClassName?: string;
  testId?: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => ref.current?.showModal()}
        className={triggerClassName}
        data-testid={testId ? `${testId}-open` : undefined}
      >
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-label={title}
        // A click on the backdrop (the dialog element itself, outside its panel) closes it.
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl border-0 bg-transparent p-0 backdrop:bg-[color-mix(in_oklch,var(--ink)_45%,transparent)] backdrop:backdrop-blur-[2px] sm:m-auto sm:max-h-[88dvh] sm:max-w-xl sm:rounded-3xl"
        data-testid={testId}
      >
        <div className="flex max-h-[inherit] flex-col bg-surface-raised text-ink">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <p className="truncate font-semibold">{title}</p>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label={closeLabel}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-line text-lg leading-none hover:bg-[color-mix(in_oklch,var(--ink)_6%,transparent)]"
              data-testid={testId ? `${testId}-close` : undefined}
            >
              ×
            </button>
          </div>
          <div className="overflow-y-auto overscroll-contain p-4">{children}</div>
        </div>
      </dialog>
    </>
  );
}
