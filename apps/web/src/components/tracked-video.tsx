'use client';

import { useRef, type ReactNode, type VideoHTMLAttributes } from 'react';

type Clarity = (command: 'event', name: string) => void;

/** The share of the video watched at which a Clarity event is sent, once each per page visit. */
const MARKS = [25, 50, 75] as const;

/**
 * A video whose plays are counted in Microsoft Clarity (Pit 2026-12-28: how many watched the sales page's video):
 * `<name>_play` on the first play, `<name>_25` / `_50` / `_75` as it passes those points and `<name>_end` at the end.
 * Without Clarity on the page (components/clarity.tsx) it is a plain video.
 */
export function TrackedVideo({
  name,
  children,
  ...props
}: { name: string; children: ReactNode } & VideoHTMLAttributes<HTMLVideoElement>) {
  const sent = useRef(new Set<string>());
  const send = (event: string) => {
    if (sent.current.has(event)) return;
    sent.current.add(event);
    const clarity = (window as unknown as { clarity?: Clarity }).clarity;
    clarity?.('event', `${name}_${event}`);
  };
  return (
    <video
      {...props}
      onPlay={() => send('play')}
      onEnded={() => send('end')}
      onTimeUpdate={(e) => {
        const v = e.currentTarget;
        if (!v.duration) return;
        const pct = (v.currentTime / v.duration) * 100;
        for (const mark of MARKS) if (pct >= mark) send(String(mark));
      }}
    >
      {children}
    </video>
  );
}
