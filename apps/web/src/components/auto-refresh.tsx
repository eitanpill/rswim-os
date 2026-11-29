'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Re-reads the page from the server every few seconds while something the worker does is still running (a GHL check,
 * a smart import reading, a WhatsApp check, the first test message), so the owner sees the result without reloading.
 * Renders nothing; stops when unmounted, which happens as soon as the server no longer renders it, and gives up after
 * `forMinutes` so a page left open does not keep asking.
 */
export function AutoRefresh({
  seconds = 5,
  forMinutes = 15,
}: {
  seconds?: number;
  forMinutes?: number;
}) {
  const router = useRouter();
  useEffect(() => {
    const until = Date.now() + forMinutes * 60_000;
    const id = window.setInterval(() => {
      if (Date.now() > until) window.clearInterval(id);
      else router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(id);
  }, [router, seconds, forMinutes]);
  return null;
}
