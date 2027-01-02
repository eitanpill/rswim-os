import { getLocale, getTranslations } from 'next-intl/server';
import { OFFERED_EXTRAS } from '@rswim/contracts';
import { agorot, formatILS } from '@rswim/money';
import {
  listPlans,
  listSchools,
  listSchoolOwners,
  listSchoolSetups,
  standingOrderState,
} from '@rswim/domain-platform';
import { recentSupportVisits } from '@rswim/domain-platform/support';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardTitle,
  EmptyState,
  Money,
  PageHeader,
  StatTile,
} from '@rswim/ui';
import { ActionButton, ActionForm, Field, SelectField, SubmitButton } from '@/components/form';
import { db, withSignedIn } from '@/lib/db';
import { dmy, todayIL } from '@/lib/options';
import { requestBillingAction, setStandingOrderLinkAction, updateSchoolAction } from './actions';
import { SchoolDatabases } from './databases';
import { enterSchoolAction } from './support-actions';
import { NetworkOverview } from './network';
import { SalesCalls } from './sales-calls';
import { icons } from '@/components/icons';

const STATUS_TONE = {
  trialing: 'neutral',
  active: 'ok',
  past_due: 'danger',
  suspended: 'danger',
  cancelled: 'warn',
} as const;

const SETUP_TONE = { done: 'ok', partial: 'warn', todo: 'neutral' } as const;

/** What a new school's owner is asked to send us (the same list as her onboarding page). */
const SETUP_REQUEST_ITEMS = ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8'] as const;

/** The platform console: every school, its plan, usage and billing, and the monthly billing run. */
export default async function PlatformHome({
  searchParams,
}: {
  searchParams: Promise<{ support?: string }>;
}) {
  const t = await getTranslations('platform.console');
  const tSupport = await getTranslations('platform.support');
  const { support } = await searchParams;
  const tEnum = await getTranslations('enums');
  const locale = (await getLocale()) === 'en' ? 'en' : 'he';
  const { schools, plans, setups, owners } = await withSignedIn(
    async (tx) => ({
      schools: await listSchools(tx),
      plans: await listPlans(tx),
      setups: await listSchoolSetups(tx),
      owners: await listSchoolOwners(tx),
    }),
    { platform: true },
  );
  const requestItems = SETUP_REQUEST_ITEMS.map((i) => `• ${t(`setup.items.${i}`)}`).join('\n');
  const visits = await recentSupportVisits(db());
  const planOptions = plans.map((p) => ({
    value: p.code,
    label: locale === 'en' ? p.nameEn : p.nameHe,
  }));
  const planName = (code: string | null) => planOptions.find((p) => p.value === code)?.label ?? '—';
  const linkOf = new Map(plans.map((p) => [p.code, p.standingOrderUrl]));
  const count = (st: string) => schools.filter((s) => s.status === st).length;
  const trouble = count('past_due') + count('suspended');
  return (
    <>
      <PageHeader
        icon={icons.globe}
        title={t('title')}
        subtitle={t('subtitle', { count: schools.length })}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="platform-stats">
        <StatTile icon={icons.school} label={t('stats.schools')} value={schools.length} />
        <StatTile icon={icons.check} tone="ok" label={t('stats.active')} value={count('active')} />
        <StatTile icon={icons.star} label={t('stats.trialing')} value={count('trialing')} />
        <StatTile
          icon={icons.alert}
          tone={trouble > 0 ? 'danger' : 'brand'}
          label={t('stats.trouble')}
          value={trouble}
        />
      </div>
      {support === 'notReady' ? (
        <p className="mb-4 rounded-xl bg-warn/15 px-4 py-2 text-sm text-warn-ink" role="alert">
          {tSupport('notReady')}
        </p>
      ) : null}
      <SalesCalls />
      <NetworkOverview />
      <SchoolDatabases />
      <Card className="mb-4">
        <CardTitle icon={icons.card}>{t('billing')}</CardTitle>
        <ActionForm
          action={requestBillingAction}
          className="md:flex-row md:items-end"
          testId="billing-run"
        >
          <Field
            name="month"
            type="month"
            label={t('month')}
            defaultValue={todayIL().slice(0, 7)}
            dir="ltr"
          />
          <div>
            <SubmitButton>{t('runBilling')}</SubmitButton>
          </div>
        </ActionForm>
      </Card>
      <Card className="mb-4" data-testid="standing-order-links">
        <CardTitle icon={icons.card}>{t('standingOrders.title')}</CardTitle>
        <p className="mb-3 text-sm text-ink-muted">{t('standingOrders.hint')}</p>
        <div className="flex flex-col gap-3">
          {plans.map((p) => (
            <ActionForm
              key={p.code}
              action={setStandingOrderLinkAction}
              className="md:flex-row md:items-end"
              testId={`standing-order-link-${p.code}`}
            >
              <input type="hidden" name="planCode" value={p.code} />
              <Field
                name="url"
                type="url"
                label={`${locale === 'en' ? p.nameEn : p.nameHe} · ${formatILS(agorot(p.priceAgorot), locale)}`}
                defaultValue={p.standingOrderUrl ?? ''}
                placeholder="https://"
                dir="ltr"
              />
              <div>
                <SubmitButton variant="secondary">{t('standingOrders.save')}</SubmitButton>
              </div>
            </ActionForm>
          ))}
        </div>
      </Card>
      {schools.length === 0 ? (
        <Card>
          <EmptyState icon={icons.school} title={t('empty')} />
        </Card>
      ) : (
        <ul className="stagger flex flex-col gap-3">
          {schools.map((s) => (
            <li key={s.organizationId}>
              <Card data-testid={`school-${s.slug}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={s.name} />
                    <div className="min-w-0">
                      <h2 className="truncate text-lg font-semibold">{s.name}</h2>
                      <p className="text-sm text-ink-muted" dir="ltr">
                        {s.slug}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <form action={enterSchoolAction}>
                      <input type="hidden" name="organizationId" value={s.organizationId} />
                      <Button
                        type="submit"
                        size="sm"
                        title={tSupport('enterHint')}
                        data-testid="enter-school"
                      >
                        {tSupport('enter')}
                      </Button>
                    </form>
                    <Badge>{planName(s.planCode)}</Badge>
                    {s.status ? (
                      <Badge tone={STATUS_TONE[s.status]} data-testid="school-status">
                        {tEnum(`subscriptionStatus.${s.status}`)}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                {(() => {
                  const owner = owners.get(s.organizationId);
                  if (!owner) {
                    return (
                      <p className="mt-2 text-sm text-ink-muted" data-testid="school-owner">
                        {t('owner.none')}
                      </p>
                    );
                  }
                  return (
                    <div
                      className="mt-2 rounded-xl bg-brand-50 px-3 py-2 text-sm"
                      data-testid="school-owner"
                    >
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-ink-muted">{t('owner.title')}</span>
                        <span className="font-semibold" data-testid="owner-name">
                          {owner.name ?? t('owner.noName')}
                        </span>
                        {owner.owners > 1 ? (
                          <span className="text-ink-muted">
                            {t('owner.more', { count: owner.owners - 1 })}
                          </span>
                        ) : null}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {owner.email ? (
                          <a
                            href={`mailto:${owner.email}`}
                            className="font-medium text-brand-ink underline"
                            dir="ltr"
                            data-testid="owner-email"
                          >
                            {owner.email}
                          </a>
                        ) : null}
                        {owner.phone ? (
                          <a
                            href={`tel:${owner.phone}`}
                            className="font-medium text-brand-ink underline"
                            dir="ltr"
                            data-testid="owner-phone"
                          >
                            {owner.phone}
                          </a>
                        ) : (
                          <span className="text-ink-muted">{t('owner.noPhone')}</span>
                        )}
                      </p>
                      <p className="mt-1 text-ink-muted" data-testid="owner-dates">
                        {t('owner.signedUp', { date: fullStamp(owner.signedUpAt) })}
                        {' · '}
                        {owner.emailConfirmedAt ? t('owner.confirmed') : t('owner.notConfirmed')}
                        {' · '}
                        {owner.lastSignInAt
                          ? t('owner.lastSeen', { date: fullStamp(owner.lastSignInAt) })
                          : t('owner.neverSeen')}
                      </p>
                    </div>
                  );
                })()}
                <p className="mt-2 text-sm" data-testid="school-usage">
                  {t('usage', { students: s.students, staff: s.staff, venues: s.venues })}
                </p>
                {(() => {
                  const setup = setups.get(s.organizationId);
                  if (!setup) return null;
                  const mail = setup.ownerEmail
                    ? `mailto:${setup.ownerEmail}?subject=${encodeURIComponent(
                        t('setup.subject', { school: s.name }),
                      )}&body=${encodeURIComponent(`${t('setup.body')}${requestItems}`)}`
                    : null;
                  return (
                    <details
                      className="mt-2 rounded-xl border border-line/70 px-3 py-2"
                      data-testid="school-setup"
                      data-done={setup.done}
                    >
                      <summary className="cursor-pointer text-sm font-medium">
                        {t('setup.title', { done: setup.done, total: setup.total })}
                        {' · '}
                        <span className="text-ink-muted">
                          {setup.next
                            ? t('setup.next', { step: t(`setup.steps.${setup.next}`) })
                            : t('setup.complete')}
                        </span>
                      </summary>
                      <ol className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                        {setup.steps.map((x) => (
                          <li
                            key={x.step}
                            className="flex items-center gap-2"
                            data-testid={`setup-${x.step}`}
                            data-state={x.state}
                          >
                            <Badge tone={SETUP_TONE[x.state]}>{t(`setup.state.${x.state}`)}</Badge>
                            {t(`setup.steps.${x.step}`)}
                          </li>
                        ))}
                      </ol>
                      {mail && setup.next ? (
                        <a
                          href={mail}
                          className="mt-2 inline-block text-sm font-medium text-brand-ink underline"
                          data-testid="setup-send-list"
                        >
                          {t('setup.sendList')}
                        </a>
                      ) : null}
                    </details>
                  );
                })()}
                <p className="text-sm text-ink-muted">
                  {s.status === 'trialing' && s.trialEndsOn
                    ? `${t('trialEnds', { date: dmy(s.trialEndsOn) })} · `
                    : ''}
                  {s.lastPeriod ? (
                    <span data-testid="school-last-invoice">
                      {t('lastInvoice', {
                        month: dmy(s.lastPeriod).replace(/^1\./, ''),
                        status: tEnum(`platformInvoiceStatus.${s.lastStatus ?? 'open'}`),
                      })}{' '}
                      {s.lastAmount !== null ? (
                        <Money agorot={agorot(s.lastAmount)} locale={locale} />
                      ) : null}
                    </span>
                  ) : (
                    t('noInvoice')
                  )}
                </p>
                {s.extras.includes('manual_billing') &&
                s.lastPeriod &&
                (s.lastStatus === 'open' || s.lastStatus === 'failed') ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="manual-pay">
                    <Badge tone="warn">{t('manualDue')}</Badge>
                    <ActionButton
                      action={updateSchoolAction}
                      fields={{
                        organizationId: s.organizationId,
                        action: 'markPaid',
                        period: s.lastPeriod,
                      }}
                      variant="secondary"
                      confirm={t('markPaidConfirm')}
                    >
                      {t('markPaid')}
                    </ActionButton>
                  </div>
                ) : null}
                {(() => {
                  if (!s.planCode) return null;
                  const order = standingOrderState({
                    planCode: s.planCode,
                    url: linkOf.get(s.planCode) ?? null,
                    activePlan: s.standingOrderPlan,
                    reportedPlan: s.standingOrderReportedPlan,
                  });
                  if (order.kind === 'off' && !s.standingOrderPlan) return null;
                  return (
                    <div
                      className="mt-2 flex flex-col gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm"
                      data-testid="school-standing-order"
                      data-state={order.kind}
                    >
                      <p className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            order.kind === 'active'
                              ? 'ok'
                              : order.kind === 'reported'
                                ? 'warn'
                                : 'neutral'
                          }
                        >
                          {t(`standingOrders.state.${order.kind}`)}
                        </Badge>
                        {order.kind === 'active' && s.standingOrderSince
                          ? t('standingOrders.activeSince', {
                              plan: planName(s.standingOrderPlan),
                              date: dmy(s.standingOrderSince),
                            })
                          : null}
                        {order.kind === 'reported' && s.standingOrderReportedOn
                          ? t('standingOrders.reportedOn', {
                              plan: planName(s.planCode),
                              date: dmy(s.standingOrderReportedOn),
                            })
                          : null}
                        {order.kind === 'needed'
                          ? t('standingOrders.neededFor', { plan: planName(s.planCode) })
                          : null}
                      </p>
                      {order.kind !== 'off' && order.kind !== 'active' && order.previousPlan ? (
                        <p
                          className="font-medium text-warn-ink"
                          data-testid="standing-order-cancel-old"
                        >
                          {t('standingOrders.cancelOld', { plan: planName(order.previousPlan) })}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        {order.kind === 'reported' || order.kind === 'needed' ? (
                          <ActionButton
                            action={updateSchoolAction}
                            fields={{ organizationId: s.organizationId, action: 'standingOrder' }}
                            variant={order.kind === 'reported' ? 'primary' : 'secondary'}
                            confirm={
                              order.previousPlan
                                ? t('standingOrders.confirmWithOld', {
                                    plan: planName(s.planCode),
                                    old: planName(order.previousPlan),
                                  })
                                : t('standingOrders.confirm', { plan: planName(s.planCode) })
                            }
                            data-testid="standing-order-confirm"
                          >
                            {t('standingOrders.markActive')}
                          </ActionButton>
                        ) : null}
                        {s.standingOrderPlan ? (
                          <ActionButton
                            action={updateSchoolAction}
                            fields={{
                              organizationId: s.organizationId,
                              action: 'standingOrderClear',
                            }}
                            variant="ghost"
                            confirm={t('standingOrders.clearConfirm')}
                          >
                            {t('standingOrders.clear')}
                          </ActionButton>
                        ) : null}
                      </div>
                    </div>
                  );
                })()}
                {s.status ? (
                  <details className="mt-3">
                    <summary className="cursor-pointer font-medium text-brand-ink">
                      {t('manage')}
                    </summary>
                    <div className="mt-3 flex flex-col gap-3">
                      <div className="flex flex-wrap gap-2">
                        {s.status === 'trialing' ? (
                          <ActionButton
                            action={updateSchoolAction}
                            fields={{ organizationId: s.organizationId, action: 'endTrial' }}
                            variant="secondary"
                          >
                            {t('endTrial')}
                          </ActionButton>
                        ) : null}
                        {s.status === 'suspended' ? (
                          <ActionButton
                            action={updateSchoolAction}
                            fields={{ organizationId: s.organizationId, action: 'reactivate' }}
                            variant="secondary"
                          >
                            {t('reactivate')}
                          </ActionButton>
                        ) : (
                          <ActionButton
                            action={updateSchoolAction}
                            fields={{ organizationId: s.organizationId, action: 'suspend' }}
                            variant="ghost"
                            confirm={t('suspendConfirm')}
                          >
                            {t('suspend')}
                          </ActionButton>
                        )}
                      </div>
                      <ActionForm action={updateSchoolAction} className="md:flex-row md:items-end">
                        <input type="hidden" name="organizationId" value={s.organizationId} />
                        <input type="hidden" name="action" value="plan" />
                        <SelectField
                          name="planCode"
                          label={t('plan')}
                          options={planOptions}
                          defaultValue={s.planCode ?? undefined}
                        />
                        <div>
                          <SubmitButton variant="secondary">{t('changePlan')}</SubmitButton>
                        </div>
                      </ActionForm>
                      <ActionForm
                        action={updateSchoolAction}
                        className="md:flex-row md:items-end"
                        testId="mandate-form"
                      >
                        <input type="hidden" name="organizationId" value={s.organizationId} />
                        <input type="hidden" name="action" value="mandate" />
                        <Field
                          name="mandateId"
                          label={t('mandate')}
                          hint={t('mandateHint')}
                          defaultValue={s.mandateId ?? ''}
                          dir="ltr"
                        />
                        <div>
                          <SubmitButton variant="secondary">{t('saveMandate')}</SubmitButton>
                        </div>
                      </ActionForm>
                      {OFFERED_EXTRAS.length > 0 ? (
                        <div className="flex flex-col gap-2" data-testid="school-extras">
                          <p className="text-sm font-medium">{t('extras')}</p>
                          <p className="text-xs text-ink-muted">{t('extrasHint')}</p>
                          {OFFERED_EXTRAS.map((x) => {
                            const on = s.extras.includes(x);
                            return (
                              <div
                                key={x}
                                className="flex flex-wrap items-center gap-2"
                                data-testid={`extra-${x}`}
                                data-on={on}
                              >
                                <span className="text-sm">{t(`extra.${x}`)}</span>
                                <Badge tone={on ? 'ok' : 'neutral'}>
                                  {on ? t('extraOn') : t('extraOff')}
                                </Badge>
                                <ActionButton
                                  action={updateSchoolAction}
                                  fields={{
                                    organizationId: s.organizationId,
                                    action: 'extra',
                                    extra: x,
                                    on: on ? '0' : '1',
                                  }}
                                  variant={on ? 'ghost' : 'secondary'}
                                  confirm={on ? t('turnOffConfirm') : undefined}
                                >
                                  {on ? t('turnOff') : t('turnOn')}
                                </ActionButton>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  </details>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Card className="mt-4" data-testid="support-visits">
        <CardTitle icon={icons.key}>{tSupport('visits')}</CardTitle>
        {visits.length === 0 ? (
          <p className="text-sm text-ink-muted">{tSupport('noVisits')}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {visits.map((v) => (
              <li key={v.id} className="flex flex-wrap gap-x-2">
                <span className="font-medium">{v.school}</span>
                <span className="text-ink-muted" dir="ltr">
                  {v.email ?? ''}
                </span>
                <span className="text-ink-muted">
                  {stamp(v.startedAt)} → {v.endedAt ? stamp(v.endedAt) : tSupport('visitOpen')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

const stamp = (d: Date) =>
  new Date(d).toLocaleString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const fullStamp = (d: Date) =>
  new Date(d).toLocaleString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
