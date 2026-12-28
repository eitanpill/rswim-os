import type { ReactNode } from 'react';
import { Clarity } from '@/components/clarity';

/** The call form is the sales page's main next step, so Clarity follows the visitor here too (components/clarity.tsx). */
export default function CallLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Clarity />
    </>
  );
}
