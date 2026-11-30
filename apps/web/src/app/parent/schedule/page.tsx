import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { portalOpenSlots } from '@rswim/domain-scheduling';
import { Avatar, Badge, Card, CardTitle, EmptyState, PageHeader } from '@rswim/ui';
import { DateChip } from '@/components/date-chip';
import { ActionButton } from '@/components/form';
import { sessionWhen } from '@/lib/attendance';
import { withSession } from '@/lib/db';
import { friendlyWhen } from '@/lib/greeting';
import { parentAbsenceAction, parentCancelMakeupAction, parentWithdrawAction } from '../actions';
import { familyOverview } from '../family';
import { icons } from '@/components/icons';

/** Each child's lessons in the next two weeks: report an absence in one tap, see the decision, see booked makeups. */
export default async function ParentSchedule({
  searchParams,
}: {
  searchParams: Promise<{ booked?: string }>;
}) {
  const { booked } = await searchParams;
  const t = await getTranslations('parent.schedule');
  const tb = await getTranslations('parent.book');
  const [data, openSlots] = await withSession((tx) =>
    Promise.all([familyOverview(tx), portalOpenSlots(tx)]),
  );
  const live = data?.bookings.filter((b) => b.status === 'booked') ?? [];
  const credits = new Map(data?.credits.map((c) => [c.id, c]) ?? []);
  const name = new Map(data?.family.students.map((s) => [s.id, s.firstName]) ?? []);
  const when = await friendlyWhen();

  return (
    <>
      <PageHeader icon={icons.calendar} title={t('title')} subtitle={t('subtitle')} />
      <div className="flex flex-col gap-4">
        {booked ? (
          <p role="status" className="rounded-xl bg-ok/10 px-3 py-2 text-sm text-ok-ink">
            {t('booked')}
          </p>
        ) : null}
        <Link
          href="/parent/book"
          className="bg-water lift flex min-h-tap items-center justify-between gap-3 rounded-card px-4 py-3 shadow-[var(--shadow-soft)]"
          data-testid="book-private-cta"
        >
          <span
            aria-hidden
            className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-ink [&_svg]:size-6"
          >
            {icons.user}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{tb('cta')}</span>
            <span className="text-sm text-white/90">{tb('ctaHint', { n: openSlots.length })}</span>
          </span>
          <span
            aria-hidden
            className="grid size-8 place-items-center rounded-full bg-white/20 text-lg rtl:-scale-x-100"
          >
            ›
          </span>
        </Link>
        {live.length ? (
          <Card data-testid="parent-makeups">
            <CardTitle icon={icons.swap}>{t('makeups')}</CardTitle>
            <ul className="flex flex-col gap-2">
              {live.map((b) => (
                <li
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-ok/50 bg-ok/5 p-3"
                >
                  <span className="flex items-center gap-3">
                    {b.date ? <DateChip date={b.date} /> : null}
                    <span>
                      {name.get(credits.get(b.creditId)?.studentId ?? '') ?? ''} · {b.groupName}{' '}
                      <span className="block text-sm text-ink-muted">
                        {b.date && b.startsAt
                          ? sessionWhen({ date: b.date, startsAt: b.startsAt })
                          : ''}
                      </span>
                    </span>
                  </span>
                  <ActionButton
                    action={parentCancelMakeupAction}
                    fields={{ id: b.id }}
                    variant="ghost"
                    confirm={t('cancelConfirm')}
                  >
                    {t('cancelMakeup')}
                  </ActionButton>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        {(data?.lessons ?? []).map(({ student, sessions }) => (
          <Card key={student.id} data-testid="child-lessons">
            <CardTitle icon={<Avatar name={student.firstName} size="sm" />}>
              {student.firstName}
            </CardTitle>
            {sessions.length === 0 ? (
              <EmptyState art="/illustrations/rubber-duck.webp" title={t('none')} />
            ) : (
              <ul className="stagger flex flex-col gap-2">
                {sessions.map((s) => {
                  const notice = data?.notices.find(
                    (n) =>
                      n.sessionId === s.id &&
                      n.studentId === student.id &&
                      n.status !== 'withdrawn',
                  );
                  return (
                    <li
                      key={s.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 ${notice ? 'border-dashed border-line opacity-80' : 'border-line'}`}
                      data-testid="parent-lesson"
                      data-lesson={`${student.id}:${s.id}`}
                      data-date={s.date}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <DateChip date={s.date} />
                        <span className="min-w-0">
                          <span className="block font-medium">{s.groupName}</span>
                          <span className="text-sm text-ink-muted">{when(s)}</span>
                        </span>
                      </span>
                      {notice ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <Badge
                            tone={
                              notice.status === 'pending'
                                ? 'warn'
                                : notice.creditId
                                  ? 'ok'
                                  : 'neutral'
                            }
                          >
                            {notice.status === 'pending'
                              ? t('pending')
                              : notice.creditId
                                ? t('withCredit')
                                : t('noCredit')}
                          </Badge>
                          <ActionButton
                            action={parentWithdrawAction}
                            fields={{ id: notice.id }}
                            variant="ghost"
                          >
                            {t('comingAfterAll')}
                          </ActionButton>
                        </span>
                      ) : (
                        <ActionButton
                          action={parentAbsenceAction}
                          fields={{ sessionId: s.id, studentId: student.id }}
                          variant="secondary"
                          confirm={t('confirm', { name: student.firstName })}
                        >
                          {t('report')}
                        </ActionButton>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
