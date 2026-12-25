import { getFormatter, getTranslations } from 'next-intl/server';
import { metaTemplateOverview, whatsappConnection } from '@rswim/domain-comms';
import { Badge, Card, CardTitle } from '@rswim/ui';
import { AutoRefresh } from '@/components/auto-refresh';
import { ActionButton, ActionForm, Field, SubmitButton } from '@/components/form';
import { withSession } from '@/lib/db';
import { enumLabel } from '@/lib/options';
import { signupButton } from '@/lib/meta-signup';
import { requestOrigin } from '@/lib/payments';
import {
  checkWhatsAppAction,
  connectWhatsAppAction,
  disconnectWhatsAppAction,
  registerWhatsAppAction,
  signupWhatsAppAction,
  submitMetaTemplatesAction,
  testWhatsAppAction,
} from './actions';
import { GhlBridgeSection } from './ghl-bridge';
import { metaErrorKey } from './meta-error';
import { WhatsAppSignupButton } from './signup-button';
import { SIGNUP_LABELS, type SignupLabels } from './signup-labels';

const quality = (q: string | null) =>
  q === 'GREEN' || q === 'YELLOW' || q === 'RED' ? q : ('NA' as const);

/**
 * The business's own WhatsApp number on Meta's Cloud API (WhatsApp track W5 and W10), for a swim school and for a
 * freediving club. The owner enters what WhatsApp Manager shows and takes the three going-live steps; anyone else in
 * the office sees whether it is connected. `header` is the surface's own page head.
 */
export async function WhatsAppConnection({
  owner,
  header,
  ghlHref,
}: {
  owner: boolean;
  header: React.ReactNode;
  /** The surface's GHL connection page (WhatsApp through GHL starts from a connected sub-account). */
  ghlHref: string;
}) {
  const t = await getTranslations('whatsapp');
  const format = await getFormatter();
  const botHref = ghlHref.startsWith('/dive') ? '/dive/bot' : '/admin/bot';
  const { connection, templates } = await withSession(async (tx, ctx) => {
    const connection = await whatsappConnection(tx);
    return {
      connection,
      templates: connection?.status === 'connected' ? await metaTemplateOverview(tx, ctx) : [],
    };
  });
  const origin = await requestOrigin();
  const connected = connection?.status === 'connected';
  const signup = signupButton();
  const bySignup = connection?.source === 'signup';
  // A number connected with the button is being set up by the worker until it is onboarded or Meta refused a step.
  const settingUp = connected && bySignup && !connection.onboardedAt && !connection.checkError;
  const label = await enumLabel();
  const count = (state: string) => templates.filter((r) => r.state === state).length;
  const attention = templates.filter(
    (r) =>
      r.state === 'rejected' ||
      r.state === 'edge_variable' ||
      r.state === 'too_long' ||
      (r.state === 'not_sent' && r.metaError !== null),
  );
  if (!owner)
    return (
      <>
        {header}
        <p className="text-ink-muted" data-testid="whatsapp-owner-only">
          {connected ? t('officeConnected', { phone: connection.displayPhone }) : t('ownerOnly')}
        </p>
        <GhlBridgeSection owner={false} ghlHref={ghlHref} botHref={botHref} />
      </>
    );
  return (
    <>
      {header}
      <div className="flex flex-col gap-4">
        <GhlBridgeSection owner ghlHref={ghlHref} botHref={botHref} />
        <h2 className="mt-2 text-lg font-semibold">{t('metaTitle')}</h2>
        {signup && !connected ? (
          <Card data-testid="whatsapp-signup-card">
            <CardTitle>{t('signup.title')}</CardTitle>
            <p className="mb-3 text-sm text-ink-muted">{t('signup.hint')}</p>
            <WhatsAppSignupButton
              config={signup}
              action={signupWhatsAppAction}
              labels={
                Object.fromEntries(SIGNUP_LABELS.map((k) => [k, t(`signup.${k}`)])) as SignupLabels
              }
            />
          </Card>
        ) : null}
        {settingUp ? (
          <p
            className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-ink"
            data-testid="whatsapp-setting-up"
          >
            {t('signup.settingUp')}
            <AutoRefresh />
          </p>
        ) : null}
        {connected && bySignup && connection.onboardedAt ? (
          <p
            className="rounded-xl bg-ok/10 px-3 py-2 text-sm text-ok-ink"
            data-testid="whatsapp-signup-ready"
          >
            {t('signup.ready')}{' '}
            <a href={botHref} className="font-semibold underline">
              {t('signup.toBot')}
            </a>
          </p>
        ) : null}
        {connection ? (
          <Card data-testid="whatsapp-status" data-status={connection.status}>
            <CardTitle
              aside={
                <Badge tone={connected ? 'ok' : 'neutral'}>
                  {t(`status.${connection.status}`)}
                </Badge>
              }
            >
              <span dir="ltr">
                {connection.displayPhone || connection.verifiedName || t('signup.newNumber')}
              </span>
            </CardTitle>
            {connection.lastError ? (
              <div
                className="mb-3 rounded-xl bg-warn/10 px-3 py-2 text-sm"
                data-testid="whatsapp-error"
              >
                {t('lastError')} {t(`metaError.${metaErrorKey(connection.lastError)}`)}
                <details className="mt-1 text-xs text-ink-muted">
                  <summary className="cursor-pointer">{t('metaError.details')}</summary>
                  <span dir="ltr" className="break-all">
                    {connection.lastError}
                  </span>
                </details>
              </div>
            ) : null}
            <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {bySignup ? (
                <>
                  <dt className="text-ink-muted">{t('signup.how')}</dt>
                  <dd data-testid="whatsapp-source">
                    {connection.coexistence ? t('signup.viaCoexistence') : t('signup.viaButton')}
                  </dd>
                </>
              ) : (
                <>
                  <dt className="text-ink-muted">{t('webhookUrl')}</dt>
                  <dd
                    dir="ltr"
                    className="break-all rounded-lg bg-surface px-2 py-1 font-mono text-xs"
                    data-testid="whatsapp-webhook"
                  >
                    {`${origin}/api/webhooks/whatsapp/${connection.id}`}
                  </dd>
                </>
              )}
              {connection.verifyToken && !bySignup ? (
                <>
                  <dt className="text-ink-muted">{t('verifyToken')}</dt>
                  <dd
                    dir="ltr"
                    className="break-all rounded-lg bg-surface px-2 py-1 font-mono text-xs"
                    data-testid="whatsapp-verify-token"
                  >
                    {connection.verifyToken}
                  </dd>
                </>
              ) : null}
              <dt className="text-ink-muted">{t('phoneNumberId')}</dt>
              <dd dir="ltr" className="text-end font-mono">
                {connection.phoneNumberId}
              </dd>
              <dt className="text-ink-muted">{t('lastInbound')}</dt>
              <dd data-testid="whatsapp-last-inbound">
                {connection.lastInboundAt
                  ? format.dateTime(connection.lastInboundAt, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })
                  : t('noInboundYet')}
              </dd>
            </dl>
            {connected ? (
              <ActionButton
                action={disconnectWhatsAppAction}
                variant="ghost"
                confirm={t('disconnectConfirm')}
              >
                {t('disconnect')}
              </ActionButton>
            ) : null}
          </Card>
        ) : (
          <Card data-testid="whatsapp-empty">
            <CardTitle>{t('emptyTitle')}</CardTitle>
            <p className="text-sm text-ink-muted">{t('emptyHint')}</p>
          </Card>
        )}

        {connected ? (
          <Card data-testid="whatsapp-live">
            <CardTitle>{t('live.title')}</CardTitle>
            <ol className="flex flex-col gap-5">
              <li data-testid="whatsapp-check" data-ok={connection.subscribedAt ? 'yes' : 'no'}>
                <p className="font-semibold">{t('live.check')}</p>
                <p className="mb-2 text-sm text-ink-muted">{t('live.checkHint')}</p>
                {connection.checkedAt ? (
                  connection.checkError ? (
                    <p className="mb-2 rounded-xl bg-warn/10 px-3 py-2 text-sm">
                      {t('live.checkFailed')} <span dir="ltr">{connection.checkError}</span>
                    </p>
                  ) : (
                    <p className="mb-2 rounded-xl bg-ok/10 px-3 py-2 text-sm">
                      {t('live.checkOk', {
                        name: connection.verifiedName ?? connection.displayPhone,
                        quality: t(`live.quality.${quality(connection.quality)}`),
                      })}
                    </p>
                  )
                ) : (
                  <p className="mb-2 text-sm text-ink-muted" data-testid="whatsapp-check-pending">
                    {t('live.checkPending')}
                    <AutoRefresh />
                  </p>
                )}
                <ActionButton
                  action={checkWhatsAppAction}
                  variant="secondary"
                  data-testid="whatsapp-check-run"
                  showSuccess
                >
                  {t('live.checkRun')}
                </ActionButton>
                {bySignup ? null : (
                  <details className="mt-3 text-sm" data-testid="whatsapp-register">
                    <summary className="cursor-pointer font-semibold">{t('live.register')}</summary>
                    <p className="my-2 text-ink-muted">{t('live.registerHint')}</p>
                    <ActionForm
                      action={registerWhatsAppAction}
                      resetOnSuccess
                      testId="whatsapp-register-form"
                    >
                      <Field
                        name="pin"
                        label={t('live.registerPin')}
                        hint={t('live.registerPinHint')}
                        type="password"
                        dir="ltr"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={6}
                        required
                      />
                      <div>
                        <SubmitButton variant="secondary">{t('live.registerRun')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </details>
                )}
              </li>
              <li data-testid="whatsapp-templates">
                <p className="font-semibold">{t('live.templates')}</p>
                <p className="mb-2 text-sm text-ink-muted">{t('live.templatesHint')}</p>
                <p className="mb-2 flex flex-wrap gap-2 text-sm">
                  <Badge tone="ok">{t('live.count.approved', { n: count('approved') })}</Badge>
                  <Badge tone="warn">{t('live.count.waiting', { n: count('waiting') })}</Badge>
                  <Badge>{t('live.count.not_sent', { n: count('not_sent') })}</Badge>
                  {count('rejected') > 0 ? (
                    <Badge tone="danger">
                      {t('live.count.rejected', { n: count('rejected') })}
                    </Badge>
                  ) : null}
                </p>
                {attention.length > 0 ? (
                  <ul
                    className="mb-2 list-disc ps-5 text-sm"
                    data-testid="whatsapp-template-problems"
                  >
                    {attention.map((r) => (
                      <li key={`${r.key}-${r.locale}`}>
                        {label('templateKey', r.key)} ({r.locale}): {t(`live.problem.${r.state}`)}
                        {r.metaError ? (
                          <span dir="ltr" className="text-ink-muted">
                            {' '}
                            {r.metaError}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <ActionButton
                  action={submitMetaTemplatesAction}
                  variant="secondary"
                  data-testid="whatsapp-templates-run"
                  showSuccess
                >
                  {t('live.templatesRun')}
                </ActionButton>
              </li>
              <li data-testid="whatsapp-test">
                <p className="font-semibold">{t('live.test')}</p>
                <p className="mb-2 text-sm text-ink-muted">{t('live.testHint')}</p>
                <ActionForm action={testWhatsAppAction} resetOnSuccess testId="whatsapp-test-form">
                  <Field
                    name="phone"
                    label={t('live.testPhone')}
                    dir="ltr"
                    inputMode="tel"
                    required
                  />
                  <div>
                    <SubmitButton variant="secondary">{t('live.testRun')}</SubmitButton>
                  </div>
                </ActionForm>
              </li>
            </ol>
          </Card>
        ) : null}

        <Card data-testid="whatsapp-connect">
          <CardTitle>
            {signup ? t('signup.manualTitle') : connection ? t('replace') : t('connect')}
          </CardTitle>
          {signup ? <p className="mb-2 text-sm text-ink-muted">{t('signup.manualHint')}</p> : null}
          <ActionForm action={connectWhatsAppAction} testId="whatsapp-form">
            <Field
              name="displayPhone"
              label={t('displayPhone')}
              dir="ltr"
              autoComplete="off"
              required
              defaultValue={connection?.displayPhone ?? ''}
            />
            <Field
              name="phoneNumberId"
              label={t('phoneNumberId')}
              hint={t('phoneNumberIdHint')}
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              required
              defaultValue={connection?.phoneNumberId ?? ''}
            />
            <Field
              name="businessAccountId"
              label={t('businessAccountId')}
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              required
              defaultValue={connection?.businessAccountId ?? ''}
            />
            <Field
              name="accessToken"
              label={t('accessToken')}
              hint={t('secretHint')}
              type="password"
              dir="ltr"
              autoComplete="off"
              required
            />
            <Field
              name="appSecret"
              label={t('appSecret')}
              hint={t('secretHint')}
              type="password"
              dir="ltr"
              autoComplete="off"
              required
            />
            <div>
              <SubmitButton data-testid="whatsapp-save">{t('save')}</SubmitButton>
            </div>
          </ActionForm>
        </Card>

        <Card>
          <CardTitle>{t('howTitle')}</CardTitle>
          <ol className="list-decimal ps-5 text-sm text-ink-muted">
            {(['how1', 'how2', 'how3', 'how4', 'how5'] as const).map((k) => (
              <li key={k}>{t(k)}</li>
            ))}
          </ol>
        </Card>
      </div>
    </>
  );
}
