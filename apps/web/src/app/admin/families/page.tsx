import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { debtsDashboard } from '@rswim/domain-billing';
import { householdsOwingForms } from '@rswim/domain-enrollment';
import { countHouseholds, countWithoutWhatsAppOptIn, searchHouseholds } from '@rswim/domain-people';
import { Avatar, buttonVariants, Card, cn, EmptyState, PageHeader } from '@rswim/ui';
import { withSession } from '@/lib/db';
import { icons } from '@/components/icons';
import { Pager, pageFrom } from '@/components/pager';
import { ActionButton } from '@/components/form';
import { optInAllFamiliesAction } from './actions';
import { LiveSearch } from './live-search';

const PAGE_SIZE = 50;

export default async function FamiliesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; f?: string }>;
}) {
  const { q = '', page: asked, f } = await searchParams;
  const owes = f === 'owes';
  const missingForms = f === 'forms';
  const filtered = owes || missingForms;
  const page = pageFrom(asked);
  const t = await getTranslations('families');
  const [rows, total, notOptedIn, debtors, formsOwed] = await withSession(
    async (tx, _ctx, session) => {
      // The families who owe money, and those who attend and still owe a form, for the filters and their counts.
      const ids = (await debtsDashboard(tx)).rows.map((r) => r.householdId);
      const noForms = await householdsOwingForms(tx);
      const only = owes ? ids : missingForms ? noForms : undefined;
      return [
        await searchHouseholds(tx, q, PAGE_SIZE, (page - 1) * PAGE_SIZE, only),
        await countHouseholds(tx, q, only),
        // Only the owner decides that the families she has agree to WhatsApp service messages.
        session.role === 'owner' ? await countWithoutWhatsAppOptIn(tx) : 0,
        ids.length,
        noForms.length,
      ] as const;
    },
  );
  const chip = (active: boolean) =>
    cn(
      'inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium',
      active ? 'border-brand-600 bg-brand-50 text-brand-ink' : 'border-line text-ink-muted',
    );
  const withQ = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...(q ? { q } : {}), ...extra });
    const s = p.toString();
    return s ? `/admin/families?${s}` : '/admin/families';
  };
  return (
    <>
      <PageHeader
        icon={icons.families}
        title={t('title')}
        actions={
          <Link href="/admin/families/new" className={buttonVariants()}>
            {t('new')}
          </Link>
        }
      />
      <form method="get" role="search" className="mb-4 flex gap-2">
        <label htmlFor="family-q" className="sr-only">
          {t('search')}
        </label>
        <LiveSearch defaultValue={q} placeholder={t('searchPlaceholder')} icon={icons.search} />
        {filtered ? <input type="hidden" name="f" value={f} /> : null}
        <button type="submit" className="sr-only">
          {t('search')}
        </button>
      </form>
      <nav className="mb-4 flex flex-wrap gap-2" aria-label={t('filters.label')}>
        <Link
          href={withQ({})}
          className={chip(!filtered)}
          aria-current={!filtered ? 'page' : undefined}
        >
          {t('filters.all')}
        </Link>
        <Link
          href={withQ({ f: 'owes' })}
          className={chip(owes)}
          aria-current={owes ? 'page' : undefined}
          data-testid="filter-owes"
        >
          {t('filters.owes', { n: debtors })}
        </Link>
        <Link
          href={withQ({ f: 'forms' })}
          className={chip(missingForms)}
          aria-current={missingForms ? 'page' : undefined}
          data-testid="filter-forms"
        >
          {t('filters.forms', { n: formsOwed })}
        </Link>
      </nav>
      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={q ? icons.search : undefined}
            art={q ? undefined : '/illustrations/rubber-duck.webp'}
            title={q || filtered ? t('noMatch') : t('empty')}
          />
        </Card>
      ) : (
        <>
          <p className="mb-2 text-sm text-ink-muted">{t('count', { n: total })}</p>
          <ul className="stagger grid gap-2 md:grid-cols-2">
            {rows.map((h) => (
              <li key={h.id}>
                <Link
                  href={`/admin/families/${h.id}`}
                  className="lift flex min-h-tap items-center gap-3 rounded-2xl border border-line/70 bg-surface-raised px-4 py-3 shadow-[var(--shadow-soft)] hover:border-brand-500/60"
                >
                  <Avatar
                    size="lg"
                    name={
                      h.displayName
                        .replace(/\(.*?\)/g, '')
                        .trim()
                        .split(' ')
                        .at(-1) ?? h.displayName
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{h.displayName}</p>
                    <p className="truncate text-sm text-ink-muted">
                      {h.guardians.map((g) => g.firstName).join(', ')}
                    </p>
                    {h.students.length ? (
                      <p className="mt-1 flex flex-wrap gap-1">
                        <span className="sr-only">
                          {t('children', { names: h.students.map((s) => s.firstName).join(', ') })}
                        </span>
                        {h.students.map((s) => (
                          <span
                            key={s.id}
                            aria-hidden
                            className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-ink"
                          >
                            {s.firstName}
                          </span>
                        ))}
                      </p>
                    ) : null}
                  </div>
                  <span aria-hidden className="text-ink-muted ltr:-scale-x-100 [&_svg]:size-5">
                    {icons.chevron}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pager
        path="/admin/families"
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        params={{ q, ...(filtered && f ? { f } : {}) }}
      />
      {notOptedIn > 0 ? (
        <Card className="mt-4" data-testid="optin-all">
          <h2 className="mb-1 font-semibold">{t('optInAll.title')}</h2>
          <p className="mb-3 text-sm text-ink-muted">{t('optInAll.body', { n: notOptedIn })}</p>
          <ActionButton
            action={optInAllFamiliesAction}
            variant="secondary"
            confirm={t('optInAll.confirm', { n: notOptedIn })}
            showSuccess
          >
            {t('optInAll.button')}
          </ActionButton>
        </Card>
      ) : null}
    </>
  );
}
