import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { buttonVariants } from '@rswim/ui';

/** The page a list asks for in `?page=`, from 1; anything else is the first page. */
export function pageFrom(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}

/**
 * Previous and next links under a long list shown a page at a time (fix plan, item 27). The other search params stay
 * on the links, so a search keeps its words while you page through it.
 */
export async function Pager({
  path,
  page,
  pageSize,
  total,
  params = {},
}: {
  path: string;
  page: number;
  pageSize: number;
  total: number;
  params?: Record<string, string | undefined>;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const t = await getTranslations('common.pager');
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    if (p > 1) q.set('page', String(p));
    const s = q.toString();
    return s ? `${path}?${s}` : path;
  };
  const link = buttonVariants({ variant: 'secondary', size: 'sm' });
  return (
    <nav
      aria-label={t('label')}
      className="mt-4 flex items-center justify-between gap-2"
      data-testid="pager"
    >
      {page > 1 ? (
        <Link href={href(page - 1)} rel="prev" className={link}>
          {t('previous')}
        </Link>
      ) : (
        <span />
      )}
      <span className="text-sm text-ink-muted">{t('where', { page, pages })}</span>
      {page < pages ? (
        <Link href={href(page + 1)} rel="next" className={link} data-testid="pager-next">
          {t('next')}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
