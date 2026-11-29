'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Re-reads the page from the server every few seconds while something the worker does is still running (a GHL check,
 * a smart import reading), so the owner sees the result without reloading. Renders nothing; stops when unmounted, which
 * happens as soon as the server no longer renders it.
 */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = window.setInterval(() => router.refresh(), seconds * 1000);
    return () => window.clearInterval(id);
  }, [router, seconds]);
  return null;
}
