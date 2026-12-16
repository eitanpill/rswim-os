import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { PRODUCT } from '@rswim/contracts';
import { mySoleOwnedSchools } from '@rswim/domain-platform';
import { Avatar, Card, CardTitle, PageHeader } from '@rswim/ui';
import { AppShell } from '@/components/app-shell';
import { ActionForm, Field, SubmitButton } from '@/components/form';
import { getSession } from '@/lib/auth/session';
import { fromEveryDatabase, withSignedIn } from '@/lib/db';
import { deleteAccountAction } from './actions';
import { icons } from '@/components/icons';
import { LoginFrame } from '../../login/login-frame';

/**
 * The same address signed out: Google Play links here as the account-deletion page, so a visitor sees how to delete
 * an account and what goes, then signs in to do it (nothing is deleted without a sign-in).
 */
async function HowToDelete() {
  const t = await getTranslations('account');
  const product = PRODUCT.name;
  return (
    <LoginFrame title={t('public.title', { product })}>
      <div className="flex flex-col gap-4 text-sm" data-testid="delete-account-help">
        <p>{t('public.intro', { product })}</p>
        <div>
          <p className="mb-1 font-bold">{t('public.stepsTitle')}</p>
          <ol className="list-decimal ps-5">
            <li>{t('public.step1', { product })}</li>
            <li>{t('public.step2')}</li>
            <li>{t('public.step3')}</li>
          </ol>
        </div>
        <div>
          <p className="mb-1 font-bold">{t('public.goesTitle')}</p>
          <p>{t('delete.goes')}</p>
        </div>
        <div>
          <p className="mb-1 font-bold">{t('public.staysTitle')}</p>
          <p className="text-ink-muted">{t('delete.stays')}</p>
        </div>
        <p className="text-ink-muted">{t('public.help', { email: PRODUCT.supportEmail })}</p>
        <Link
          href="/login?next=%2Fme%2Faccount"
          className="font-medium text-brand-ink hover:underline"
        >
          {t('public.signIn')}
        </Link>
      </div>
    </LoginFrame>
  );
}

/**
 * The person's own account: who is signed in, and deleting the account (store launch, stage 8; Apple and Google
 * require it inside the app). What goes and what the school keeps is spelled out before the button.
 */
export default async function MyAccountPage() {
  const session = await getSession();
  if (!session) return <HowToDelete />;
  const t = await getTranslations('account');
  const soleOwner = await fromEveryDatabase((database) =>
    withSignedIn((tx) => mySoleOwnedSchools(tx), { database }),
  );
  const blockers = [...new Map(soleOwner.map((s) => [s.orgId, s.name])).values()];
  return (
    <AppShell session={session} surface="account" nav={[]} backHome>
      <PageHeader icon={icons.user} title={t('title')} />
      <Card className="bg-water-soft mb-4 flex items-center gap-4" data-testid="me-profile">
        <Avatar name={session.displayName ?? '?'} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-xl font-bold">{session.displayName}</p>
          <p className="text-sm text-ink-muted">{t('signedIn')}</p>
        </div>
      </Card>
      <Card className="border-danger/30" data-testid="delete-account">
        <CardTitle icon={icons.trash}>{t('delete.title')}</CardTitle>
        <div className="flex flex-col gap-2 text-sm">
          <p>{t('delete.goes')}</p>
          <p className="text-ink-muted">{t('delete.stays')}</p>
        </div>
        {blockers.length ? (
          <p className="mt-3 rounded-xl bg-warn/20 px-3 py-2 text-sm" data-testid="sole-owner">
            {t('delete.soleOwner', { schools: blockers.join(', ') })}
          </p>
        ) : (
          <div className="mt-4">
            <ActionForm action={deleteAccountAction}>
              <Field
                name="confirm"
                label={t('delete.confirm', { word: t('delete.word') })}
                autoComplete="off"
                required
              />
              <div>
                <SubmitButton variant="danger" data-testid="delete-submit">
                  {t('delete.go')}
                </SubmitButton>
              </div>
            </ActionForm>
          </div>
        )}
      </Card>
    </AppShell>
  );
}
