import { getTranslations } from 'next-intl/server';
import { paymentConnection, paymentWebhookLogFor, testCheckouts } from '@rswim/domain-billing';
import { PageHeader } from '@rswim/ui';
import { PaymentsConnect } from '@/components/payments-connect';
import { requireSurface } from '@/lib/auth/session';
import { withSession } from '@/lib/db';
import { paymentsSandbox } from '@/lib/payments';
import { icons } from '@/components/icons';

/** The owner connects the school's own processor; the office sees whether one is connected. */
export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>;
}) {
  const session = await requireSurface('admin');
  const t = await getTranslations('payments');
  const { p } = await searchParams;
  const { connection, tests, log } = await withSession(async (tx) => ({
    connection: await paymentConnection(tx),
    tests: await testCheckouts(tx),
    log: await paymentWebhookLogFor(tx),
  }));
  return (
    <>
      <PageHeader icon={icons.plug} title={t('title')} subtitle={t('subtitle')} />
      {session.role === 'owner' ? (
        <PaymentsConnect
          connection={connection}
          chosen={p}
          sandbox={paymentsSandbox()}
          basePath="/admin/integrations/payments"
          tests={tests}
          log={log}
        />
      ) : (
        <p className="text-ink-muted" data-testid="payments-owner-only">
          {connection?.status === 'connected' ? t('officeConnected') : t('ownerOnly')}
        </p>
      )}
    </>
  );
}
