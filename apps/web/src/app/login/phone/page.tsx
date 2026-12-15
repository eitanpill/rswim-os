import { getTranslations } from 'next-intl/server';
import { inviteByToken } from '@rswim/domain-copilot';
import { Button } from '@rswim/ui';
import { acrossSchools } from '@/lib/db';
import { loginChannel } from '@/lib/auth/login-channel';
import { sendEmailCode, sendPhoneCode, verifyEmailCode, verifyPhoneCode } from '../actions';
import { inputClass, LoginFrame } from '../login-frame';

export default async function PhoneLoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    phone?: string;
    email?: string;
    error?: string;
    join?: string;
    invite?: string;
    next?: string;
  }>;
}) {
  const { phone, email, error, join, invite, next } = await searchParams;
  // Came from a club's join link: the actions check the club and send the visitor back to it. From a personal
  // invite: the visitor types the number it was sent to (the page only says how it ends: a link can be passed on,
  // and the number is the invited person's), then goes back to the invite to enter.
  const invited = invite
    ? await acrossSchools(
        (d) => inviteByToken(d, invite),
        (r) => r === null,
      )
    : null;
  const joinField = (
    <>
      {join ? <input type="hidden" name="join" value={join} /> : null}
      {invited ? <input type="hidden" name="invite" value={invite} /> : null}
    </>
  );
  const t = await getTranslations('login');
  if (loginChannel() === 'email')
    return (
      <EmailCodeLogin
        email={email}
        error={error}
        // A personal invite is tied to a phone, so by email the visitor joins through the school's link instead.
        join={join ?? invited?.slug}
        // Sent here by another page (a staff invite): back to it once the code is right.
        next={next}
      />
    );
  return (
    <LoginFrame title={t('phoneTitle')} error={error}>
      {phone ? (
        <form action={verifyPhoneCode} className="flex flex-col gap-3">
          <p className="text-sm text-ink-muted">{t('codeSent', { phone })}</p>
          <input type="hidden" name="phone" value={phone} />
          {joinField}
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t('code')}</span>
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              dir="ltr"
              required
              className={`${inputClass} text-center text-2xl tracking-[0.5em]`}
            />
          </label>
          <Button type="submit" size="full">
            {t('verify')}
          </Button>
        </form>
      ) : (
        <form action={sendPhoneCode} className="flex flex-col gap-3">
          {joinField}
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t('phone')}</span>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="050-0000000"
              dir="ltr"
              required
              className={inputClass}
            />
            {invited ? (
              <span className="text-sm text-ink-muted" data-testid="invite-phone-hint">
                {t('inviteHint', { lastDigits: invited.phoneE164.slice(-2) })}
              </span>
            ) : null}
          </label>
          <Button type="submit" size="full">
            {t('sendCode')}
          </Button>
        </form>
      )}
    </LoginFrame>
  );
}

/** The same sign-in with the code sent by email (`RSWIM_LOGIN_CODE=email`, while SMS waits on the provider). */
async function EmailCodeLogin({
  email,
  error,
  join,
  next,
}: {
  email?: string;
  error?: string;
  join?: string;
  next?: string;
}) {
  const t = await getTranslations('login');
  const joinField = (
    <>
      {join ? <input type="hidden" name="join" value={join} /> : null}
      {next ? <input type="hidden" name="next" value={next} /> : null}
    </>
  );
  return (
    <LoginFrame title={t('emailTitle')} error={error}>
      {email ? (
        <form
          action={verifyEmailCode}
          className="flex flex-col gap-3"
          data-testid="email-code-verify"
        >
          <p className="text-sm text-ink-muted">{t('codeSentEmail', { email })}</p>
          <input type="hidden" name="email" value={email} />
          {joinField}
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t('code')}</span>
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6,8}"
              maxLength={8}
              dir="ltr"
              required
              className={`${inputClass} text-center text-2xl tracking-[0.5em]`}
            />
          </label>
          <Button type="submit" size="full">
            {t('verify')}
          </Button>
        </form>
      ) : null}
      {email ? (
        // No email, or an old one: a new code, which replaces the one before it.
        <form action={sendEmailCode} className="mt-3" data-testid="email-code-resend">
          <input type="hidden" name="email" value={email} />
          {joinField}
          <Button type="submit" variant="secondary" size="full">
            {t('resendEmail')}
          </Button>
        </form>
      ) : (
        <form action={sendEmailCode} className="flex flex-col gap-3" data-testid="email-code-send">
          {joinField}
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t('emailLabel')}</span>
            <input
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="name@example.com"
              dir="ltr"
              required
              className={inputClass}
            />
          </label>
          <Button type="submit" size="full">
            {t('sendCode')}
          </Button>
        </form>
      )}
    </LoginFrame>
  );
}
