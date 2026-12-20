import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { ghlBridge, ghlBridgeHookPath } from '@rswim/domain-comms';
import { Badge, buttonVariants, Card, CardTitle } from '@rswim/ui';
import { AutoRefresh } from '@/components/auto-refresh';
import { ActionButton } from '@/components/form';
import { withSession } from '@/lib/db';
import { requestOrigin } from '@/lib/payments';
import { checkGhlBridgeAction, ghlWhatsAppAction } from './ghl-actions';

const STEPS = ['step4', 'step5', 'step6'] as const;

/**
 * WhatsApp through the business's own GHL sub-account (the GHL bridge), for a swim school and a freediving club. The
 * sub-account itself is connected on the GHL page (`ghlHref`); here the owner, whose number is already connected to
 * WhatsApp inside GHL, turns WhatsApp through it on, copies the hook into one GHL workflow, watches the bots suggest and
 * then, on the bot screen, lets them answer alone. The office sees whether it is on.
 */
export async function GhlBridgeSection({
  owner,
  ghlHref,
  botHref,
}: {
  owner: boolean;
  ghlHref: string;
  /** The bot screen, where the one switch (suggests only / answers alone) lives. */
  botHref: string;
}) {
  const t = await getTranslations('ghlBridge');
  const format = await getFormatter();
  const bridge = await withSession((tx) => ghlBridge(tx));
  const linked = bridge?.status === 'connected';
  const connected = linked && bridge.whatsapp;
  const when = (d: Date | null) =>
    d ? format.dateTime(d, { dateStyle: 'short', timeStyle: 'short' }) : null;
  if (!owner)
    return connected ? (
      <p className="text-ink-muted" data-testid="ghl-bridge-office">
        {t('officeConnected', { mode: t(`mode.${bridge.mode}`) })}
      </p>
    ) : null;
  const origin = await requestOrigin();
  const checked = linked && bridge.checkedAt !== null && bridge.checkError === null;
  return (
    <Card
      data-testid="ghl-bridge"
      data-status={connected ? 'connected' : linked ? 'linked' : 'none'}
      data-mode={connected ? bridge.mode : undefined}
    >
      <CardTitle
        aside={
          connected ? (
            <Badge tone={bridge.mode === 'live' ? 'ok' : 'warn'}>{t(`mode.${bridge.mode}`)}</Badge>
          ) : (
            <Badge tone="neutral">{t('notConnected')}</Badge>
          )
        }
      >
        {t('title')}
      </CardTitle>
      <p className="mb-3 text-sm text-ink-muted">{t('intro')}</p>

      {connected ? (
        <div className="mb-4 flex flex-col gap-3">
          {bridge.checkedAt === null ? (
            <p className="text-sm text-ink-muted" data-testid="ghl-bridge-check-pending">
              {t('checkPending')}
              <AutoRefresh />
            </p>
          ) : bridge.checkError ? (
            <p
              className="rounded-xl bg-warn/10 px-3 py-2 text-sm"
              data-testid="ghl-bridge-check-failed"
            >
              {t('checkFailed')} <span dir="ltr">{bridge.checkError}</span>
            </p>
          ) : (
            <p className="rounded-xl bg-ok/10 px-3 py-2 text-sm" data-testid="ghl-bridge-check-ok">
              {t('checkOk', { name: bridge.locationName ?? bridge.locationId })}
            </p>
          )}
          {bridge.templateLinks && bridge.templateLinks.missing.length > 0 ? (
            <details
              className="rounded-xl bg-surface px-3 py-2 text-sm"
              data-testid="ghl-bridge-templates-missing"
              data-count={bridge.templateLinks.missing.length}
            >
              <summary className="cursor-pointer">
                {t('templatesMissing', { n: bridge.templateLinks.missing.length })}
              </summary>
              <ul dir="ltr" className="mt-2 font-mono text-xs text-ink-muted">
                {bridge.templateLinks.missing.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </details>
          ) : null}
          {bridge.lastError ? (
            <p className="rounded-xl bg-warn/10 px-3 py-2 text-sm" data-testid="ghl-bridge-error">
              {t('lastError')} <span dir="ltr">{bridge.lastError}</span>
            </p>
          ) : null}
          {bridge.foreignReplies > 0 ? (
            <p
              className="rounded-xl bg-warn/10 px-3 py-2 text-sm"
              data-testid="ghl-bridge-foreign"
              data-count={bridge.foreignReplies}
            >
              {t(bridge.mode === 'live' ? 'foreignLive' : 'foreignShadow', {
                n: bridge.foreignReplies,
                at: when(bridge.lastForeignAt) ?? '',
              })}
            </p>
          ) : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            {bridge.hookToken ? (
              <>
                <dt className="text-ink-muted">{t('hookUrl')}</dt>
                <dd
                  dir="ltr"
                  className="break-all rounded-lg bg-surface px-2 py-1 font-mono text-xs"
                  data-testid="ghl-bridge-hook"
                >
                  {`${origin}${ghlBridgeHookPath({ id: bridge.id, hookToken: bridge.hookToken })}`}
                </dd>
              </>
            ) : null}
            <dt className="text-ink-muted">{t('locationId')}</dt>
            <dd dir="ltr" className="text-end font-mono">
              {bridge.locationId}
            </dd>
            <dt className="text-ink-muted">{t('lastInbound')}</dt>
            <dd data-testid="ghl-bridge-last-inbound">
              {when(bridge.lastInboundAt) ?? t('noInboundYet')}
            </dd>
          </dl>
          <p className="text-sm text-ink-muted">{t('hookHint')}</p>
          <div className="flex flex-wrap gap-2">
            <ActionButton
              action={checkGhlBridgeAction}
              variant="secondary"
              data-testid="ghl-bridge-check"
              showSuccess
            >
              {t('check')}
            </ActionButton>
            <Link
              href={botHref}
              className={buttonVariants({ variant: 'secondary' })}
              data-testid="ghl-bridge-to-bot"
            >
              {t('toBot')}
            </Link>
            <ActionButton
              action={ghlWhatsAppAction}
              fields={{ on: '0' }}
              variant="ghost"
              confirm={t('turnOffConfirm')}
              data-testid="ghl-bridge-off"
            >
              {t('turnOff')}
            </ActionButton>
          </div>
          <p className="text-sm text-ink-muted">
            {t(bridge.mode === 'live' ? 'liveHint' : 'shadowHint')}
          </p>
        </div>
      ) : null}

      {!linked ? (
        <p className="text-sm" data-testid="ghl-bridge-needs-connection">
          {t('needsConnection')}{' '}
          <Link href={ghlHref} className="text-brand-ink underline">
            {t('toConnection')}
          </Link>
        </p>
      ) : !connected ? (
        <div className="flex flex-col gap-2" data-testid="ghl-bridge-off-state">
          <p className="rounded-xl bg-surface px-3 py-2 text-sm">{t('requirement')}</p>
          {checked ? null : <p className="text-sm text-ink-muted">{t('checkFirstHint')}</p>}
          <div>
            <ActionButton
              action={ghlWhatsAppAction}
              fields={{ on: '1' }}
              disabled={!checked}
              confirm={t('turnOnConfirm')}
              data-testid="ghl-bridge-on"
            >
              {t('turnOn')}
            </ActionButton>
          </div>
        </div>
      ) : null}

      <details className="mt-3 text-sm" data-testid="ghl-bridge-how" hidden={!connected}>
        <summary className="cursor-pointer font-semibold">{t('howTitle')}</summary>
        <ol className="mt-2 list-decimal ps-5 text-ink-muted">
          {STEPS.map((k) => (
            <li key={k}>{t(`how.${k}`)}</li>
          ))}
        </ol>
      </details>
    </Card>
  );
}
