import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card, CardTitle, PageHeader } from '@rswim/ui';
import { AppShell } from '@/components/app-shell';
import { icons } from '@/components/icons';
import { SecondFactorCheck, SecondFactorSetup } from '@/components/second-factor';
import { getSession } from '@/lib/auth/session';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { startSecondFactorAction, verifySecondFactorAction } from './actions';

/**
 * Two-step sign-in (fix plan stage 4): the platform console and entering a school ask for a code from an
 * authenticator app. Here the admin adds the app once, and confirms a code after each sign-in.
 */
export default async function SecurityPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  if (session.mode === 'dev' || session.secondFactor)
    redirect(session.isPlatformAdmin ? '/platform' : '/');
  const t = await getTranslations('security');
  const supabase = await createSupabaseServerClient();
  const { data } = (await supabase?.auth.mfa.listFactors()) ?? { data: null };
  const hasApp = Boolean(data?.totp.some((f) => f.status === 'verified'));
  return (
    <AppShell session={session} surface="account" nav={[]} backHome>
      <PageHeader icon={icons.user} title={t('title')} />
      <Card data-testid="second-factor">
        <CardTitle icon={icons.user}>{hasApp ? t('checkTitle') : t('setupTitle')}</CardTitle>
        <p className="mb-4 text-sm">{hasApp ? t('checkWhy') : t('setupWhy')}</p>
        {hasApp ? (
          <SecondFactorCheck verify={verifySecondFactorAction} />
        ) : (
          <SecondFactorSetup start={startSecondFactorAction} verify={verifySecondFactorAction} />
        )}
      </Card>
    </AppShell>
  );
}
