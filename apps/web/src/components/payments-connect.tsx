import { getFormatter, getTranslations } from 'next-intl/server';
import { PAYMENT_GATEWAY_KINDS, type PaymentGatewayKind } from '@rswim/contracts';
import type {
  PaymentConnectionView,
  paymentWebhookLogFor,
  testCheckouts,
} from '@rswim/domain-billing';
import { gatewayLive, PAYMENT_GATEWAYS, testModeOnSandbox } from '@rswim/integrations';
import { Badge, buttonVariants, Card, CardTitle } from '@rswim/ui';
import {
  connectPaymentsAction,
  disconnectPaymentsAction,
  paymentMethodsAction,
  refundTestPaymentAction,
  testPaymentAction,
} from '@/app/admin/integrations/payments/actions';
import {
  ActionButton,
  ActionForm,
  CheckboxField,
  CheckboxGroup,
  Field,
  SubmitButton,
} from './form';
import { Modal } from './modal';

/** Our Make template for Grow through Make (a static file the owner imports into her Make account). */
const GROW_MAKE_TEMPLATE = '/make/grow-aqua.blueprint.json';

/** Processors we plan to support but cannot connect yet: shown greyed out as "coming soon". */
const COMING_SOON = ['icount', 'hyp'] as const;

/**
 * The owner connects the business's own processor (the swim school's admin and the dive club's owner screen): the
 * connected processor on top (its masked keys, the ways customers pay, test payments in test mode), then every
 * processor as a card with a window to connect it and a window explaining where its details come from, then the
 * processor's callbacks as they arrived.
 */
export async function PaymentsConnect({
  connection,
  sandbox,
  tests,
  log,
}: {
  connection: PaymentConnectionView | null;
  sandbox: boolean;
  /** The owner's newest test payments (test mode). */
  tests: Awaited<ReturnType<typeof testCheckouts>>;
  /** What the processor's callbacks came to, newest first. */
  log: Awaited<ReturnType<typeof paymentWebhookLogFor>>;
}) {
  const t = await getTranslations('payments');
  const format = await getFormatter();
  const kinds = PAYMENT_GATEWAY_KINDS.filter((k) => k !== 'fake' || sandbox);
  const methodOptions = (methods: readonly string[]) =>
    methods.map((m) => ({ value: m, label: t(`methodName.${m}`) }));
  const tone = { connected: 'ok', failed: 'warn', disconnected: 'neutral' } as const;
  const nameOf = (k: PaymentGatewayKind) =>
    k === 'fake' ? t('demoProcessor') : PAYMENT_GATEWAYS[k].name;

  return (
    <div className="flex flex-col gap-4">
      {connection ? (
        <Card data-testid="payments-status">
          <CardTitle
            aside={
              <span className="flex gap-2">
                {connection.testMode ? (
                  <Badge tone="warn" data-testid="payments-test-mode">
                    {t('testMode')}
                  </Badge>
                ) : null}
                <Badge tone={tone[connection.status as keyof typeof tone] ?? 'neutral'}>
                  {t(`status.${connection.status}`)}
                </Badge>
              </span>
            }
          >
            {nameOf(connection.provider)}
          </CardTitle>
          {connection.testMode ? (
            <p className="mb-3 rounded-xl bg-warn/10 px-3 py-2 text-sm">
              {sandbox || testModeOnSandbox(connection.provider)
                ? t('testModeHint')
                : t('testModeHintReal')}
            </p>
          ) : null}
          {connection.lastCheckError ? (
            <p
              className="mb-3 rounded-xl bg-warn/10 px-3 py-2 text-sm"
              data-testid="payments-error"
            >
              {t.has(`checkError.${connection.lastCheckError}`)
                ? t(`checkError.${connection.lastCheckError}`)
                : t('checkError.other')}
            </p>
          ) : null}
          <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            {Object.entries(connection.credentialHints).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-muted">{t.has(`field.${k}`) ? t(`field.${k}`) : k}</dt>
                <dd dir="ltr" className="text-end font-mono">
                  {v}
                </dd>
              </div>
            ))}
            {connection.lastCheckedAt ? (
              <div className="contents">
                <dt className="text-ink-muted">{t('checkedAt')}</dt>
                <dd>
                  {format.dateTime(connection.lastCheckedAt, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </dd>
              </div>
            ) : null}
          </dl>
          {connection.status === 'connected' ? (
            <>
              <ActionForm action={paymentMethodsAction} className="mb-3">
                <CheckboxGroup
                  name="methods"
                  legend={t('methods')}
                  options={methodOptions(PAYMENT_GATEWAYS[connection.provider].methods)}
                  defaultValues={connection.methods}
                />
                <div>
                  <SubmitButton variant="secondary">{t('saveMethods')}</SubmitButton>
                </div>
              </ActionForm>
              {connection.testMode ? (
                <div className="mb-3 flex flex-col gap-2" data-testid="payments-tests">
                  <ActionButton action={testPaymentAction} variant="secondary">
                    {t('testPayment')}
                  </ActionButton>
                  {tests.length > 0 ? (
                    <ul className="text-sm">
                      {tests.map((c) => (
                        <li
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-3"
                          data-testid="payments-test-row"
                        >
                          <span className="text-ink-muted">
                            {format.dateTime(c.createdAt, {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </span>
                          <span>
                            {c.refunded
                              ? t('testRefunded')
                              : c.status === 'paid'
                                ? t('testPaid')
                                : c.failureReason
                                  ? t('testFailed')
                                  : t('testOpen')}
                            {c.refundManual ? (
                              <span className="block text-xs text-warn-ink">
                                {t('testRefundManual')}
                              </span>
                            ) : null}
                          </span>
                          {c.refundable ? (
                            <ActionButton
                              action={refundTestPaymentAction}
                              fields={{ checkoutId: c.id }}
                              variant="ghost"
                              size="sm"
                              showSuccess
                              data-testid="payments-test-refund"
                            >
                              {t('refundTest')}
                            </ActionButton>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              <ActionButton
                action={disconnectPaymentsAction}
                variant="ghost"
                confirm={t('disconnectConfirm')}
              >
                {t('disconnect')}
              </ActionButton>
            </>
          ) : null}
        </Card>
      ) : (
        <Card data-testid="payments-empty">
          <CardTitle>{t('emptyTitle')}</CardTitle>
          <p className="text-sm text-ink-muted">{t('emptyHint')}</p>
        </Card>
      )}

      <section aria-labelledby="payments-providers" className="flex flex-col gap-3">
        <div>
          <h2 id="payments-providers" className="text-lg font-semibold">
            {connection ? t('replace') : t('connect')}
          </h2>
          <p className="text-sm text-ink-muted">{t('chooseHint')}</p>
        </div>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {kinds.map((k) => {
            const spec = PAYMENT_GATEWAYS[k];
            const mine = connection?.provider === k && connection.status !== 'disconnected';
            const ready = gatewayLive(k) || sandbox;
            return (
              <li key={k}>
                <Card className="flex h-full flex-col gap-3" data-testid={`payments-provider-${k}`}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold">{nameOf(k)}</p>
                    {mine ? (
                      <Badge tone={connection.testMode ? 'warn' : 'ok'}>
                        {connection.testMode ? t('testMode') : t(`status.${connection.status}`)}
                      </Badge>
                    ) : (
                      <Badge>{t('notConnectedTag')}</Badge>
                    )}
                  </div>
                  <p className="text-sm text-ink-muted">{t(`provider.${k}.blurb`)}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {spec.methods.map((m) => (
                      <Badge key={m}>{t(`methodName.${m}`)}</Badge>
                    ))}
                    {testModeOnSandbox(k) ? <Badge tone="ok">{t('hasTestModeTag')}</Badge> : null}
                    {!ready ? <Badge tone="warn">{t('notLiveTag')}</Badge> : null}
                  </div>
                  <div className="mt-auto flex flex-wrap gap-2">
                    <Modal
                      title={t('connectTitle', { name: nameOf(k) })}
                      closeLabel={t('close')}
                      trigger={mine ? t('replaceButton') : t('connectButton')}
                      triggerClassName={buttonVariants({ variant: 'primary', size: 'sm' })}
                      testId={`payments-connect-${k}`}
                    >
                      {!ready ? (
                        <p className="mb-3 rounded-xl bg-warn/10 px-3 py-2 text-sm">
                          {t('notLiveYetTest', { name: nameOf(k) })}
                        </p>
                      ) : null}
                      <ActionForm action={connectPaymentsAction} testId={`payments-form-${k}`}>
                        <input type="hidden" name="provider" value={k} />
                        {spec.fields.map((f) => (
                          <Field
                            key={f.key}
                            name={`cred.${f.key}`}
                            label={t(`field.${f.key}`)}
                            hint={
                              f.optional
                                ? t(`fieldHint.${f.key}`)
                                : f.secret
                                  ? t('secretHint')
                                  : undefined
                            }
                            type={f.secret ? 'password' : 'text'}
                            dir="ltr"
                            autoComplete="off"
                            required={!f.optional}
                          />
                        ))}
                        <CheckboxGroup
                          name="methods"
                          legend={t('methods')}
                          options={methodOptions(spec.methods)}
                          defaultValues={spec.methods}
                        />
                        <CheckboxField
                          name="testMode"
                          label={t('testModeField')}
                          defaultChecked={mine ? connection.testMode : !gatewayLive(k)}
                        />
                        <div>
                          <SubmitButton data-testid={`payments-save-${k}`}>
                            {t('save')}
                          </SubmitButton>
                        </div>
                      </ActionForm>
                    </Modal>
                    {k === 'fake' ? null : (
                      <Modal
                        title={t('guideTitle', { name: nameOf(k) })}
                        closeLabel={t('close')}
                        trigger={t('guideButton')}
                        triggerClassName={buttonVariants({ variant: 'ghost', size: 'sm' })}
                        testId={`payments-guide-${k}`}
                      >
                        <ol className="list-decimal space-y-2 ps-5 text-sm">
                          {(t.raw(`provider.${k}.steps`) as string[]).map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                        {k === 'grow_make' ? (
                          <a
                            href={GROW_MAKE_TEMPLATE}
                            download
                            className={`${buttonVariants({ variant: 'secondary', size: 'sm' })} mt-3`}
                            data-testid="payments-grow-make-template"
                          >
                            {t('growMakeTemplate')}
                          </a>
                        ) : null}
                      </Modal>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
          {COMING_SOON.map((k) => (
            <li key={k}>
              <Card
                className="flex h-full flex-col gap-3 opacity-60"
                data-testid={`payments-provider-${k}`}
                aria-disabled="true"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{t(`soon.${k}.name`)}</p>
                  <Badge>{t('soonTag')}</Badge>
                </div>
                <p className="text-sm text-ink-muted">{t(`soon.${k}.blurb`)}</p>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      {connection ? (
        <Card data-testid="payments-log">
          <CardTitle>{t('logTitle')}</CardTitle>
          {log.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('logEmpty')}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {log.map((l) => (
                <li key={l.id}>
                  <details>
                    <summary className="flex cursor-pointer justify-between gap-3">
                      <span>
                        {t.has(`logOutcome.${l.outcome}`)
                          ? t(`logOutcome.${l.outcome}`)
                          : l.outcome}
                      </span>
                      <span className="text-ink-muted">
                        {format.dateTime(l.receivedAt, {
                          dateStyle: 'short',
                          timeStyle: 'medium',
                        })}
                      </span>
                    </summary>
                    <pre
                      dir="ltr"
                      className="mt-1 max-h-48 overflow-auto rounded-lg bg-surface px-2 py-1 font-mono text-xs break-all whitespace-pre-wrap"
                    >
                      {l.body}
                    </pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      <Card>
        <CardTitle>{t('howTitle')}</CardTitle>
        <ul className="list-disc ps-5 text-sm text-ink-muted">
          {(['how1', 'how2', 'how3', 'how4'] as const).map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
