import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { householdMoney } from '@rswim/domain-billing';
import { buttonVariants, Card, CardTitle, EmptyState, PageHeader } from '@rswim/ui';
import { explainer, money, periodLabel } from '@/lib/billing';
import { issuedByProcessor } from '@/lib/receipt';
import { ActionForm, SubmitButton } from '@/components/form';
import { withSession } from '@/lib/db';
import { paymentsOffer } from '@/lib/payments';
import { dmy, enumLabel } from '@/lib/options';
import { myHousehold } from '../family';
import { familyPayAction } from '../pay-actions';
import { icons } from '@/components/icons';

/** The family's money: what they owe, open payment links, the standing order, entries and receipts. */
export default async function ParentPaymentsPage() {
  const t = await getTranslations('money.parent');
  const label = await enumLabel();
  const fmt = await money();
  const explain = await explainer();
  const data = await withSession(async (tx, ctx) => {
    const family = await myHousehold(tx);
    if (!family) return null;
    return { family, money: await householdMoney(tx, family.household.id), orgId: ctx.orgId };
  });
  if (!data) {
    return (
      <>
        <PageHeader icon={icons.card} title={t('title')} />
        <Card>
          <EmptyState title={t('empty')} />
        </Card>
      </>
    );
  }
  const m = data.money;
  const name = new Map(data.family.students.map((s) => [s.id, s.firstName]));
  const openLinks = m.links.filter((l) => l.status === 'open' && l.url);
  const mandate =
    m.mandates.find((x) => x.status === 'active') ?? m.mandates.find((x) => x.status === 'failing');
  // The school's own processor, when its owner connected one: pay the balance or set up a standing order here.
  const offer = await paymentsOffer(data.orgId);
  const tp = await getTranslations('payments.family');
  // A family whose old standing order at the processor charges it (or that has two, for the office to sort out) is
  // not shown a sum to pay, a pay button or a new standing order: that could charge it twice.
  const route = m.status.route;
  const held = route === 'processor' || route === 'office';
  const payMethods = held ? [] : (offer ?? []).filter((x) => x !== 'standing_order');
  const canMandate = !held && (offer ?? []).includes('standing_order');
  const owes = !held && m.balance > 0;

  return (
    <>
      <PageHeader icon={icons.card} title={t('title')} />
      <div className="flex flex-col gap-4">
        <Card
          data-testid="parent-balance"
          className={owes ? 'border-warn/50' : 'bg-water-soft border-ok/30'}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm text-ink-muted">{t('balance')}</p>
            <span
              aria-hidden
              className={`pop-in grid size-10 place-items-center rounded-2xl [&_svg]:size-5 ${owes ? 'bg-brand-50 text-brand-ink' : 'bg-ok/15 text-ok-ink'}`}
            >
              {held ? icons.repeat : owes ? icons.receipt : icons.party}
            </span>
          </div>
          {held ? (
            <p className="text-lg font-bold text-ok-ink" data-testid="parent-pays-at-processor">
              {route === 'processor' ? tp('paysAtProcessor') : tp('officeChecking')}
            </p>
          ) : (
            <p className={owes ? 'text-2xl font-bold' : 'text-2xl font-bold text-ok-ink'}>
              {m.balance > 0
                ? t('owes', { amount: fmt(m.balance) })
                : m.balance < 0
                  ? t('credit', { amount: fmt(-m.balance) })
                  : t('settled')}
            </p>
          )}
          {openLinks.map((l) => (
            <a
              key={l.id}
              href={l.url ?? '#'}
              className={`${buttonVariants({ size: 'full' })} mt-3 justify-between font-semibold`}
            >
              <span>{l.description}</span>
              <span>
                {t('pay')} {fmt(l.amountAgorot)}
              </span>
            </a>
          ))}
          {owes && payMethods.length > 0 && openLinks.length === 0 ? (
            <div className="mt-3 flex flex-col gap-2" data-testid="family-pay">
              {payMethods.map((pm) => (
                <ActionForm key={pm} action={familyPayAction}>
                  <input type="hidden" name="method" value={pm} />
                  <SubmitButton
                    variant={pm === payMethods[0] ? 'primary' : 'secondary'}
                    className="w-full"
                    data-testid={`family-pay-${pm}`}
                  >
                    {tp(`pay.${pm}`, { amount: fmt(m.balance) })}
                  </SubmitButton>
                </ActionForm>
              ))}
            </div>
          ) : null}
          <p className="mt-3 flex items-center gap-2 text-sm">
            <span
              aria-hidden
              className={`[&_svg]:size-4 ${mandate?.status === 'failing' ? 'text-danger-ink' : 'text-brand-ink'}`}
            >
              {mandate?.status === 'failing' ? icons.alert : mandate ? icons.repeat : icons.bulb}
            </span>
            {mandate
              ? mandate.status === 'failing'
                ? t('mandateFailing')
                : t('mandate', { last4: mandate.cardLast4 ?? '' })
              : t('noMandate')}
          </p>
          {canMandate ? (
            <ActionForm action={familyPayAction} className="mt-2">
              <input type="hidden" name="method" value="standing_order" />
              <input type="hidden" name="purpose" value="mandate" />
              <SubmitButton variant="secondary" className="w-full" data-testid="family-mandate">
                {mandate ? tp('replaceCard') : tp('setupMandate')}
              </SubmitButton>
              <p className="mt-1 text-xs text-ink-muted">{tp('mandateHint')}</p>
            </ActionForm>
          ) : null}
        </Card>

        <Card>
          <CardTitle icon={icons.book}>{t('history')}</CardTitle>
          {m.entries.length === 0 ? (
            <EmptyState art="/illustrations/rubber-duck.webp" title={t('empty')} />
          ) : (
            <ul className="flex flex-col text-sm">
              {m.entries.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line py-2"
                >
                  <span>
                    <span className="font-medium">{label('ledgerEntryType', e.type)}</span>{' '}
                    {[
                      e.studentId ? name.get(e.studentId) : null,
                      e.description,
                      e.period ? periodLabel(e.period) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    <span className="block text-xs text-ink-muted">
                      {dmy(e.occurredOn)}
                      {e.explanation ? ` · ${explain(e.explanation)}` : ''}
                    </span>
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold tabular-nums ${e.amountAgorot < 0 ? 'bg-ok/10 text-ok-ink' : 'bg-brand-50'}`}
                  >
                    {fmt(Math.abs(e.amountAgorot))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle icon={icons.receipt}>{t('documents')}</CardTitle>
          {m.documents.filter((d) => d.status === 'issued').length === 0 ? (
            <EmptyState title={t('empty')} />
          ) : (
            <ul className="flex flex-col text-sm">
              {m.documents
                .filter((d) => d.status === 'issued')
                .map((d) => (
                  <li
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2"
                  >
                    <span>
                      {label('fiscalDocumentKind', d.kind)} {d.number}
                      {issuedByProcessor(d) ? ` · ${issuedByProcessor(d)}` : ''}
                      {d.period ? ` · ${periodLabel(d.period)}` : ''} · {fmt(d.totalAgorot)}
                    </span>
                    <Link
                      href={`/parent/receipts/${d.id}`}
                      className={buttonVariants({ variant: 'soft', size: 'sm' })}
                      data-testid="open-receipt"
                    >
                      {t('open')}
                    </Link>
                  </li>
                ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
