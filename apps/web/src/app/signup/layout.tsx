import type { ReactNode } from 'react';
import { Clarity } from '@/components/clarity';

/** The sign-up form is the sales page's next step, so Clarity follows the visitor here too (components/clarity.tsx). */
export default function SignupLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Clarity />
    </>
  );
}
