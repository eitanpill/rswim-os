import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { myBranding, onboardingStatus, type OnboardingStep } from '@rswim/domain-platform';
import { Badge, Card, PageHeader } from '@rswim/ui';
import { withSession } from '@/lib/db';

const HREF: Record<OnboardingStep, string> = {
  regulations: '/admin/templates',
  venue: '/admin/venues/new',
  catalog: '/admin/templates',
  branding: '/admin/branding',
  messages: '/admin/templates',
  domain: '/admin/branding',
  staff: '/admin/staff',
};

/** What the owner sends us for the free setup (the same list the platform console emails her). */
const SETUP_REQUEST_ITEMS = ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8'] as const;

/** A new school's first steps, ticked off from what it already has (nothing to mark by hand). */
export default async function OnboardingPage() {
  const t = await getTranslations('platform.onboarding');
  const { list, school } = await withSession(async (tx) => ({
    list: await onboardingStatus(tx),
    school: (await myBranding(tx)).name ?? '',
  }));
  // Our team's WhatsApp for the free setup (digits only), when the platform set one.
  const support = (process.env.RSWIM_SUPPORT_WHATSAPP ?? '').replace(/\D/g, '');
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
        <div className="flex flex-wrap gap-2">
          <Link
            href="/admin/import"
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
          >
            {t('ourSetup.upload')}
          </Link>
          {support ? (
            <a
              href={`https://wa.me/${support}?text=${encodeURIComponent(t('ourSetup.whatsappText', { school }))}`}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="our-setup-whatsapp"
              className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-semibold hover:border-brand-500"
            >
              {t('ourSetup.whatsapp')}
            </a>
          ) : null}
        </div>
      </Card>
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
