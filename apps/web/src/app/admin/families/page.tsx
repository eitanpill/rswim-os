import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { debtsDashboard } from '@rswim/domain-billing';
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
  const page = pageFrom(asked);
  const t = await getTranslations('families');
  const [rows, total, notOptedIn, debtors] = await withSession(async (tx, _ctx, session) => {
    // The families who owe, for the "owes" filter and its count.
    const ids = (await debtsDashboard(tx)).rows.map((r) => r.householdId);
    const only = owes ? ids : undefined;
    return [
      await searchHouseholds(tx, q, PAGE_SIZE, (page - 1) * PAGE_SIZE, only),
      await countHouseholds(tx, q, only),
      // Only the owner decides that the families she has agree to WhatsApp service messages.
      session.role === 'owner' ? await countWithoutWhatsAppOptIn(tx) : 0,
      ids.length,
    ] as const;
  });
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
        {owes ? <input type="hidden" name="f" value="owes" /> : null}
        <button type="submit" className="sr-only">
          {t('search')}
        </button>
      </form>
      <nav className="mb-4 flex flex-wrap gap-2" aria-label={t('filters.label')}>
        <Link href={withQ({})} className={chip(!owes)} aria-current={!owes ? 'page' : undefined}>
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
      </nav>
      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={q ? icons.search : undefined}
            art={q ? undefined : '/illustrations/rubber-duck.webp'}
            title={q || owes ? t('noMatch') : t('empty')}
          />
        </Card>
      ) : (
        <Card className="p-0">
          <p className="border-b border-line/70 px-4 py-2.5 text-sm text-ink-muted">
            {t('count', { n: total })}
          </p>
          <ul className="divide-y divide-line/70 md:grid md:grid-cols-2 md:divide-y-0">
            {rows.map((h) => (
              <li key={h.id} className="md:border-b md:border-line/70 md:odd:border-e">
                <Link
                  href={`/admin/families/${h.id}`}
                  className="flex min-h-tap items-center gap-3 px-4 py-3 hover:bg-brand-50/60"
                >
                  <Avatar
                    name={
                      h.displayName
                        .replace(/\(.*?\)/g, '')
                        .trim()
                        .split(' ')
                        .at(-1) ?? h.displayName
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{h.displayName}</p>
                    <p className="truncate text-sm text-ink-muted">
                      {h.guardians.map((g) => g.firstName).join(', ')}
                      {h.students.length
                        ? ` · ${t('children', { names: h.students.map((s) => s.firstName).join(', ') })}`
                        : ''}
                    </p>
                  </div>
                  <span aria-hidden className="text-ink-muted ltr:-scale-x-100 [&_svg]:size-5">
                    {icons.chevron}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Pager
        path="/admin/families"
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        params={{ q, ...(owes ? { f: 'owes' } : {}) }}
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
