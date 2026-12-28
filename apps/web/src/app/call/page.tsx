import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ActionForm, Field, SubmitButton } from '@/components/form';
import { LoginFrame } from '../login/login-frame';
import { requestCallAction } from './actions';
import { CallSteps } from './call-steps';

/** Where a visitor came from (the campaign's tags), kept with the request. */
const SOURCE_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;

/**
 * The sales page's main button (Pit 2026-12-28): a 15-minute phone call with the team. The visitor leaves a name and
 * a phone, then picks a time in the team's calendar; whoever prefers to start alone has the sign-up link below.
 */
export default async function CallPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('salesCall');
  const params = await searchParams;
  const source = new URLSearchParams(
    SOURCE_KEYS.flatMap((k) => {
      const v = params[k];
      return typeof v === 'string' && v ? [[k, v.slice(0, 40)] as [string, string]] : [];
    }),
  ).toString();
  return (
    <LoginFrame title={t('title')}>
      <p className="mb-4 text-sm text-ink-muted">{t('subtitle')}</p>
      <ActionForm action={requestCallAction} testId="call" keepValues>
        <CallSteps pickTitle={t('pickTitle')} pickHint={t('pickHint')} frameTitle={t('frameTitle')}>
          <Field name="name" label={t('name')} autoComplete="name" required />
          <Field
            name="phone"
            label={t('phone')}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            required
          />
          <Field name="school" label={t('school')} autoComplete="organization" />
          <input type="hidden" name="source" value={source} />
          <p className="text-xs text-ink-muted">
            {t.rich('privacy', {
              privacy: (c) => (
                <a href="/privacy" target="_blank" rel="noopener" className="underline">
                  {c}
                </a>
              ),
            })}
          </p>
          <SubmitButton>{t('submit')}</SubmitButton>
        </CallSteps>
      </ActionForm>
      <p className="mt-4 text-center text-sm">
        {t('alone')}{' '}
        <Link
          href="/signup"
          className="font-medium text-brand-ink underline-offset-4 hover:underline"
          data-testid="call-signup"
        >
          {t('aloneLink')}
        </Link>
      </p>
    </LoginFrame>
  );
}
