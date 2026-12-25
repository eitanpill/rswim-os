import { getTranslations } from 'next-intl/server';
import { periodBounds, type RateRow } from '@rswim/domain-payroll';
import { Badge, Card, CardTitle, EmptyState } from '@rswim/ui';
import { ActionForm, Field, SelectField, SubmitButton } from '@/components/form';
import { money } from '@/lib/billing';
import { dmy, enumLabel, todayIL } from '@/lib/options';
import { hoursOf } from '@/lib/staffops';
import { setBaseRateAction } from '../ops-actions';

/**
 * "How much each instructor gets": one line per active instructor with the rate in force (per hour, by the lessons'
 * real minutes, or per lesson held) and what the month comes to so far, and a short form to set or change the rate.
 * A first rate starts at the shown month's first day, so that month's lessons are priced at once; a change starts today.
 */
export async function RateBoard({ rows, period }: { rows: RateRow[]; period: string }) {
  const t = await getTranslations('staffops.payroll.rates');
  const label = await enumLabel();
  const fmt = await money();
  const today = todayIL();
  const { from } = periodBounds(period);
  const missing = rows.filter((r) => !r.rate).length;
  return (
    <Card data-testid="rate-board">
      <CardTitle aside={missing ? <Badge tone="warn">{t('missing', { n: missing })}</Badge> : null}>
        {t('title')}
      </CardTitle>
      <p className="mb-3 text-sm text-ink-muted">{t('hint')}</p>
      {rows.length === 0 ? <EmptyState title={t('noStaff')} /> : null}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li
            key={r.staffId}
            className="rounded-2xl border border-line/70 bg-surface/50 p-3"
            data-testid="rate-row"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">{r.name}</p>
              {r.rate ? (
                <p className="font-semibold" data-testid="rate-current">
                  {fmt(r.rate.amountAgorot)} {label('payBasis', r.rate.basis)}
                </p>
              ) : (
                <p className="text-sm text-warn-ink">{t('none')}</p>
              )}
            </div>
            <p className="text-sm text-ink-muted" data-testid="rate-month">
              {t('month', {
                lessons: r.lessons,
                hours: hoursOf(r.minutes),
                gross: fmt(r.grossAgorot),
              })}
              {r.specialRates ? ` · ${t('special', { n: r.specialRates })}` : null}
            </p>
            {r.unpriced > 0 ? (
              <p className="text-sm text-warn-ink" role="note">
                {t('unpriced', { n: r.unpriced })}
              </p>
            ) : null}
            <details open={!r.hasAnyRate} className="mt-1">
              <summary className="min-h-tap cursor-pointer py-2 text-sm text-brand-ink">
                {r.rate ? t('change') : t('set')}
              </summary>
              <ActionForm action={setBaseRateAction} testId="set-rate">
                <input type="hidden" name="staffMemberId" value={r.staffId} />
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field
                    name="amountAgorot"
                    label={t('amount')}
                    inputMode="decimal"
                    dir="ltr"
                    defaultValue={r.rate ? String(r.rate.amountAgorot / 100) : ''}
                  />
                  <SelectField
                    name="basis"
                    label={t('basis')}
                    defaultValue={r.rate?.basis === 'per_session' ? 'per_session' : 'per_hour'}
                    options={[
                      { value: 'per_hour', label: t('perHour') },
                      { value: 'per_session', label: t('perSession') },
                    ]}
                  />
                  <Field
                    name="effectiveFrom"
                    label={t('from')}
                    type="date"
                    defaultValue={r.hasAnyRate ? today : from}
                    hint={r.hasAnyRate ? undefined : t('fromHint', { date: dmy(from) })}
                  />
                </div>
                <div>
                  <SubmitButton variant="secondary">{t('save')}</SubmitButton>
                </div>
              </ActionForm>
            </details>
          </li>
        ))}
      </ul>
    </Card>
  );
}
