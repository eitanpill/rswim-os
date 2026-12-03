'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { PRODUCT } from '@rswim/contracts';

/**
 * Names the browser tab after the page (fix plan, stage 11): the page's own heading, then the product, so tabs,
 * history and screen readers tell the pages apart. A page without a heading keeps the product's name.
 */
export function PageTitle() {
  const pathname = usePathname();
  useEffect(() => {
    const heading = document.querySelector('main h1')?.textContent?.trim();
    document.title = heading ? `${heading} · ${PRODUCT.name}` : PRODUCT.name;
  }, [pathname]);
  return null;
}
