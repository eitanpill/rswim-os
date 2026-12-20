import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { WhatsappScan } from '@rswim/domain-imports';
import { Badge, Card } from '@rswim/ui';
import { ActionButton } from '@/components/form';
import { requestWhatsappScanAction } from '@/app/admin/onboarding/actions';

const KNOWN_FAILURES = ['no_whatsapp', 'ai_unavailable'] as const;

/**
 * The WhatsApp scan at setup, on the owner's first-steps screen: what it found, the way to review each result, and a
 * button to scan (again). It starts by itself when WhatsApp is connected.
 */
export async function WhatsappScanCard({ scan }: { scan: WhatsappScan | null }) {
  const t = await getTranslations('whatsappScan');
  const s = scan?.stats ?? {};
  const n = (k: string) => s[k] ?? 0;
  const why = (scan?.error ?? '') as (typeof KNOWN_FAILURES)[number];
  return (
    <Card className="mb-4" data-testid="whatsapp-scan">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold">{t('title')}</p>
        {scan?.auto ? <Badge>{t('auto')}</Badge> : null}
      </div>
      <p className="mb-2 text-sm text-ink-muted">{t('hint')}</p>
      {scan?.status === 'running' ? (
        <p className="text-sm" data-testid="whatsapp-scan-running">
          {t('running')}
        </p>
      ) : null}
      {scan?.status === 'failed' ? (
        <p className="text-sm text-danger-ink" data-testid="whatsapp-scan-failed">
          {t('failed', {
            why: t(`why.${KNOWN_FAILURES.includes(why) ? why : 'other'}`),
          })}
        </p>
      ) : null}
      {scan?.status === 'succeeded' ? (
        <div className="text-sm" data-testid="whatsapp-scan-done">
          <p>
            {t('done', {
              read: n('read'),
              rows: n('rows'),
              groups: n('groups'),
              answers: n('answers'),
            })}
          </p>
          {n('noSlot') + n('leads') > 0 ? (
            <p className="text-ink-muted">
              {t('more', { noSlot: n('noSlot'), leads: n('leads') })}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {scan.draftId ? (
              <Link
                href={`/admin/import/${scan.draftId}`}
                className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
              >
                {t('reviewRoster')}
              </Link>
            ) : null}
            {n('answers') > 0 ? (
              <Link
                href="/admin/messages/bot"
                className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-semibold text-brand-ink hover:border-brand-500"
              >
                {t('reviewAnswers')}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
      {scan?.status !== 'running' ? (
        <div className="mt-3">
          <ActionButton
            action={requestWhatsappScanAction}
            variant={scan ? 'ghost' : undefined}
            showSuccess
            data-testid="whatsapp-scan-start"
          >
            {scan ? t('again') : t('start')}
          </ActionButton>
        </div>
      ) : null}
    </Card>
  );
}
