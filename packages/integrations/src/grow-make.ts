/**
 * Grow through Make: for a business whose Grow account has no API codes (Grow hands `userId` and `pageCode` out only
 * through its support). Grow's own app for Make signs in to the business's existing Grow account with its business
 * number, phone and an SMS code, and can open payment links there. The business imports our Make template
 * (`apps/web/public/make/grow-aqua.blueprint.json`): a webhook that receives our request, Grow's "Create Payment
 * Link" in the business's own account, and a webhook response with the link. The owner pastes that webhook's address
 * here; it is sealed like any key, because whoever holds it can open links in the business's Grow.
 *
 * - A checkout asks Make for a one-time link for its sum (card; Bit when the business's Grow offers it on the page).
 *   Standing orders are not offered: Make cannot charge a saved card or change a direct debit's sum.
 * - Grow posts the link's result straight to our keyed notify address (Grow's payment-link callback: `data[statusCode]`
 *   2 is paid). We cannot ask Grow about it (no API codes), so this callback is trusted by its address alone: the key
 *   in the path (derived from the connection's sealed secret) and our checkout id in its query (`?ref=`), with the
 *   paid sum checked against the checkout by the billing intake. The link's process id must agree with the custom
 *   field Grow echoes, when Grow echoes it.
 * - Refunds are made in Grow, which issues the credit document.
 *
 * `docs/payments/GROW-MAKE.md` lists what the owner's first ₪1 payment settles.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  CheckoutRequest,
  CheckoutSession,
  GatewayCredentials,
  GatewayEvent,
  PaymentGateway,
} from './gateways';
import { growAgorot, growCallbackFields, growFullName, growPhone, growSum } from './grow-gateway';
import type { ChargeResult, PaymentLinkRequest, ProviderContext } from './index';
import { NOTIFY_QUERY_HEADER } from './morning-gateway';

/** A Make webhook address (any of Make's zones): https://hook.<zone>.make.com/<token>. */
export const MAKE_HOOK_URL = /^https:\/\/hook\.[a-z0-9]{2,10}\.make\.com\/[A-Za-z0-9]{16,64}$/;

/** Grow's payment-link status code for a paid link. */
export const GROW_LINK_PAID = 2;

export class GrowMakeError extends Error {
  constructor(
    readonly step: string,
    readonly code: string,
    message: string,
    /** A network or HTTP failure, which is worth retrying (a refusal is not). */
    readonly transient = false,
  ) {
    super(`grow-make ${step}: ${message}`);
  }
}

export interface GrowMakeOptions {
  fetch?: typeof fetch;
  /** Make answers a webhook within its scenario's run: give it time. */
  timeoutMs?: number;
}

/** What the template's webhook response sends back (field names as Grow's module gives them, or ours). */
const MakeAnswer = z
  .object({
    url: z.string().optional(),
    processId: z.union([z.string(), z.number()]).optional(),
    paymentLinkProcessId: z.union([z.string(), z.number()]).optional(),
    error: z.string().optional(),
  })
  .passthrough();

const linkUrl = (u: unknown) =>
  typeof u === 'string' && /^https:\/\/[a-z0-9.-]*grow\.(link|business)\//i.test(u.trim())
    ? u.trim()
    : null;

const uniqueId = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 32);

export class GrowMakeGateway implements PaymentGateway {
  readonly kind = 'grow_make' as const;
  private readonly hookUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(creds: GatewayCredentials, opts: GrowMakeOptions = {}) {
    const url = creds.makeUrl ?? '';
    if (!MAKE_HOOK_URL.test(url))
      throw new GrowMakeError('credentials', 'bad_url', 'not a Make hook');
    this.hookUrl = url;
    this.fetchFn = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 40_000;
  }

  /** One call to the business's scenario: the link, or a refusal. */
  private async ask(body: Record<string, string | number>): Promise<{ url: string; id: string }> {
    let res: Response;
    try {
      res = await this.fetchFn(this.hookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new GrowMakeError('make', 'unreachable', 'no answer', true);
    }
    const text = await res.text();
    // Make answers 410 for a deleted hook and 400 "Scenario failed to complete" / "There is no scenario listening".
    if (res.status === 404 || res.status === 410)
      throw new GrowMakeError('make', 'hook_gone', `http ${res.status}`);
    if (!res.ok)
      throw new GrowMakeError('make', 'scenario_failed', `http ${res.status}`, res.status >= 500);
    if (/^accepted$/i.test(text.trim()))
      // The scenario has no webhook response, or is off and only queued the call.
      throw new GrowMakeError('make', 'no_response', 'scenario did not answer');
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    const a = MakeAnswer.safeParse(json);
    const url = a.success ? linkUrl(a.data.url) : null;
    if (!a.success || !url)
      throw new GrowMakeError(
        'make',
        a.success && a.data.error ? 'grow_refused' : 'no_link',
        'no link',
      );
    const id = String(a.data.paymentLinkProcessId ?? a.data.processId ?? '').trim();
    return { url, id: /^\d{1,20}$/.test(id) ? id : uniqueId(url) };
  }

  /**
   * A ₪1 link nobody is sent to (Grow has no harmless call, as with the API): Make answering with a link means the
   * hook, the scenario and the Grow connection inside it all work.
   */
  async testConnection(): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      await this.ask({
        title: 'בדיקת חיבור',
        sum: 1,
        fullName: 'בדיקת חיבור',
        phone: '0500000000',
        email: '',
        reference: '00000000-0000-4000-8000-000000000000',
        method: 'card',
        notifyUrl: '',
        successUrl: '',
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof GrowMakeError ? `make_${e.code}` : 'make_error' };
    }
  }

  async createCheckout(_ctx: ProviderContext, req: CheckoutRequest): Promise<CheckoutSession> {
    if (req.method === 'standing_order')
      throw new GrowMakeError('link', 'method_not_offered', 'standing order');
    if (req.amount <= 0) throw new GrowMakeError('link', 'zero_amount', 'nothing to charge');
    // Without a mobile we know (the owner's test payment, a payer with no phone) the page is opened empty and the
    // payer fills in name and phone on Grow's page: Grow refuses a half-valid pair but accepts empty fields.
    const phone = growPhone(req.customer.phoneE164);
    const notify = new URL(req.notifyUrl);
    notify.searchParams.set('ref', req.reference);
    const link = await this.ask({
      title: plain(req.description).slice(0, 100) || 'תשלום',
      sum: growSum(req.amount),
      fullName: phone ? growFullName(req.customer.name) : '',
      phone: phone ?? '',
      email: phone ? (req.customer.email ?? '') : '',
      reference: req.reference,
      method: req.method,
      notifyUrl: notify.toString(),
      successUrl: req.successUrl,
    });
    return { redirectUrl: link.url, externalId: `grow_make:${link.id}` };
  }

  /**
   * Grow's payment-link callback, trusted by its keyed address (checked by the route before this runs) and our
   * checkout id in its query. Only a paid link (status code 2) with a transaction becomes an event; its transaction is
   * the event id, so a redelivery settles nothing twice.
   */
  async readWebhook(rawBody: string, headers: Headers): Promise<GatewayEvent | null> {
    const reference = new URLSearchParams(headers.get(NOTIFY_QUERY_HEADER) ?? '').get('ref');
    if (!reference || !z.uuid().safeParse(reference).success) return null;
    const f = await growCallbackFields(rawBody, headers);
    if (f.cField1 && f.cField1 !== reference) return null;
    if (Number(f.statusCode) !== GROW_LINK_PAID) return null;
    const transactionId = (f.transactionId ?? '').trim();
    const transactionToken = (f.transactionToken ?? '').trim();
    if (!/^\d{1,20}$/.test(transactionId) || !/^[A-Za-z0-9]{8,100}$/.test(transactionToken))
      return null;
    const sum = Number(f.sum);
    if (!Number.isFinite(sum) || sum <= 0) return null;
    return {
      eventId: `grow:${transactionId}`,
      type: 'checkout.paid',
      reference,
      externalPaymentId: `${transactionId}:${transactionToken}`,
      // The connection offers card only (Grow's page may offer Bit too; it settles the same checkout).
      method: 'card',
      amountAgorot: growAgorot(sum),
      occurredAt: new Date().toISOString(),
    };
  }

  /** No saved card through Make: nothing is charged. */
  async chargeStandingOrder(ctx: ProviderContext): Promise<ChargeResult> {
    return {
      externalPaymentId: `grow_make:none:${uniqueId(ctx.idempotencyKey)}`,
      status: 'failed',
      failureReason: 'grow_make_no_standing_orders',
    };
  }

  async createPaymentLink(_ctx: ProviderContext, _req: PaymentLinkRequest): Promise<never> {
    throw new GrowMakeError('link', 'use_checkout', 'use a checkout');
  }

  async createStandingOrder(): Promise<never> {
    throw new GrowMakeError('standing_order', 'method_not_offered', 'standing order');
  }

  async cancelStandingOrder(): Promise<void> {}

  /** Refunds are made in Grow, which issues the credit document. */
  async refund(): Promise<never> {
    throw new GrowMakeError('refund', 'refund_in_grow', 'refund in Grow');
  }
}

/** Grow's page shows the title: no markup, no line breaks. */
function plain(s: string): string {
  return s
    .replace(/[<>\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
