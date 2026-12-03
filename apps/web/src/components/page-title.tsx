'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Names the browser tab after the page (fix plan, stage 11): the page's own heading, then the product, so tabs,
 * history and screen readers tell the pages apart. A page without a heading keeps the product's name. The name comes
 * from the server: importing the contracts package here would bring its validation library into the browser, and that
 * library probes for `eval`, which the content policy refuses.
 */
export function PageTitle({ product }: { product: string }) {
  const pathname = usePathname();
  useEffect(() => {
    const heading = document.querySelector('main h1')?.textContent?.trim();
    document.title = heading ? `${heading} · ${product}` : product;
  }, [pathname, product]);
  return null;
}
