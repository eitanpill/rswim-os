import type { Metadata } from 'next';
import { PRODUCT } from '@rswim/contracts';
import { LEGAL_LINKS, LegalDocView, LegalNav } from '@/components/legal-doc';
import { SCHOOLS, USERS } from './content';

export const metadata: Metadata = {
  title: `תנאי שימוש · ${PRODUCT.name}`,
};

/** Public, no sign-in: the sign-up form and the stores link here. The businesses' terms first, then the users'. */
export default function TermsPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-10 px-4 py-10" data-testid="terms">
      <LegalNav links={LEGAL_LINKS} />
      <LegalDocView doc={SCHOOLS} />
      <hr className="border-line" />
      <LegalDocView doc={USERS} />
    </main>
  );
}
