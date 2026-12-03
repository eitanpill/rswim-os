import type { Metadata } from 'next';
import { PRODUCT } from '@rswim/contracts';
import { LEGAL_LINKS, LegalDocView, LegalNav } from '@/components/legal-doc';
import { DPA } from './content';

export const metadata: Metadata = {
  title: `הסכם עיבוד מידע · ${PRODUCT.name}`,
};

/** Public, no sign-in: the data processing agreement every business accepts at sign-up with the terms. */
export default function DpaPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-10 px-4 py-10" data-testid="dpa">
      <LegalNav links={LEGAL_LINKS} />
      <LegalDocView doc={DPA} />
    </main>
  );
}
