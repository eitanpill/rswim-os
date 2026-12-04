/**
 * The cross-tenant edges of checkouts (ADR-0005), like the Grow webhook intake: finding a checkout's business from the
 * token a signed-out customer holds, and a processor callback's business from its connection. Everything after that
 * runs in the business's own RLS scope.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import {
  TEST_CHECKOUT_AGOROT,
  type CheckoutMethod,
  type PaymentWebhookOutcome,
} from '@rswim/contracts';
import { and, desc, eq, lt, schema, type Db, type Tx } from '@rswim/db';
import { asPlatform, withOrg } from '@rswim/db/service';
import { DomainError } from '@rswim/domain-core';
import {
  redactWebhookBody,
  SANDBOX_SIGNATURE_HEADER,
  signSandboxEvent,
  type GatewayEvent,
} from '@rswim/integrations';
import { agorot } from '@rswim/money';
import {
  applyGatewayEvent,
  checkoutPage,
  openCheckout,
  startCheckout,
  TestRef,
  type CheckoutUrls,
  type ModulePaidHook,
  type GatewayEventOutcome,
  type OpenCheckoutInput,
} from './checkout';
import { loadGateway, paymentConnection, type GatewayFactory } from './gateway';

const { checkouts, paymentConnections, paymentWebhookLog, webhookEvents } = schema;

/** Finds a checkout's organization from its token (the customer is not signed in): a cross-tenant lookup. */
export async function checkoutByToken(
  db: Db,
  token: string,
): Promise<{ orgId: string; id: string } | null> {
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return null;
  const [row] = await asPlatform(db, (tx) =>
    tx
      .select({ orgId: checkouts.organizationId, id: checkouts.id })
      .from(checkouts)
      .where(eq(checkouts.token, token)),
  );
  return row ?? null;
}

export type IngestOutcome =
  | GatewayEventOutcome
  | 'unknown_connection'
  | 'not_configured'
  | 'rejected'
  | 'bad_key'
  | 'duplicate';

/** How long the owner's callback log keeps a row. */
const WEBHOOK_LOG_DAYS = 30;

/** One row of the owner's callback log (platform plumbing: the intake runs before any business scope). */
async function logWebhook(
  db: Db,
  row: {
    orgId: string;
    connectionId: string;
    outcome: PaymentWebhookOutcome;
    rawBody: string;
    event?: GatewayEvent | null;
  },
) {
  await asPlatform(db, async (tx) => {
    await tx.insert(paymentWebhookLog).values({
      organizationId: row.orgId,
      connectionId: row.connectionId,
      outcome: row.outcome,
      eventId: row.event?.eventId ?? null,
      reference: row.event?.reference ?? null,
      body: redactWebhookBody(row.rawBody),
    });
    await tx
      .delete(paymentWebhookLog)
      .where(
        and(
          eq(paymentWebhookLog.organizationId, row.orgId),
          lt(
            paymentWebhookLog.receivedAt,
            new Date(Date.now() - WEBHOOK_LOG_DAYS * 24 * 60 * 60 * 1000),
          ),
        ),
      );
  });
}

/**
 * A processor callback for one business's connection (/api/webhooks/pay/<connectionId>/<key>). The connection names
 * the business (a cross-tenant lookup) and the key, derived from its sealed webhook secret, must match before the
 * body is read; its gateway verifies the callback with that business's own secrets; the event is stored once by the
 * processor's event id and applied at once in the business's scope, so the customer sees "paid" when they come back.
 * Receipts and messages follow from the outbox as for any payment. Every callback of a known connection lands in the
 * owner's log (`payment_webhook_log`), redacted.
 */
export async function ingestGatewayWebhook(
  db: Db,
  connectionId: string,
  key: string,
  rawBody: string,
  headers: Headers,
  opts: { build: GatewayFactory; onModulePaid?: ModulePaidHook },
): Promise<IngestOutcome> {
  if (!/^[0-9a-f-]{36}$/i.test(connectionId)) return 'unknown_connection';
  const [conn] = await asPlatform(db, (tx) =>
    tx
      .select({ orgId: paymentConnections.organizationId })
      .from(paymentConnections)
      .where(eq(paymentConnections.id, connectionId)),
  );
  if (!conn) return 'unknown_connection';
  const log = (outcome: PaymentWebhookOutcome, event?: GatewayEvent | null) =>
    logWebhook(db, { orgId: conn.orgId, connectionId, outcome, rawBody, event });
  const loaded = await withOrg(db, conn.orgId, (tx) =>
    loadGateway(tx, conn.orgId, { build: opts.build }),
  );
  if (!loaded?.gateway || loaded.connectionId !== connectionId) {
    await log('not_configured');
    return 'not_configured';
  }
  if (!webhookKeyEquals(loaded.urlKey, key)) {
    await log('bad_key');
    return 'bad_key';
  }
  const event = await loaded.gateway.readWebhook(rawBody, headers);
  if (!event) {
    await log('rejected');
    return 'rejected';
  }
  const source = `gateway:${connectionId}`;
  const [stored] = await asPlatform(db, (tx) =>
    tx
      .insert(webhookEvents)
      .values({
        organizationId: conn.orgId,
        provider: source,
        externalId: event.eventId,
        raw: event,
      })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id }),
  );
  if (!stored) {
    await log('duplicate', event);
    return 'duplicate';
  }
  let outcome: GatewayEventOutcome;
  try {
    outcome = await withOrg(db, conn.orgId, (tx) =>
      applyGatewayEvent(tx, { orgId: conn.orgId, userId: null }, event, {
        onModulePaid: opts.onModulePaid,
      }),
    );
  } catch (e) {
    // Forget the event so the processor's retry applies it again (it retries on our error answer).
    await asPlatform(db, (tx) => tx.delete(webhookEvents).where(eq(webhookEvents.id, stored.id)));
    await log('error', event);
    throw e;
  }
  await asPlatform(db, (tx) =>
    tx
      .update(webhookEvents)
      .set({ status: outcome, processedAt: new Date() })
      .where(eq(webhookEvents.id, stored.id)),
  );
  await log(outcome, event);
  return outcome;
}

/** Compares the address's key with the connection's in constant time (both are 32 characters when valid). */
function webhookKeyEquals(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

/** The owner's callback log, newest first (read as the owner: RLS keeps it to the owner of the business). */
export async function paymentWebhookLogFor(tx: Tx, limit = 50) {
  return tx
    .select({
      id: paymentWebhookLog.id,
      receivedAt: paymentWebhookLog.receivedAt,
      outcome: paymentWebhookLog.outcome,
      eventId: paymentWebhookLog.eventId,
      reference: paymentWebhookLog.reference,
      body: paymentWebhookLog.body,
    })
    .from(paymentWebhookLog)
    .orderBy(desc(paymentWebhookLog.receivedAt))
    .limit(limit);
}

// ─── The signed-out payment page and one-click payments, each in the business's own scope ─────────────────────

/** The payment page's view for a token, read as the business's system role. */
export async function checkoutForToken(db: Db, token: string) {
  const found = await checkoutByToken(db, token);
  if (!found) return null;
  const view = await withOrg(db, found.orgId, (tx) => checkoutPage(tx, found.id));
  return view ? { ...found, view } : null;
}

/** The customer tapped a way to pay on the page: open the processor's page for it and return where to go. */
export async function startCheckoutForToken(
  db: Db,
  token: string,
  method: CheckoutMethod,
  opts: { build: GatewayFactory; urls: (connectionId: string, urlKey: string) => CheckoutUrls },
): Promise<string> {
  const found = await checkoutByToken(db, token);
  if (!found) throw new DomainError('payments.errors.notOpen');
  return withOrg(db, found.orgId, async (tx) => {
    const loaded = await loadGateway(tx, found.orgId, { build: opts.build });
    if (!loaded?.gateway) throw new DomainError('payments.errors.notConnected');
    return startCheckout(
      tx,
      { orgId: found.orgId, userId: null },
      loaded.gateway,
      found.id,
      method,
      opts.urls(loaded.connectionId, loaded.urlKey),
    );
  });
}

/** The connected processor's methods, or null (for the family's and the diver's pay buttons). */
export async function paymentsOfferFor(db: Db, orgId: string): Promise<CheckoutMethod[] | null> {
  const conn = await withOrg(db, orgId, (tx) => paymentConnection(tx));
  // In test mode customers see no pay buttons: only the owner's test payments go through.
  return conn?.status === 'connected' && !conn.testMode ? conn.methods : null;
}

/**
 * One click from the app: opens a checkout for what the signed-in customer is paying (checked by the caller, as
 * them) and returns the processor's page for the method they tapped. The customer is recorded as the actor.
 */
export async function payNowAs(
  db: Db,
  p: { orgId: string; userId: string },
  input: OpenCheckoutInput,
  method: CheckoutMethod,
  opts: {
    build: GatewayFactory;
    urls: (token: string, connectionId: string, urlKey: string) => CheckoutUrls;
  },
): Promise<string> {
  return withOrg(
    db,
    p.orgId,
    async (tx) => {
      const loaded = await loadGateway(tx, p.orgId, { build: opts.build });
      if (!loaded?.gateway) throw new DomainError('payments.errors.notConnected');
      const c = await openCheckout(tx, p, input);
      return startCheckout(
        tx,
        p,
        loaded.gateway,
        c.id,
        method,
        opts.urls(c.token, loaded.connectionId, loaded.urlKey),
      );
    },
    { actorId: p.userId },
  );
}

/**
 * The owner gives the ₪1 test payment back, through the processor (the caller has checked she is the owner). A
 * processor whose refunds are made in its own system (SUMIT, Tranzila) or that refuses answers `manual`, and the
 * screen tells her to refund it there. Refunding twice is refused.
 */
export async function refundTestPaymentAs(
  db: Db,
  p: { orgId: string; userId: string },
  checkoutId: string,
  opts: { build: GatewayFactory },
): Promise<'refunded' | 'manual'> {
  return withOrg(
    db,
    p.orgId,
    async (tx) => {
      const [c] = await tx
        .select({
          id: checkouts.id,
          purpose: checkouts.purpose,
          status: checkouts.status,
          ref: checkouts.ref,
        })
        .from(checkouts)
        .where(eq(checkouts.id, checkoutId))
        .for('update');
      const ref = TestRef.parse(c?.ref);
      if (
        !c ||
        c.purpose !== 'test' ||
        c.status !== 'paid' ||
        !ref.paidExternalId ||
        ref.refundedAt
      )
        throw new DomainError('payments.errors.notRefundable');
      const loaded = await loadGateway(tx, p.orgId, { build: opts.build });
      if (!loaded?.gateway) throw new DomainError('payments.errors.notConnected');
      let next: TestRef;
      let outcome: 'refunded' | 'manual';
      try {
        const r = await loaded.gateway.refund(
          { organizationId: p.orgId, idempotencyKey: `test-refund:${c.id}` },
          { externalPaymentId: ref.paidExternalId, amount: agorot(TEST_CHECKOUT_AGOROT) },
        );
        next = { ...ref, refundedAt: new Date().toISOString(), refundId: r.externalRefundId };
        outcome = 'refunded';
      } catch (e) {
        next = {
          ...ref,
          refundError: e instanceof Error ? e.message.slice(0, 200) : 'refund failed',
        };
        outcome = 'manual';
      }
      await tx.update(checkouts).set({ ref: next }).where(eq(checkouts.id, c.id));
      return outcome;
    },
    { actorId: p.userId },
  );
}

/**
 * The demo processor's hosted page answered (sandboxed processes only; the caller checks). It signs its callback
 * with the business's webhook secret and sends it through the same intake a real processor's callback goes through.
 */
export async function answerSandboxCheckout(
  db: Db,
  token: string,
  method: CheckoutMethod,
  approve: boolean,
  opts: { build: GatewayFactory; onModulePaid?: ModulePaidHook },
): Promise<IngestOutcome | 'not_open'> {
  const found = await checkoutByToken(db, token);
  if (!found) return 'not_open';
  let secret = '';
  const opened = await withOrg(db, found.orgId, async (tx) => ({
    page: await checkoutPage(tx, found.id),
    loaded: await loadGateway(tx, found.orgId, {
      build: (kind, creds, o) => {
        secret = o.webhookSecret;
        return opts.build(kind, creds, o);
      },
    }),
  }));
  if (!opened.page || opened.page.status !== 'open') return 'not_open';
  if (!opened.loaded?.gateway) return 'not_configured';
  const event: GatewayEvent = {
    eventId: `sbx_evt_${randomUUID()}`,
    type: approve ? 'checkout.paid' : 'checkout.failed',
    reference: found.id,
    externalPaymentId: `sbx_pay_${randomUUID().slice(0, 12)}`,
    method,
    amountAgorot: opened.page.amount,
    ...(approve && method === 'standing_order'
      ? { mandate: { mandateId: `sbx_tok_${randomUUID().slice(0, 12)}`, cardLast4: '4242' } }
      : {}),
    ...(approve ? {} : { failureReason: method === 'bit' ? 'bit_declined' : 'card_declined' }),
    occurredAt: new Date().toISOString(),
  };
  const raw = JSON.stringify(event);
  return ingestGatewayWebhook(
    db,
    opened.loaded.connectionId,
    opened.loaded.urlKey,
    raw,
    new Headers({ [SANDBOX_SIGNATURE_HEADER]: signSandboxEvent(raw, secret) }),
    opts,
  );
}
