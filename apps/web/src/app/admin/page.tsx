import { getTranslations } from 'next-intl/server';
import { Badge, buttonVariants, Card, CardTitle, Money, PageHeader } from '@rswim/ui';
import { agorot } from '@rswim/money';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { addDays } from '@rswim/calendar';
import { debtsDashboard } from '@rswim/domain-billing';
import { openInboxCount } from '@rswim/domain-comms';
import { leadCounts } from '@rswim/domain-crm';
import { businessForecast, isAgentOwner, listAgentActions } from '@rswim/domain-copilot';
import { upcomingLessons } from '@rswim/domain-scheduling';
import {
  homeSummary,
  listInsights,
  todayIL,
  todayLessons,
  type OwnerInsight,
} from '@rswim/domain-reports';
import { ActionButton } from '@/components/form';
import { icons } from '@/components/icons';
import { TodayLine } from '@/components/today-card';
import { getSession } from '@/lib/auth/session';
import { withSession } from '@/lib/db';
import { SupportVisitNotice } from '@/components/support-visit-notice';
import { greeting } from '@/lib/greeting';
import { money } from '@/lib/billing';
import { dmy } from '@/lib/options';
import { insightDetailLines, insightText } from '@/lib/insights';
import { dismissInsightAction, refreshInsightsAction } from './actions';
import { AgentActionList } from './brain/action-list';
import { ForecastCard } from './brain/forecast/card';

const TONE = { high: 'danger', medium: 'warn', low: 'neutral' } as const;

/**
 * Owner "Command Center" (brief §6.1), ordered by what she must do: one list of what waits for her (inbox, new leads,
 * the brain's proposals), today's lessons by the hour, the month's money as collected-of-expected, then the insights
 * feed (advisory only, nothing on it acts on its own) and the forecast. Tiles that would only show 0 are left out.
 */
export default async function CommandCenter() {
  const t = await getTranslations('admin.home');
  const ti = await getTranslations('insights');
  const tb = await getTranslations('agent');
  const [inbox, insights, home, waiting, leads, ahead, lessons, debts, uncovered] =
    await withSession(async (tx) => {
      const today = await todayIL(tx);
      return [
        await openInboxCount(tx),
        await listInsights(tx),
        await homeSummary(tx, today),
        // The brain's proposals (owner only: other roles get none through RLS).
        await listAgentActions(tx, { statuses: ['proposed'], limit: 5 }),
        await leadCounts(tx),
        // Looking ahead (brain stage 7): the owner's alone, like the brain's memory it reads.
        (await isAgentOwner(tx)) ? await businessForecast(tx, today) : null,
        await todayLessons(tx, today),
        // Who owes, so the row can say how much and lead straight to the WhatsApp links (UX review 2026-12-18).
        await debtsDashboard(tx),
        // This week's lessons with no lead instructor and no open search for one yet.
        (await upcomingLessons(tx, { from: today, to: addDays(today, 6) })).filter(
          (l) => !l.leadStaffId && !l.openRequest,
        ),
      ] as const;
    });
  const text = await insightText();
  const lines = await insightDetailLines();
  const growth = home.seats - home.seatsBefore;
  const hello = await greeting((await getSession())?.displayName);
  const expected = home.expectedAgorot;
  const collected = home.money.collectedAgorot;
  const share = expected > 0 ? Math.min(100, Math.round((collected / expected) * 100)) : 0;
  const fmt = await money();
  const soonest = uncovered[0];
  // Each row says what waits and carries the one action that handles it (UX review 2026-12-18): the owner acts from
  // her home instead of hunting for the screen. Ordered by what costs most to leave: money, people waiting, cover.
  const rows = [
    debts.rows.length > 0 && {
      key: 'debts',
      href: '/admin/money',
      icon: icons.money,
      title: t('rowDebts', { n: debts.rows.length, sum: fmt(debts.totals.balance) }),
      n: debts.rows.length,
      label: t('tileDebts', { n: debts.rows.length }),
      hint: fmt(debts.totals.balance),
      act: t('actCollect'),
      urgent: true,
    },
    inbox > 0 && {
      key: 'inbox',
      href: '/admin/messages',
      icon: icons.chat,
      title: t('rowInbox', { n: inbox }),
      n: inbox,
      label: t('tileInbox', { n: inbox }),
      hint: t('rowInboxHint'),
      act: t('actReply'),
      urgent: true,
    },
    soonest !== undefined && {
      key: 'gaps',
      href: '/admin/staff/substitutes',
      icon: icons.user,
      title: t('rowGaps', { n: uncovered.length }),
      n: uncovered.length,
      label: t('tileGaps', { n: uncovered.length }),
      hint: t('rowGapsHint', {
        when: `${dmy(soonest.date)} ${soonest.starts} · ${soonest.groupName}`,
      }),
      act: t('actCover'),
      urgent: false,
    },
    leads.waiting > 0 && {
      key: 'leads',
      href: '/admin/leads',
      icon: icons.userPlus,
      title: t('rowLeads', { n: leads.waiting }),
      n: leads.waiting,
      label: t('tileLeads', { n: leads.waiting }),
      hint: t('rowLeadsHint'),
      act: t('actLeads'),
      urgent: false,
    },
    waiting.length > 0 && {
      key: 'brain',
      href: '#home-brain-waiting',
      icon: icons.bot,
      title: t('rowBrain', { n: waiting.length }),
      n: waiting.length,
      label: t('tileBrain', { n: waiting.length }),
      hint: t('rowBrainHint'),
      act: t('actApprove'),
      urgent: false,
    },
  ].filter((r) => r !== false);

  return (
    <>
      <PageHeader title={t('title')} subtitle={<TodayLine />} />
      <SupportVisitNotice />
      <div className="grid gap-4 md:grid-cols-2" data-testid="home-grid">
        {/* "Deep water" hero (Pit 2026-12-25): one headline with how many things wait, then a glowing tile per kind,
            each with its number, what it is and the one action that handles it. */}
        <section className="md:col-span-2" data-testid="home-waiting">
          <p className="text-ink-muted">{hello}</p>
          <h2 className="mt-1 text-3xl leading-tight font-extrabold tracking-tight md:text-4xl">
            {rows.length === 0 ? (
              t('waitingAll')
            ) : (
              <>
                {t('waitingLead')}{' '}
                <span className="text-brand-ink">
                  {t('waitingCount', { n: rows.reduce((sum, r) => sum + r.n, 0) })}
                </span>{' '}
                {t('waitingTail')}
              </>
            )}
          </h2>
          {rows.length === 0 ? (
            <div className="mt-3 flex items-center gap-4" data-testid="home-all-clear">
              {/* Generated illustration (kie, 2026-11-30): water-themed, so it suits any school's brand hue. */}
              <img
                src="/illustrations/swim-kid.webp"
                alt=""
                width={148}
                height={106}
                className="bob shrink-0"
              />
              <p className="text-ink-muted">{t('waitingAllHint')}</p>
            </div>
          ) : (
            <ul className="stagger mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {rows.map((r) => (
                <li key={r.key}>
                  <Link
                    href={r.href}
                    data-testid={`home-${r.key}`}
                    aria-label={`${r.title}: ${r.act}`}
                    data-urgent={r.urgent ? '' : undefined}
                    className="glow-tile lift flex h-full min-h-32 flex-col gap-1 rounded-2xl p-3"
                  >
                    <span className="flex items-center justify-between">
                      <span className="text-brand-ink [&_svg]:size-6" aria-hidden>
                        {r.icon}
                      </span>
                      {r.urgent ? (
                        <span
                          className="size-2.5 rounded-full bg-warn shadow-[0_0_10px_var(--color-warn)]"
                          aria-hidden
                        />
                      ) : null}
                    </span>
                    <span className="text-3xl font-extrabold tabular-nums" aria-hidden>
                      {r.n}
                    </span>
                    <span className="font-semibold leading-snug" aria-hidden>
                      {r.label}
                    </span>
                    <span className="line-clamp-2 text-xs text-ink-muted" aria-hidden>
                      {r.hint}
                    </span>
                    <span className="mt-auto pt-1 text-sm font-bold text-brand-ink" aria-hidden>
                      {r.act}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Card data-testid="home-today">
          <CardTitle
            aside={
              <Link href="/admin/attendance" className="text-sm text-brand-ink underline">
                {t('openAttendance')}
              </Link>
            }
          >
            {t('todayTitle')}
          </CardTitle>
          {lessons.length === 0 ? (
            <p className="py-2 text-ink-muted">{t('todayNone')}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {lessons.map((l) => (
                <li key={l.id}>
                  {/* One tap from the home to the lesson: who is expected and the notices (UX review 2026-12-18). */}
                  <Link
                    href={`/admin/attendance/${l.id}`}
                    className="flex min-h-tap items-center gap-3"
                    data-testid="home-lesson"
                  >
                    <time className="w-12 shrink-0 font-extrabold text-brand-ink tabular-nums">
                      {l.time}
                    </time>
                    <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2 rounded-xl bg-brand-50/60 px-3 py-2.5 hover:bg-brand-100">
                      <span className="truncate">{l.group}</span>
                      <span className="shrink-0 text-sm text-ink-muted">
                        {t('lessonChildren', { n: l.children })}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <div className="grid gap-4">
          <Card data-testid="home-money">
            <CardTitle>{t('moneyTitle')}</CardTitle>
            {expected > 0 || collected > 0 ? (
              <>
                <p className="text-3xl font-bold tracking-tight">
                  <Money agorot={agorot(collected)} />
                </p>
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-line"
                  role="progressbar"
                  aria-valuenow={share}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="glow-bar h-full rounded-full" style={{ width: `${share}%` }} />
                </div>
                <p className="mt-1 text-sm text-ink-muted">
                  {t('moneyOf')} <Money agorot={agorot(expected)} /> {t('moneyExpected')}
                </p>
              </>
            ) : (
              <>
                <p className="py-1 text-ink-muted">{t('moneyNone')}</p>
                <Link href="/admin/prices" className="text-sm text-brand-ink underline">
                  {t('moneyNext')}
                </Link>
              </>
            )}
          </Card>
          <Card data-testid="home-growth">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-semibold">{t('seats')}</span>
              <span className="text-3xl font-bold tracking-tight tabular-nums">{home.seats}</span>
            </div>
            <p className={`text-sm ${growth < 0 ? 'text-danger-ink' : 'text-ink-muted'}`}>
              {t('seatsChange', { n: growth, s: growth > 0 ? `+${growth}` : String(growth) })}
              {home.trials > 0 ? ` · ${t('trialsLine', { n: home.trials })}` : null}
            </p>
          </Card>
        </div>

        {waiting.length ? (
          <Card
            className="md:col-span-2 scroll-mt-4"
            data-testid="home-brain-waiting"
            id="home-brain-waiting"
          >
            <CardTitle
              aside={
                <Link href="/admin/brain" className="text-sm text-brand-ink underline">
                  {tb('waiting.all')}
                </Link>
              }
            >
              <TitleIcon icon={icons.bot}>{tb('waiting.homeTitle')}</TitleIcon>
            </CardTitle>
            <AgentActionList actions={waiting} />
          </Card>
        ) : null}
        <Card className="md:col-span-2" data-testid="insights">
          <CardTitle
            aside={
              <ActionButton
                action={refreshInsightsAction}
                variant="secondary"
                data-testid="insights-refresh"
              >
                {ti('refresh')}
              </ActionButton>
            }
          >
            <TitleIcon icon={icons.bulb}>{ti('title')}</TitleIcon>
          </CardTitle>
          {insights.length === 0 ? (
            // Nothing to say yet: one quiet line, not a big empty card on the owner's first screen (item 35).
            <p className="py-1 text-sm text-ink-muted" data-testid="insights-empty">
              <span className="font-medium text-ink">{ti('empty')}</span> {ti('emptyHint')}
            </p>
          ) : (
            <ul className="stagger flex flex-col">
              {insights.map((i) => (
                <InsightRow
                  key={i.id}
                  insight={i}
                  title={text(`insights.kinds.${i.kind}.title`, i.params)}
                  action={text(`insights.kinds.${i.kind}.action`, i.params)}
                  lines={lines(i.kind, i.detail)}
                  labels={{
                    severity: ti(`severity.${i.severity}`),
                    open: ti('open'),
                    dismiss: ti('dismiss'),
                    why: ti('why.title'),
                    next: ti('next'),
                    ai: ti('ai'),
                  }}
                />
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-ink-muted">{ti('advisory')}</p>
        </Card>
        {ahead ? <ForecastCard forecast={ahead} /> : null}
      </div>
    </>
  );
}

function TitleIcon({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className="text-brand-ink" aria-hidden>
        {icon}
      </span>
      {children}
    </span>
  );
}

function InsightRow({
  insight: i,
  title,
  action,
  lines,
  labels,
}: {
  insight: OwnerInsight;
  title: string;
  action: string;
  lines: string[];
  labels: Record<'severity' | 'open' | 'dismiss' | 'why' | 'next' | 'ai', string>;
}) {
  return (
    <li
      className={`my-1.5 flex flex-col gap-1.5 rounded-2xl border-s-4 bg-surface/60 p-3 ${i.severity === 'high' ? 'border-danger' : i.severity === 'medium' ? 'border-warn' : 'border-brand-500'}`}
      data-testid="insight"
      data-kind={i.kind}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={TONE[i.severity]}>{labels.severity}</Badge>
        <span className="font-medium">{title}</span>
      </div>
      {i.note ? (
        <p className="text-sm" data-testid="insight-note">
          {i.note.explanation} <span className="text-xs text-ink-muted">({labels.ai})</span>
        </p>
      ) : null}
      <p className="text-sm">
        <span className="font-medium">{labels.next}: </span>
        {i.note?.recommendation ?? action}
      </p>
      {lines.length ? (
        <details className="text-sm text-ink-muted">
          <summary className="cursor-pointer">{labels.why}</summary>
          <ul className="ms-4 mt-1 list-disc">
            {lines.map((l, n) => (
              <li key={n}>{l}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {i.href ? (
          <Link href={i.href} className={buttonVariants({ variant: 'soft', size: 'sm' })}>
            {labels.open}
          </Link>
        ) : null}
        <ActionButton
          action={dismissInsightAction}
          fields={{ id: i.id }}
          variant="ghost"
          data-testid="insight-dismiss"
        >
          {labels.dismiss}
        </ActionButton>
      </div>
    </li>
  );
}
