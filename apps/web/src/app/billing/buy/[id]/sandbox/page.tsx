import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PRODUCT } from '@rswim/contracts';
import { packById } from '@rswim/domain-platform';
import { SandboxCardVault } from '@rswim/integrations';
import { agorot, formatILS } from '@rswim/money';
import { ActionForm, SubmitButton } from '@/components/form';
import { getSession } from '@/lib/auth/session';
import { withControlPlane } from '@/lib/db';
import { cardVault } from '@/lib/platform-card';
import { safeInternalPath } from '@/lib/safe-path';
import { sandboxPurchaseAction } from '../../../actions';

/**
 * The demo processor's payment page for a pack (sandboxed processes only: local, E2E, the live demo). Nothing typed
 * here goes anywhere; answering sends the same signed callback a real processor would.
 */
export default async function BuySandboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string }>;
}) {
  if (!(cardVault() instanceof SandboxCardVault)) notFound();
  const session = await getSession();
  if (!session?.orgId) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const pack = await withControlPlane((tx) => packById(tx, id));
  if (!pack || pack.status !== 'pending') notFound();
  const back = safeInternalPath((await searchParams).back, '/admin/copilot');
  const t = await getTranslations('platform.packs.sandbox');
  const answer = (value: string, label: string, variant: 'primary' | 'ghost') => (
    <ActionForm action={sandboxPurchaseAction}>
      <input type="hidden" name="pack" value={id} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="answer" value={value} />
      <SubmitButton variant={variant} className="w-full" data-testid={`buy-sandbox-${value}`}>
        {label}
      </SubmitButton>
    </ActionForm>
  );
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-10">
      <section
        className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-raised p-5"
        data-testid="buy-sandbox"
      >
        <h1 className="text-lg font-semibold">{t('title')}</h1>
        <p className="text-sm text-ink-muted">{t('payee', { product: PRODUCT.name })}</p>
        <p className="text-sm">{t('amount', { price: formatILS(agorot(pack.priceAgorot)) })}</p>
        {answer('approve', t('approve'), 'primary')}
        {answer('decline', t('decline'), 'ghost')}
        <a href={back} className="text-center text-sm text-ink-muted underline">
          {t('cancel')}
        </a>
      </section>
      <p className="text-xs text-ink-muted">{t('note')}</p>
    </main>
  );
}
