'use client';

import type { ReactNode } from 'react';
import { useFormResult } from '@/components/form';
import { salesCalendarUrl } from '@/lib/sales-call';

/**
 * The call's two steps in one form: the name and phone first; once they are kept, the team's calendar in their place,
 * already filled in, to pick a time.
 */
export function CallSteps({
  children,
  pickTitle,
  pickHint,
  frameTitle,
}: {
  children: ReactNode;
  pickTitle: string;
  pickHint: string;
  frameTitle: string;
}) {
  const data = useFormResult().data;
  if (!data?.name || !data.phone) return <>{children}</>;
  return (
    <div className="flex flex-col gap-2" data-testid="call-calendar">
      <p role="status" className="font-bold">
        {pickTitle}
      </p>
      <p className="text-sm text-ink-muted">{pickHint}</p>
      <iframe
        src={salesCalendarUrl(data.name, data.phone)}
        title={frameTitle}
        className="h-[44rem] w-full rounded-xl border border-line bg-white"
      />
    </div>
  );
}
