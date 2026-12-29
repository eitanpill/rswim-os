import { getTranslations } from 'next-intl/server';
import { agorot } from '@rswim/money';
import { vatOf } from '@rswim/domain-platform';
import { Money } from '@rswim/ui';

/**
 * A plan's monthly price as the owner pays it: before VAT, with "+ VAT" where the school pays VAT on top (plan prices
 * are before VAT since Pit 2026-12-29), and with `total` the sum charged, VAT included.
 */
export async function PlanPrice({
  priceAgorot,
  vatBasisPoints,
  locale,
  total = false,
}: {
  priceAgorot: number;
  /** 0 = the price includes VAT. */
  vatBasisPoints: number;
  locale: 'he' | 'en';
  total?: boolean;
}) {
  if (!vatBasisPoints) return <Money agorot={agorot(priceAgorot)} locale={locale} />;
  const t = await getTranslations('platform.vat');
  return (
    <>
      <Money agorot={agorot(priceAgorot)} locale={locale} /> {t('plus')}
      {total ? (
        <>
          {' '}
          ({t('total')}{' '}
          <Money
            agorot={agorot(priceAgorot + vatOf(priceAgorot, vatBasisPoints))}
            locale={locale}
          />
          )
        </>
      ) : null}
    </>
  );
}
