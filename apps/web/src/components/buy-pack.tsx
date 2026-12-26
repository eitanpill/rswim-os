import { getTranslations } from 'next-intl/server';
import type { PackKind } from '@rswim/domain-platform';
import { buyPackAction } from '@/app/billing/actions';
import { ActionButton } from '@/components/form';

/**
 * "Buy" for a pack (Pit 2026-12-26): sends the owner to the platform's payment page to pay it once by card, with or
 * without a saved card. The pack counts once the processor confirms the payment.
 */
export async function BuyPack({
  kind,
  amount,
  price,
  back,
}: {
  kind: PackKind;
  amount: number;
  price: string;
  back: string;
}) {
  const t = await getTranslations(`platform.packs.${kind}`);
  return (
    <div className="flex flex-col gap-1" data-testid={`buy-pack-${kind}`}>
      <ActionButton action={buyPackAction} fields={{ kind, back }} variant="secondary">
        {t('buy', { amount, price })}
      </ActionButton>
      <span className="text-xs text-ink-muted">{t('hint')}</span>
    </div>
  );
}

/** What the owner sees back from the payment page: paid (the pack counts in a moment) or not bought. */
export async function PackReturn({ result, kind }: { result?: string; kind: PackKind }) {
  if (result !== 'paid' && result !== 'cancelled') return null;
  const t = await getTranslations('platform.packs');
  return (
    <p
      role="status"
      className={result === 'paid' ? 'text-sm text-ok-ink' : 'text-sm text-ink-muted'}
      data-testid={`pack-${result}`}
    >
      {t(`${result}.${kind}`)}
    </p>
  );
}
