import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@rswim/ui';
import { SmartImportReview } from '@/components/ghl/smart-import';
import { notFound } from 'next/navigation';
import { requireSurface } from '@/lib/auth/session';
import { icons } from '@/components/icons';

/** One reading of a swim school's GHL sub-account: the owner reviews the sort and brings it in (feature A2). */
export default async function GhlImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ show?: string }>;
}) {
  const session = await requireSurface('admin');
  if (session.role !== 'owner') notFound();
  const { id } = await params;
  const { show } = await searchParams;
  const t = await getTranslations('ghlImport');
  return (
    <>
      <PageHeader icon={icons.plug} title={t('reviewTitle')} subtitle={t('reviewSubtitle')} />
      <Link
        href="/admin/integrations/ghl"
        className="mb-3 inline-block text-sm text-brand-ink underline"
      >
        {t('back')}
      </Link>
      <SmartImportReview
        id={id}
        base="/admin/integrations/ghl"
        show={show}
        leadsHref="/admin/leads"
      />
    </>
  );
}
