import type { ReactNode } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ActionForm, Field, SubmitButton } from '@/components/form';
import { publicPlans } from '@rswim/domain-platform';
import { getSession } from '@/lib/auth/session';
import { withAnon } from '@/lib/db';
import { LoginFrame } from '../login/login-frame';
import { resendSignupAction, signUpAction } from './actions';
import { TermsField } from './terms-field';

/** A new business owner creates an account; opening the business itself comes next (/onboarding). */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  if (await getSession()) redirect('/');
  const { sent } = await searchParams;
  const t = await getTranslations('account.signup');
  const tTrial = await getTranslations('platform.trial');
  const plans = process.env.DATABASE_URL ? await withAnon((tx) => publicPlans(tx)) : [];
  const trialDays = plans[0]?.trialDays ?? null;
  if (sent) {
    return (
      <LoginFrame title={t('sentTitle')}>
        <p className="aqua-float mb-2 text-center text-5xl" aria-hidden="true">
          📬
        </p>
        <p data-testid="signup-sent">{t('sentBody', { email: sent })}</p>
        <p className="mt-3 text-sm text-ink-muted">{t('sentHint')}</p>
        <ActionForm action={resendSignupAction} testId="signup-resend" className="mt-4">
          <input type="hidden" name="email" value={sent} />
          <SubmitButton variant="secondary">{t('resend.button')}</SubmitButton>
        </ActionForm>
        <p className="mt-4 text-center text-sm">
          {t('resend.already')}{' '}
          <Link
            href="/login"
            className="font-medium text-brand-ink underline-offset-4 hover:underline"
          >
            {t('signIn')}
          </Link>
        </p>
        {/* The screen is the same for an email that already has an account (no link is sent to it). */}
        <p className="mt-2 text-center text-sm" data-testid="signup-have-account">
          {t('resend.haveAccount')}{' '}
          <Link
            href="/login/forgot"
            className="font-medium text-brand-ink underline-offset-4 hover:underline"
          >
            {t('resend.reset')}
          </Link>
        </p>
      </LoginFrame>
    );
  }
  return (
    <LoginFrame title={t('title')}>
      {trialDays ? (
        <p className="mb-2 flex flex-wrap items-center gap-2" data-testid="signup-trial">
          <span className="aqua-shine rounded-full px-3 py-1 text-sm font-bold text-on-bright">
            🎁 {tTrial('free', { days: trialDays })}
          </span>
        </p>
      ) : null}
      <p className="mb-4 text-sm text-ink-muted">{t('subtitle')}</p>
      <ActionForm action={signUpAction} testId="signup" keepValues>
        <Field name="name" label={t('name')} autoComplete="name" required />
        <Field
          name="phone"
          label={t('phone')}
          hint={t('phoneHint')}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          dir="ltr"
          required
        />
        <Field
          name="email"
          label={t('email')}
          type="email"
          autoComplete="email"
          dir="ltr"
          required
        />
        <Field
          name="password"
          label={t('password')}
          hint={t('passwordHint')}
          type="password"
          autoComplete="new-password"
          dir="ltr"
          required
        />
        <TermsField
          label={t.rich('terms', {
            terms: (c) => <LegalLink href="/terms">{c}</LegalLink>,
            dpa: (c) => <LegalLink href="/dpa">{c}</LegalLink>,
            privacy: (c) => <LegalLink href="/privacy">{c}</LegalLink>,
          })}
        />
        <SubmitButton>{t('submit')}</SubmitButton>
      </ActionForm>
      <p className="mt-4 text-center text-sm">
        {t('haveAccount')}{' '}
        <Link
          href="/login"
          className="font-medium text-brand-ink underline-offset-4 hover:underline"
        >
          {t('signIn')}
        </Link>
      </p>
    </LoginFrame>
  );
}

/** A legal document opens in a new tab, so the half-filled form stays where it is. */
function LegalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener" className="font-medium text-brand-ink underline">
      {children}
    </a>
  );
}
