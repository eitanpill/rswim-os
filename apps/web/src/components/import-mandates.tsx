import { getTranslations } from 'next-intl/server';
import type { MandateRow } from '@rswim/domain-imports';
import { Badge, Card, CardTitle } from '@rswim/ui';
import { requestMandatesAction } from '@/lib/import-actions';
import { ActionButton } from './form';

export type Base = '/admin/import' | '/dive/import';

/** Asking the families an import brought in to sign a new standing order, and who already did. */
export async function MandatesCard({
  base,
  importId,
  mandates,
}: {
  base: Base;
  importId: string;
  mandates: MandateRow[];
}) {
  if (mandates.length === 0) return null;
  const t = await getTranslations('imports');
  const byState = (state: string) => mandates.filter((m) => m.state === state).length;
  return (
    <Card>
      <CardTitle>{t('mandates.title')}</CardTitle>
      <p className="mb-3 text-sm text-ink-muted">{t('mandates.hint')}</p>
      <p className="mb-3 text-sm" data-testid="import-mandates-summary">
        {t('mandates.summary', {
          signed: byState('signed'),
          sent: byState('sent'),
          none: byState('none'),
        })}
      </p>
      {byState('none') ? (
        <ActionButton
          action={requestMandatesAction}
          fields={{ base, importId }}
          data-testid="import-mandates-send"
        >
          {t('mandates.send', { count: byState('none') })}
        </ActionButton>
      ) : null}
      <ul className="mt-3 divide-y divide-line text-sm" data-testid="import-mandates">
        {mandates.map((m) => (
          <li key={m.householdId} className="flex items-center justify-between gap-2 py-2">
            <span className="min-w-0 truncate" dir="auto">
              {m.name}
              {m.phone ? (
                <span className="ms-2 text-ink-muted" dir="ltr">
                  {m.phone}
                </span>
              ) : null}
            </span>
            <Badge tone={m.state === 'signed' ? 'ok' : m.state === 'sent' ? 'warn' : 'neutral'}>
              {t(`mandates.state.${m.state}`)}
            </Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}
