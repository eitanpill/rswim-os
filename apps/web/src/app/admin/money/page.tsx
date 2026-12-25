import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { debtsDashboard, familiesToCheck, familiesWithTwoMandates } from '@rswim/domain-billing';
import { Avatar, Badge, Card, cn, EmptyState, PageHeader } from '@rswim/ui';
import { ActionButton, ActionForm, Field, SubmitButton } from '@/components/form';
import { money } from '@/lib/billing';
import { withSession } from '@/lib/db';
import { dmy, enumLabel } from '@/lib/options';
import {
  processorCheckedAllAction,
  sendAllDebtLinksAction,
  sendDebtLinkAction,
  writeOffAction,
} from './actions';
import { MoneyTabs } from './tabs';
import { icons } from '@/components/icons';

const BUCKETS = ['current', 'days31to60', 'days61to90', 'over90'] as const;
/** How old a debt is, from fresh (brand) to worrying (red). */
const BUCKET_COLOR: Record<(typeof BUCKETS)[number], string> = {
  current: 'bg-brand-500',
  days31to60: 'bg-warn',
  days61to90: 'bg-danger/60',
  over90: 'bg-danger',
};

/** The debts dashboard (brief §6.7): who owes, how old the debt is, the mandate and the collection case. */
export default async function MoneyPage() {
  const t = await getTranslations('money.overview');
  const label = await enumLabel();
  const fmt = await money();
  const [{ rows, totals, atProcessor }, twoMandates, toCheck] = await withSession((tx) =>
    Promise.all([debtsDashboard(tx), familiesWithTwoMandates(tx), familiesToCheck(tx)]),
  );
  const unpaid = rows.filter((r) => r.mandate !== 'active').length;

  return (
    <>
      <PageHeader icon={icons.money} title={t('title')} subtitle={t('subtitle')} />
      <MoneyTabs active="overview" />
      <div className="flex flex-col gap-4">
        <Card data-testid="debt-totals">
          <p className="text-sm text-ink-muted">{t('total')}</p>
          <p className="text-4xl font-extrabold tracking-tight tabular-nums">
            {fmt(totals.balance)}
          </p>
          {Number(totals.balance) > 0 ? (
            <div aria-hidden className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-line/60">
              {BUCKETS.map((b) =>
                Number(totals[b]) > 0 ? (
                  <span
                    key={b}
                    className={BUCKET_COLOR[b]}
                    style={{ width: `${(Number(totals[b]) / Number(totals.balance)) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
          ) : null}
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            {BUCKETS.map((b) => (
              <div
                key={b}
                className={cn('flex items-start gap-2', Number(totals[b]) === 0 && 'opacity-60')}
              >
                <span
                  aria-hidden
                  className={cn(
                    'mt-1.5 size-2.5 shrink-0 rounded-full shadow-[0_0_8px_currentColor]',
                    BUCKET_COLOR[b],
                  )}
                />
                <div>
                  <dt className="text-xs text-ink-muted">{t(b)}</dt>
                  <dd className="font-semibold tabular-nums">{fmt(totals[b])}</dd>
                </div>
              </div>
            ))}
          </dl>
        </Card>
        {toCheck.length > 0 ? (
          <Card data-testid="processor-check" className="flex flex-col gap-2 border-warn/50">
            <p className="font-semibold text-warn-ink">{t('toCheck', { n: toCheck.length })}</p>
            <p className="text-sm text-ink-muted">{t('toCheckHint')}</p>
            <ul className="flex flex-wrap gap-2 text-sm">
              {toCheck.map((f) => (
                <li key={f.id}>
                  <Link href={`/admin/families/${f.id}`} className="text-brand-ink underline">
                    {f.name}
                  </Link>
                </li>
              ))}
            </ul>
            <ActionButton
              action={processorCheckedAllAction}
              fields={{ ids: toCheck.map((f) => f.id).join(',') }}
              confirm={t('checkedAllConfirm', { n: toCheck.length })}
              showSuccess
              variant="secondary"
            >
              {t('checkedAll')}
            </ActionButton>
          </Card>
        ) : null}
        {twoMandates.length > 0 ? (
          <Card data-testid="two-mandates" className="flex flex-col gap-2 border-warn/50">
            <p className="font-semibold text-warn-ink">
              {t('twoMandates', { n: twoMandates.length })}
            </p>
            <p className="text-sm text-ink-muted">{t('twoMandatesHint')}</p>
            <ul className="flex flex-wrap gap-2 text-sm">
              {twoMandates.map((f) => (
                <li key={f.id}>
                  <Link href={`/admin/families/${f.id}`} className="text-brand-ink underline">
                    {f.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        {atProcessor > 0 ? (
          <p className="text-sm text-ink-muted" data-testid="at-processor">
            {t('atProcessor', { n: atProcessor })}
          </p>
        ) : null}
        {unpaid > 0 ? (
          <Card data-testid="send-all-links" className="glow-tile flex flex-col gap-2">
            <ActionButton
              action={sendAllDebtLinksAction}
              confirm={t('sendAllConfirm', { n: unpaid })}
              showSuccess
            >
              {t('sendAll', { n: unpaid })}
            </ActionButton>
            <p className="text-sm text-ink-muted">{t('sendAllHint')}</p>
          </Card>
        ) : null}
        <Card data-testid="debts">
          {rows.length === 0 ? (
            <EmptyState art="/illustrations/rubber-duck.webp" title={t('empty')} />
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((r) => (
                <li
                  key={r.householdId}
                  className="lift rounded-2xl border border-line/70 bg-surface/50 p-3"
                  data-testid="debt-row"
                >
                  <div className="flex items-center gap-3">
                    <Avatar
                      name={
                        r.name
                          .replace(/\(.*?\)/g, '')
                          .trim()
                          .split(' ')
                          .at(-1) ?? r.name
                      }
                    />
                    <Link
                      href={`/admin/families/${r.householdId}`}
                      className="min-w-0 flex-1 truncate font-semibold hover:underline"
                    >
                      {r.name}
                    </Link>
                    <span className="text-xl font-extrabold text-warn-ink tabular-nums">
                      {fmt(r.balance)}
                    </span>
                  </div>
                  {r.mandate !== 'active' ? (
                    <div className="mt-2">
                      <ActionButton
                        action={sendDebtLinkAction}
                        fields={{ householdId: r.householdId }}
                        showSuccess
                        size="sm"
                        data-testid="debt-send-link"
                      >
                        {t('sendLink')}
                      </ActionButton>
                    </div>
                  ) : null}
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                    {r.oldest ? <span>{t('since', { date: dmy(r.oldest) })}</span> : null}
                    <Badge
                      tone={
                        r.mandate === 'active' ? 'ok' : r.mandate === 'failing' ? 'danger' : 'warn'
                      }
                    >
                      {t(`mandate.${r.mandate}`)}
                    </Badge>
                    {r.dunning ? (
                      <Badge tone={r.dunning.status === 'escalated' ? 'danger' : 'warn'}>
                        {t('case', {
                          status: label('dunningStatus', r.dunning.status),
                          retries: r.dunning.retriesDone,
                        })}
                      </Badge>
                    ) : null}
                  </div>
                  {r.dunning ? (
                    <details className="mt-2">
                      <summary className="min-h-tap cursor-pointer py-3 text-sm text-ink-muted">
                        {t('writeOff')}
                      </summary>
                      <ActionForm action={writeOffAction} className="mt-2">
                        <input type="hidden" name="id" value={r.dunning.caseId} />
                        <Field name="note" label={t('writeOffNote')} />
                        <div>
                          <SubmitButton variant="secondary">{t('writeOffSubmit')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
