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
    // Only Clarity's own function: until its tag has run, `window.clarity` can be the tag's <script id> element
    // (browsers expose elements by id on window), and an ad blocker may leave anything there.
    const clarity: unknown = (window as unknown as { clarity?: unknown }).clarity;
    if (typeof clarity !== 'function') return;
    try {
      (clarity as Clarity)('event', `${name}_${event}`);
    } catch {
      // Counting must never break the video.
    }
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
