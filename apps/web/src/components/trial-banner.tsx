import Link from 'next/link';
import { getTranslations, getLocale } from 'next-intl/server';
import { trialTimeline } from '@rswim/domain-platform';
import { inNativeApp } from '@/lib/native-app-server';
import { dmy, todayIL } from '@/lib/options';
import { PlanPrice } from '@/components/plan-price';

/**
 * The trial on every office screen: the free days left and, in the reminder days before the first charge, a bright
 * reminder with the date and the amount.
 */
export async function TrialBanner({
  trialEndsOn,
  trialDays,
  reminderDays,
  priceAgorot,
  vatBasisPoints = 0,
  hasCard,
  isOwner,
  planHref,
  standingOrderMode = false,
}: {
  trialEndsOn: string;
  trialDays: number;
  reminderDays: number;
  priceAgorot: number | null;
  /** The VAT added on top of the price; 0 = it includes VAT. */
  vatBasisPoints?: number;
  hasCard: boolean;
  isOwner: boolean;
  planHref: string;
  /** The plan is paid by a Morning standing order: its link comes when the trial ends, instead of a card now. */
  standingOrderMode?: boolean;
}) {
  // The store app never shows the subscription (its price, the card, the plan): store stage 8.
  if (await inNativeApp()) return null;
  const t = await getTranslations('platform.trial');
  const tAccount = await getTranslations('platform.account');
  const locale = (await getLocale()) === 'en' ? 'en' : 'he';
  const tl = trialTimeline(trialEndsOn, todayIL(), reminderDays);
  const used = Math.min(
    100,
    Math.max(0, ((trialDays - tl.daysLeft) / Math.max(1, trialDays)) * 100),
  );
  return (
    <div
      data-testid="trial-banner"
      data-reminding={tl.reminding}
      role={tl.reminding ? 'status' : undefined}
      className={
        tl.reminding
          ? 'aqua-pulse mb-4 rounded-xl border border-warn bg-warn/20 px-3 py-2 text-sm'
          : 'mb-4 rounded-xl bg-brand-50 px-3 py-2 text-sm'
      }
    >
      <p>
        {tl.reminding ? (
          <>
            <span aria-hidden="true">🔔 </span>
            <strong>{t('reminderTitle', { days: tl.daysLeft })}</strong>{' '}
            {standingOrderMode && !hasCard ? (
              t('reminderStandingOrder', { date: dmy(tl.endsOn) })
            ) : hasCard && priceAgorot !== null ? (
              <>
                {t('reminderCharge', { date: dmy(tl.firstChargeOn) })}{' '}
                <PlanPrice
                  priceAgorot={priceAgorot}
                  vatBasisPoints={vatBasisPoints}
                  locale={locale}
                />
                .
              </>
            ) : (
              t('reminderNoCard', { date: dmy(tl.firstChargeOn) })
            )}
          </>
        ) : (
          <>
            {tAccount('trial', { date: dmy(trialEndsOn) })} {t('daysLeft', { days: tl.daysLeft })}{' '}
            {hasCard
              ? null
              : standingOrderMode
                ? tAccount('trialNoStandingOrderShort')
                : tAccount('trialNoCardShort')}
          </>
        )}{' '}
        {isOwner && !hasCard && !standingOrderMode ? (
          <Link href="/billing/card" className="font-medium underline" data-testid="trial-add-card">
            {tAccount('addCard')}
          </Link>
        ) : null}{' '}
        {tl.reminding && isOwner ? (
          <Link href={planHref} className="font-medium underline" data-testid="trial-to-plan">
            {t('changeOrCancel')}
          </Link>
        ) : null}
      </p>
      {tl.reminding ? null : (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-100" aria-hidden="true">
          <div className="h-full rounded-full bg-brand-500" style={{ inlineSize: `${used}%` }} />
        </div>
      )}
    </div>
  );
}
