import { getTranslations } from 'next-intl/server';
import { addDays } from '@rswim/calendar';
import { listShiftChanges, mySessions } from '@rswim/domain-scheduling';
import { listStaff } from '@rswim/domain-staff';
import { buttonVariants, Card, CardTitle, cn, EmptyState, Hero } from '@rswim/ui';
import Link from 'next/link';
import { DateChip } from '@/components/date-chip';
import { TodayLine } from '@/components/today-card';
import { ActionForm, Field, SubmitButton } from '@/components/form';
import { requireSurface } from '@/lib/auth/session';
import { withSession } from '@/lib/db';
import { greeting, whenFriendly } from '@/lib/greeting';
import { dmy, todayIL } from '@/lib/options';
import { clockIL, staffNames } from '@/lib/scheduling';
import { answerShiftChangeAction } from './actions';
import { icons } from '@/components/icons';

/** Instructor PWA "My day" (brief §6.8): changes waiting for my answer, and my lessons this week. */
export default async function InstructorDay({
  searchParams,
}: {
  searchParams: Promise<{ answered?: string }>;
}) {
  const { answered } = await searchParams;
  const t = await getTranslations('instructor.home');
  const ts = await getTranslations('scheduling.shifts');
  const tw = await getTranslations('common.weekday');
  const today = todayIL();
  const { changes, sessions, staff } = await withSession(async (tx) => {
    const [changes, sessions, staff] = await Promise.all([
      listShiftChanges(tx, { statuses: ['pending', 'escalated'], awaitingMe: true }),
      mySessions(tx, today, addDays(today, 6)),
      listStaff(tx),
    ]);
    return { changes, sessions, staff };
  });
  const name = staffNames(staff);
  const session = await requireSurface('instructor');
  const hello = await greeting(session.displayName);
  const todays = sessions.filter((s) => s.date === today);
  const next = sessions.find((s) => new Date(s.endsAt).getTime() > Date.now());

  return (
    <>
      <h1 className="sr-only">{t('title')}</h1>
      <div className="mb-4">
        <TodayLine />
      </div>
      <div className="flex flex-col gap-4" data-testid="instructor-content">
        <Hero
          eyebrow={hello}
          emoji={
            <img
              src={
                todays.length ? '/illustrations/swim-kid.webp' : '/illustrations/rubber-duck.webp'
              }
              alt=""
              width={todays.length ? 105 : 104}
              height={76}
              className="-mb-4 h-[76px] w-auto drop-shadow-none"
            />
          }
          title={todays.length ? t('heroToday', { n: todays.length }) : t('heroFree')}
          actions={
            next ? (
              <Link
                href={`/instructor/session/${next.id}`}
                className={buttonVariants({ variant: 'onWater', size: 'sm' })}
                data-testid="open-next-lesson"
              >
                {next.date === today ? (
                  <span aria-hidden className="[&_svg]:size-5">
                    {icons.check}
                  </span>
                ) : null}
                {next.date === today ? t('openAttendance') : t('openNext')}
              </Link>
            ) : null
          }
        >
          {todays.length ? (
            <ol
              className="mt-1 flex flex-wrap gap-2"
              aria-label={t('todayLine')}
              data-testid="today-line"
            >
              {todays.map((s) => {
                const isNext = s.id === next?.id;
                const over = new Date(s.endsAt).getTime() <= Date.now();
                return (
                  <li key={s.id}>
                    <Link
                      href={`/instructor/session/${s.id}`}
                      aria-current={isNext ? 'step' : undefined}
                      className={cn(
                        'flex min-h-tap flex-col justify-center rounded-xl px-3 py-1.5 text-sm leading-tight ring-1',
                        isNext
                          ? 'bg-white font-semibold text-brand-ink ring-white'
                          : 'text-white ring-white/40 hover:bg-white/10',
                        over && 'opacity-70',
                      )}
                    >
                      <span dir="ltr" className="font-bold">
                        {clockIL(s.startsAt)}
                      </span>
                      <span>{s.groupName}</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          ) : next ? (
            <p>
              {t('heroNext', { group: next.groupName })}{' '}
              <span className="font-semibold">{await whenFriendly(next)}</span>
            </p>
          ) : (
            <p>{t('heroNoNext')}</p>
          )}
        </Hero>
        {answered ? (
          <p role="status" className="rounded-xl bg-ok/10 px-3 py-2 text-sm text-ok-ink">
            {t('answered')}
          </p>
        ) : null}
        {changes.length ? (
          <Card data-testid="my-shift-changes">
            <CardTitle icon={icons.clock}>{t('waiting')}</CardTitle>
            <ul className="flex flex-col gap-3">
              {changes.map((c) => (
                <li
                  key={c.id}
                  className="rounded-2xl border border-warn/60 bg-warn/8 p-3"
                  data-testid="my-shift-change"
                >
                  <p className="font-medium">
                    {c.kind === 'reassign_group'
                      ? t('askGroup', {
                          group: c.groupName ?? '',
                          day: tw(String(c.weekday ?? 0)),
                          time: c.groupStartsAt?.slice(0, 5) ?? '',
                          date: dmy(c.effectiveFrom),
                        })
                      : c.kind === 'reassign_session'
                        ? t('askSession', { group: c.groupName ?? '', date: dmy(c.sessionDate) })
                        : t('askReschedule', {
                            group: c.groupName ?? '',
                            date: dmy(c.sessionDate),
                            start: c.newStartsAt ? clockIL(c.newStartsAt) : '',
                            end: c.newEndsAt ? clockIL(c.newEndsAt) : '',
                          })}
                  </p>
                  {c.fromStaffId && c.kind !== 'reschedule_session' ? (
                    <p className="text-sm text-ink-muted">
                      {t('replacing', { name: name(c.fromStaffId) })}
                    </p>
                  ) : null}
                  {c.reason ? <p className="text-sm text-ink-muted">{c.reason}</p> : null}
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <ActionForm action={answerShiftChangeAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="accept" value="true" />
                      <SubmitButton className="w-full">{t('accept')}</SubmitButton>
                    </ActionForm>
                    <details className="open:col-span-2">
                      <summary
                        className={cn(
                          buttonVariants({ variant: 'secondary' }),
                          'w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden',
                        )}
                      >
                        {t('decline')}
                      </summary>
                      <ActionForm action={answerShiftChangeAction} className="mt-2">
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="accept" value="false" />
                        <Field name="note" label={ts('noteLabel')} />
                        <div>
                          <SubmitButton variant="secondary">{t('sendDecline')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        <Card>
          <CardTitle icon={icons.calendar}>{t('week')}</CardTitle>
          {sessions.length === 0 ? (
            <EmptyState art="/illustrations/rubber-duck.webp" title={t('empty')}>
              {t('emptyHint')}
            </EmptyState>
          ) : (
            <ul className="stagger flex flex-col gap-2">
              {sessions.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/instructor/session/${s.id}`}
                    className={`lift flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 hover:border-brand-500 ${s.date === today ? 'border-brand-500/60 bg-brand-50/60' : 'border-line'}`}
                    data-testid="my-session"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <DateChip date={s.date} />
                      <span className="min-w-0">
                        <span className="block font-medium">{s.groupName}</span>
                        <span className="text-sm text-ink-muted" dir="ltr">
                          {clockIL(s.startsAt)}–{clockIL(s.endsAt)}
                        </span>
                      </span>
                    </span>
                    <svg
                      aria-hidden
                      viewBox="0 0 24 24"
                      className="size-5 text-ink-muted rtl:-scale-x-100"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="m9 6 6 6-6 6" />
                    </svg>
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
