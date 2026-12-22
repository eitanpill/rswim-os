import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { latestWhatsappScan } from '@rswim/domain-imports';
import { onboardingStatus, type OnboardingStep } from '@rswim/domain-platform';
import { Badge, Card, PageHeader } from '@rswim/ui';
import { withSession } from '@/lib/db';
import { WhatsappScanCard } from '@/components/whatsapp-scan/card';
import { sourcesFor } from '@/components/import-source';

const HREF: Record<OnboardingStep, string> = {
  regulations: '/admin/templates',
  venue: '/admin/venues/new',
  catalog: '/admin/templates',
  branding: '/admin/branding',
  messages: '/admin/templates',
  domain: '/admin/branding',
  staff: '/admin/staff',
};

/** What the owner uploads for the free setup, sorted by the import brain (the same list the console emails her). */
const SETUP_REQUEST_ITEMS = ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8'] as const;

/** A new school's first steps, ticked off from what it already has (nothing to mark by hand). */
export default async function OnboardingPage() {
  const t = await getTranslations('platform.onboarding');
  const from = await getTranslations('imports.from');
  const { list, scan } = await withSession(async (tx) => ({
    list: await onboardingStatus(tx),
    scan: await latestWhatsappScan(tx),
  }));
  return (
    <>
      <PageHeader
        title={t('title')}
        subtitle={
          list.ready
            ? t('ready')
            : t('progress', { done: list.doneCount, total: list.steps.length })
        }
      />
      <Card className="mb-4" data-testid="our-setup">
        <p className="font-semibold">{t('ourSetup.title')}</p>
        <p className="mb-2 text-sm text-ink-muted">{t('ourSetup.hint')}</p>
        <ul className="mb-3 list-disc ps-5 text-sm">
          {SETUP_REQUEST_ITEMS.map((i) => (
            <li key={i}>{t(`ourSetup.items.${i}`)}</li>
          ))}
        </ul>
        <p className="mb-2 text-sm font-medium">{from('title')}</p>
        <nav
          className="mb-3 flex flex-wrap gap-2"
          aria-label={from('title')}
          data-testid="onboarding-from"
        >
          {sourcesFor('/admin/import').map((s) => (
            <Link
              key={s}
              href={`/admin/import?from=${s}#import-source`}
              className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-medium hover:border-brand-500"
            >
              {from(`names.${s}`)}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/admin/import"
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
          >
            {t('ourSetup.upload')}
          </Link>
        </div>
      </Card>
      <WhatsappScanCard scan={scan} />
      <ol className="flex flex-col gap-3">
        {list.steps.map((s, i) => (
          <li key={s.step}>
            <Link
              href={HREF[s.step]}
              className="block"
              data-testid={`step-${s.step}`}
              data-done={s.done}
            >
              <Card className="flex items-center gap-3 hover:border-brand-500">
                <span
                  aria-hidden
                  className={
                    s.done
                      ? 'flex size-8 shrink-0 items-center justify-center rounded-full bg-ok-strong text-white'
                      : 'flex size-8 shrink-0 items-center justify-center rounded-full border border-line'
                  }
                >
                  {s.done ? '✓' : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{t(`steps.${s.step}.title`)}</p>
                  <p className="text-sm text-ink-muted">{t(`steps.${s.step}.hint`)}</p>
                </div>
                {s.done ? (
                  <Badge tone="ok">{t('done')}</Badge>
                ) : s.optional ? (
                  <Badge>{t('optional')}</Badge>
                ) : null}
              </Card>
            </Link>
          </li>
        ))}
      </ol>
      <Link href="/admin/import" className="mt-4 block" data-testid="onboarding-import">
        <Card className="hover:border-brand-500">
          <p className="font-semibold">{t('import.title')}</p>
          <p className="text-sm text-ink-muted">{t('import.hint')}</p>
        </Card>
      </Link>
    </>
  );
}
