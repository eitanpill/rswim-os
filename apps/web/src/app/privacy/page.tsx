import type { Metadata } from 'next';
import { PRODUCT } from '@rswim/contracts';
import { LEGAL_LINKS, LegalDocView, LegalNav } from '@/components/legal-doc';
import { EN, HE } from './content';

export const metadata: Metadata = {
  title: `Privacy policy · מדיניות פרטיות · ${PRODUCT.name}`,
};

/** Public, no sign-in: the URL Meta (WhatsApp) and the app stores link to. Hebrew first, English below. */
export default function PrivacyPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-10 px-4 py-10" data-testid="privacy">
      <LegalNav links={[...LEGAL_LINKS, { href: '#en', label: 'English' }]} />
      <LegalDocView doc={HE} />
      <hr className="border-line" />
      <LegalDocView doc={EN} />
    </main>
  );
}
