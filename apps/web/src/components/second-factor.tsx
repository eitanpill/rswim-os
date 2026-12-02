'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@rswim/ui';
import { ActionForm, Field, SubmitButton } from '@/components/form';
import { initialFormState, type FormState } from '@/lib/form-state';

type Verify = (state: FormState, fd: FormData) => Promise<FormState>;

/** The code from the app; `factorId` is the factor being added, or empty for the one already set up. */
function CodeForm({ verify, factorId }: { verify: Verify; factorId: string }) {
  const t = useTranslations('security');
  return (
    <ActionForm action={verify} testId="second-factor-verify">
      <input type="hidden" name="factorId" value={factorId} />
      <Field
        name="code"
        label={t('code')}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={7}
        required
      />
      <div>
        <SubmitButton>{t('confirm')}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** Adding the authenticator app: a QR code (or the key typed by hand), then the first code to confirm it. */
export function SecondFactorSetup({
  start,
  verify,
}: {
  start: () => Promise<FormState>;
  verify: Verify;
}) {
  const t = useTranslations('security');
  const [state, run, pending] = useActionState(start, initialFormState);
  const qr = state.data?.qr;
  if (!state.ok || !qr) {
    return (
      <form action={run} className="flex flex-col gap-3">
        {state.message ? <p className="text-sm text-danger-ink">{state.message}</p> : null}
        <div>
          <Button type="submit" disabled={pending} data-testid="second-factor-start">
            {t('start')}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ol className="list-decimal ps-5 text-sm">
        <li>{t('stepApp')}</li>
        <li>{t('stepScan')}</li>
        <li>{t('stepCode')}</li>
      </ol>
      {/* Supabase returns the QR code as an SVG data address, made for this sign-in only. */}
      <img src={qr} alt={t('qrAlt')} width={192} height={192} className="rounded-xl bg-white p-2" />
      <p className="text-sm text-ink-muted">
        {t('byHand')}{' '}
        <code dir="ltr" className="break-all">
          {state.data?.secret}
        </code>
      </p>
      <CodeForm verify={verify} factorId={state.data?.factorId ?? ''} />
    </div>
  );
}

export function SecondFactorCheck({ verify }: { verify: Verify }) {
  return <CodeForm verify={verify} factorId="" />;
}
