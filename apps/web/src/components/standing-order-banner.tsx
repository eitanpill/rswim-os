import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { inNativeApp } from '@/lib/native-app-server';

/**
 * After the free month, on every office screen until the owner opened it: the standing order in Morning for her
 * plan (Pit, 2026-12-18). Nothing is locked meanwhile; Morning charges it on the next 1st.
 */
export async function StandingOrderBanner({
  url,
  isOwner,
  planHref,
}: {
  url: string;
  isOwner: boolean;
  planHref: string;
}) {
  // The store app never shows the subscription: store stage 8.
  if (await inNativeApp()) return null;
  const t = await getTranslations('platform.account');
  return (
    <p
      data-testid="standing-order-banner"
      role="status"
      className="mb-4 rounded-xl border border-warn bg-warn/20 px-3 py-2 text-sm"
    >
      {t('standingOrderDue')}{' '}
      {isOwner ? (
        <>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline"
            data-testid="standing-order-banner-link"
          >
            {t('openStandingOrder')}
          </a>{' '}
          <Link href={planHref} className="underline">
            {t('toPlan')}
          </Link>
        </>
      ) : null}
    </p>
  );
}
