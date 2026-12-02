import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { childProgress } from '@rswim/domain-attendance';
import { balanceOfHousehold } from '@rswim/domain-billing';
import { Avatar, buttonVariants, Card, CardTitle, cn, Hero } from '@rswim/ui';
import { ProgressRing } from '@/components/progress-ring';
import { money } from '@/lib/billing';
import { sessionWhen } from '@/lib/attendance';
import { requireSurface } from '@/lib/auth/session';
import { withSession } from '@/lib/db';
import { greeting, whenFriendly } from '@/lib/greeting';
import { dmy } from '@/lib/options';
import { icons } from '@/components/icons';
import { familyOverview } from './family';

/**
 * Parent portal home (brief §6.13). A greeting with the next lesson up top (one tap to say "we won't come"), the
 * children in one row with their progress on their level, and one list of what waits on the family (forms, makeups
 * to book, money owed).
 */
export default async function ParentHome() {
  const t = await getTranslations('parent.home');
  const session = await requireSurface('parent');
  const fmt = await money();
  const data = await withSession(async (tx) => {
    const overview = await familyOverview(tx);
    if (!overview) return null;
    const [progress, balance] = await Promise.all([
      childProgress(
        tx,
        overview.family.students.map((s) => ({ id: s.id, levelId: s.levelId })),
      ),
      balanceOfHousehold(tx, overview.family.household.id),
    ]);
    return { ...overview, progress, balance };
  });
  const progress = new Map(data?.progress.map((p) => [p.studentId, p]) ?? []);
  const balance = data?.balance ?? 0;
  const next = data?.lessons
    .flatMap((l) => l.sessions.slice(0, 1).map((s) => ({ s, name: l.student.firstName })))
    .sort((a, b) => a.s.startsAt.getTime() - b.s.startsAt.getTime())[0];
  const name = new Map(data?.family.students.map((s) => [s.id, s.firstName]) ?? []);
  const open = data?.credits.filter((c) => c.status === 'open') ?? [];
  const due = data?.forms.due.length ?? 0;
  const hello = await greeting(session.displayName);

  return (
    <>
      <h1 className="sr-only">{t('title')}</h1>
      <div className="flex flex-col gap-4">
        <Hero
          eyebrow={hello}
          emoji={
            <img
              src={next ? '/illustrations/towel-kid.webp' : '/illustrations/rubber-duck.webp'}
              alt=""
              width={next ? 64 : 110}
              height={100}
              className="-mb-4 h-[76px] w-auto drop-shadow-none"
            />
          }
          title={next ? t('heroNext', { name: next.name }) : t('nextLessonEmpty')}
          data-testid="next-lesson"
          actions={
            next ? (
              <>
                <Link
                  href="/parent/schedule"
                  className={buttonVariants({ variant: 'onWater', size: 'sm' })}
                >
                  {t('reportAbsence')}
                </Link>
                <Link
                  href="/parent/schedule"
                  className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-white ring-1 ring-white/50 hover:bg-white/10"
                >
                  {t('fullSchedule')}
                </Link>
              </>
            ) : (
              <Link
                href="/parent/schedule"
                className={buttonVariants({ variant: 'onWater', size: 'sm' })}
              >
                {t('fullSchedule')}
              </Link>
            )
          }
        >
          {next ? (
            <p className="text-lg">
              <span className="font-semibold">{await whenFriendly(next.s)}</span>
              <span className="text-white/90"> · {next.s.groupName}</span>
              <span className="sr-only"> ({sessionWhen(next.s)})</span>
            </p>
          ) : (
            <p>{t('nextLessonEmptyHint')}</p>
          )}
        </Hero>

        <ul
          className="stagger grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2"
          data-testid="parent-children"
          aria-label={t('children')}
        >
          {data?.family.students.map((s) => {
            const p = progress.get(s.id);
            const done = p?.skills.filter((k) => k.achievedOn).length ?? 0;
            return (
              <li key={s.id}>
                <Link
                  href={`/parent/child/${s.id}`}
                  className="lift flex min-h-tap items-center gap-3 rounded-card border border-line/70 bg-surface-raised p-3 shadow-[var(--shadow-soft)] hover:border-brand-500"
                >
                  <Avatar name={s.firstName} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{s.firstName}</span>
                    <span className="block truncate text-sm text-ink-muted">
                      {p?.levelName ?? t('childCard')}
                    </span>
                  </span>
                  {p?.levelName && p.skills.length ? (
                    <ProgressRing
                      small
                      done={done}
                      total={p.skills.length}
                      label={t('childProgress', { done, total: p.skills.length })}
                    />
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>

        <Card data-testid="parent-waiting">
          <CardTitle icon={icons.inbox}>{t('waiting')}</CardTitle>
          {due === 0 && open.length === 0 && balance <= 0 ? (
            <p
              className="flex items-center gap-2 text-ink-muted"
              data-testid="parent-nothing-waiting"
            >
              <span aria-hidden className="text-ok-ink [&_svg]:size-5">
                {icons.check}
              </span>
              {t('nothingWaiting')}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-line" data-testid="parent-credits">
              {due > 0 ? (
                <WaitRow
                  href="/parent/documents"
                  icon={icons.pen}
                  tone="warn"
                  title={t('formsDue', { n: due })}
                  hint={t('formsHint')}
                  action={t('signForms')}
                  testId="forms-due"
                />
              ) : null}
              {open.map((c) => (
                <WaitRow
                  key={c.id}
                  href={`/parent/makeup/${c.id}`}
                  icon={icons.swap}
                  tone="brand"
                  title={t('credit', {
                    name: name.get(c.studentId) ?? '',
                    until: dmy(c.expiresOn),
                  })}
                  hint={t('creditHint')}
                  action={t('bookMakeup')}
                />
              ))}
              {balance > 0 ? (
                <WaitRow
                  href="/parent/payments"
                  icon={icons.money}
                  tone="brand"
                  title={t('balanceDue', { amount: fmt(balance) })}
                  hint={t('balanceHint')}
                  action={t('pay')}
                  testId="parent-balance-due"
                />
              ) : null}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

/** One thing that waits on the family: an icon, what it is, and the one tap that handles it. */
function WaitRow({
  href,
  icon,
  tone,
  title,
  hint,
  action,
  testId,
}: {
  href: string;
  icon: ReactNode;
  tone: 'warn' | 'brand';
  title: string;
  hint: string;
  action: string;
  testId?: string;
}) {
  return (
    <li>
      <Link
        href={href}
        className="flex min-h-tap items-center gap-3 py-3 first:pt-0 last:pb-0"
        data-testid={testId}
      >
        <span
          aria-hidden
          className={cn(
            'grid size-10 shrink-0 place-items-center rounded-xl [&_svg]:size-5',
            tone === 'warn' ? 'bg-warn/20 text-warn-ink' : 'bg-brand-50 text-brand-ink',
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-ink-muted">{hint}</span>
        </span>
        <span
          className={buttonVariants({ size: 'sm', variant: tone === 'warn' ? 'primary' : 'soft' })}
        >
          {action}
        </span>
      </Link>
    </li>
  );
}
