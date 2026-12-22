'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';

/**
 * The families search box: the list follows what is typed (a short pause, no button), and Enter still works without
 * JavaScript through the surrounding GET form.
 */
export function LiveSearch({
  defaultValue,
  placeholder,
  icon,
}: {
  defaultValue: string;
  placeholder: string;
  icon: ReactNode;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(defaultValue);
  const [pending, startTransition] = useTransition();
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => {
      const next = new URLSearchParams(params.toString());
      if (value.trim()) next.set('q', value.trim());
      else next.delete('q');
      next.delete('page');
      const qs = next.toString();
      startTransition(() => router.replace(qs ? `${path}?${qs}` : path, { scroll: false }));
    }, 300);
    return () => clearTimeout(timer);
    // Only the typed text starts a search; the address is read fresh when it does.
  }, [value]);

  return (
    <div className="relative flex-1">
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-ink-muted [&_svg]:size-5"
      >
        {icon}
      </span>
      <input
        id="family-q"
        name="q"
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-busy={pending}
        className="min-h-tap w-full rounded-xl border border-line bg-surface ps-10 pe-3 text-base focus-visible:outline-2 focus-visible:outline-brand-500"
      />
    </div>
  );
}
