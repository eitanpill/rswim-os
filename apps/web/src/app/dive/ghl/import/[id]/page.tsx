import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SmartImportReview } from '@/components/ghl/smart-import';
import { requireDivePage } from '../../../_ui/access';
import { Hero } from '../../../_ui/kit';

/** One reading of a freediving club's GHL sub-account: the owner reviews the sort and brings it in (feature A2). */
export default async function DiveGhlImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ show?: string }>;
}) {
  const { role } = await requireDivePage('ghl');
  if (role !== 'owner') notFound();
  const { id } = await params;
  const { show } = await searchParams;
  const t = await getTranslations('ghlImport');
  return (
    <div className="flex flex-col gap-5">
      <Hero kicker={t('kickerDive')} title={t('reviewTitle')} sub={t('reviewSubtitle')} />
      <Link href="/dive/ghl" className="text-sm text-brand-ink underline">
        {t('back')}
      </Link>
      <SmartImportReview id={id} base="/dive/ghl" show={show} leadsHref="/dive/office" />
    </div>
  );
}
