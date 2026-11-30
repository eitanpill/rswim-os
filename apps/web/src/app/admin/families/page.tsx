import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { searchHouseholds } from '@rswim/domain-people';
import { Avatar, buttonVariants, Card, EmptyState, PageHeader } from '@rswim/ui';
import { withSession } from '@/lib/db';
import { icons } from '@/components/icons';

export default async function FamiliesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q = '' } = await searchParams;
  const t = await getTranslations('families');
  const rows = await withSession((tx) => searchHouseholds(tx, q));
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
        <div className="relative flex-1">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-ink-muted [&_svg]:size-5"
          >
            {icons.search}
          </span>
          <input
            id="family-q"
            name="q"
            type="search"
            defaultValue={q}
            placeholder={t('searchPlaceholder')}
            className="min-h-tap w-full rounded-xl border border-line bg-surface ps-10 pe-3 text-base focus-visible:outline-2 focus-visible:outline-brand-500"
          />
        </div>
        <button type="submit" className={buttonVariants({ variant: 'secondary' })}>
          {t('search')}
        </button>
      </form>
      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={q ? icons.search : undefined}
            art={q ? undefined : '/illustrations/rubber-duck.webp'}
            title={q ? t('noMatch') : t('empty')}
          />
        </Card>
      ) : (
        <Card className="p-0">
          <p className="border-b border-line/70 px-4 py-2.5 text-sm text-ink-muted">
            {t('count', { n: rows.length })}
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
    </>
  );
}
