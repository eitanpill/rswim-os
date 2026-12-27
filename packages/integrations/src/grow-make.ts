/**
 * Grow through Make: for a business whose Grow account has no API codes (Grow hands `userId` and `pageCode` out only
 * through its support). Grow's own app for Make signs in to the business's existing Grow account with its business
 * number, phone and an SMS code, and can open payment links there. The business imports our Make template
 * (`apps/web/public/make/grow-aqua.blueprint.json`): a webhook that receives our request, Grow's "Create Payment
 * Link" in the business's own account, and a webhook response with the link. The owner pastes that webhook's address
 * here; it is sealed like any key, because whoever holds it can open links in the business's Grow.
 *
 * The template's scenario has one webhook and a router on the request's `action`: `link` (the default) opens a
 * one-time payment link, `verify` reads a link's transactions back from Grow, `approve` acknowledges a paid
 * transaction and `refund` refunds one. Each answers with the webhook response.
 *
 * - A checkout asks Make for a one-time link for its sum: card (with Apple Pay and Google Pay) or Bit, each its own
 *   page. Standing orders are not offered: Make cannot charge a saved card, and Grow's standing-order links need the
 *   business's Grow to allow them (Grow refuses with 703 otherwise).
 * - Grow posts the link's result to our keyed notify address with our checkout id in its query (`?ref=`). We do not
 *   trust its fields: we ask Grow, through Make, for that link's transactions and settle only a paid transaction that
 *   Grow reports with our checkout id in its custom field and the same sum (checked again against the checkout by the
 *   billing intake). Then we acknowledge it to Grow (`approveTransaction`), as Grow asks.
 * - The owner's test payment is refunded from the connection screen (`refundTransaction`); other refunds the same way.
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
import {
  customFieldsOf,
  growAgorot,
  growCallbackFields,
  growFullName,
  growInvoiceNotice,
  growInvoiceNotifyUrl,
  growPhone,
  growSum,
} from './grow-gateway';
import type { Agorot } from '@rswim/money';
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

/** Grow's transaction method codes on a payment link's page. */
export const GROW_LINK_METHODS = { card: [1, 13, 14], bit: [6] } as const;

const scalar = z.union([z.string(), z.number()]).transform((v) => String(v).trim());

/** One transaction of a payment link, as Grow's "Get Payment Link Info" reports it. */
const LinkTransaction = z
  .object({
    transactionId: scalar,
    transactionToken: scalar.optional(),
    statusCode: scalar.optional(),
    sum: scalar.optional(),
    transactionTypeId: scalar.optional(),
    fullName: scalar.nullish(),
    payerPhone: scalar.nullish(),
    asmachta: scalar.nullish(),
    customField: z.unknown().optional(),
    customFields: z.unknown().optional(),
  })
  .passthrough();
type LinkTransaction = z.infer<typeof LinkTransaction>;

/** What the verify arm answers: Grow's status and the link's data (payments grouped per process). */
const VerifyAnswer = z
  .object({
    status: scalar.optional(),
    error: z.string().optional(),
    data: z
      .object({
        paymentLinkProcessId: scalar.optional(),
        paymentLinkTransactions: z
          .array(
            z
              .object({
                customField: z.unknown().optional(),
                customFields: z.unknown().optional(),
                transactions: z.array(z.unknown()).nullish(),
              })
              .passthrough(),
          )
          .nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const cField = (v: unknown, k: string) => {
  const r = customFieldsOf(v)[k];
  return typeof r === 'string' || typeof r === 'number' ? String(r).trim() || undefined : undefined;
};

/** Every transaction Grow reports for a link, each with the custom fields of its process. */
function linkTransactions(answer: z.infer<typeof VerifyAnswer>) {
  const out: { t: LinkTransaction; ref?: string; method?: string }[] = [];
  for (const p of answer.data?.paymentLinkTransactions ?? []) {
    const fields = p.customField ?? p.customFields;
    // Some answers list the transaction itself in place of its process.
    const list = p.transactions && p.transactions.length > 0 ? p.transactions : [p];
    for (const raw of list) {
      const t = LinkTransaction.safeParse(raw);
      if (!t.success) continue;
      const own = t.data.customField ?? t.data.customFields;
      out.push({
        t: t.data,
        ref: cField(own, 'cField1') ?? cField(fields, 'cField1'),
        method: cField(own, 'cField2') ?? cField(fields, 'cField2'),
      });
    }
  }
  return out;
}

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

  /** One call to the business's scenario: its JSON answer (Make's own failures are thrown). */
  private async call(step: string, body: Record<string, unknown>): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(this.hookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new GrowMakeError(step, 'unreachable', 'no answer', true);
    }
    const text = await res.text();
    // Make answers 410 for a deleted hook and 400 "Scenario failed to complete" / "There is no scenario listening".
    if (res.status === 404 || res.status === 410)
      throw new GrowMakeError(step, 'hook_gone', `http ${res.status}`);
    if (!res.ok)
      throw new GrowMakeError(step, 'scenario_failed', `http ${res.status}`, res.status >= 500);
    if (/^accepted$/i.test(text.trim()))
      // The scenario has no webhook response, or is off and only queued the call.
      throw new GrowMakeError(step, 'no_response', 'scenario did not answer');
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  /** A payment link from the scenario's link arm, or a refusal. */
  private async ask(body: Record<string, unknown>): Promise<{ url: string; id: string }> {
    const json = await this.call('make', { action: 'link', ...body });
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
        transactionTypes: [...GROW_LINK_METHODS.card],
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
      transactionTypes: [...GROW_LINK_METHODS[req.method]],
      notifyUrl: notify.toString(),
      // Grow tells the same keyed address about the invoice it issues on the payment (kept as the payment's document).
      invoiceNotifyUrl: growInvoiceNotifyUrl(req.notifyUrl, req.reference),
      successUrl: req.successUrl,
    });
    return { redirectUrl: link.url, externalId: `grow_make:${link.id}` };
  }

  /**
   * Grow's payment-link callback, after the route checked its keyed address. Its fields only say which link and
   * transaction to ask about: the event is built from what Grow answers for that link (a paid transaction with our
   * checkout id and the callback's sum). The transaction is the event id, so a redelivery settles nothing twice.
   */
  async readWebhook(rawBody: string, headers: Headers): Promise<GatewayEvent | null> {
    const invoice = growInvoiceNotice(rawBody, headers);
    if (invoice) return invoice;
    const reference = new URLSearchParams(headers.get(NOTIFY_QUERY_HEADER) ?? '').get('ref');
    if (!reference || !z.uuid().safeParse(reference).success) return null;
    const f = await growCallbackFields(rawBody, headers);
    if (f.cField1 && f.cField1 !== reference) return null;
    if (Number(f.statusCode) !== GROW_LINK_PAID) return null;
    const transactionId = (f.transactionId ?? '').trim();
    const linkId = (f.paymentLinkProcessId ?? '').trim();
    const linkToken = (f.paymentLinkProcessToken ?? '').trim();
    if (
      !/^\d{1,20}$/.test(transactionId) ||
      !/^\d{1,20}$/.test(linkId) ||
      !/^[A-Za-z0-9]{8,100}$/.test(linkToken)
    )
      return null;
    const sum = Number(f.sum);
    if (!Number.isFinite(sum) || sum <= 0) return null;

    // Make or Grow not answering is thrown, so the processor's callback is retried; a clear "no" is a rejection.
    const answer = VerifyAnswer.safeParse(
      await this.call('verify', {
        action: 'verify',
        paymentLinkProcessId: linkId,
        paymentLinkProcessToken: linkToken,
      }),
    );
    if (!answer.success || answer.data.status !== '1') return null;
    const found = linkTransactions(answer.data).find((x) => x.t.transactionId === transactionId);
    if (!found || found.ref !== reference) return null;
    const t = found.t;
    if (Number(t.statusCode) !== GROW_LINK_PAID || Number(t.sum) !== sum) return null;
    const token = (t.transactionToken ?? f.transactionToken ?? '').trim();
    if (!/^[A-Za-z0-9]{8,100}$/.test(token)) return null;

    await this.approve(t, token);
    const bit = found.method === 'bit' || Number(t.transactionTypeId ?? f.transactionTypeId) === 6;
    return {
      eventId: `grow:${transactionId}`,
      type: 'checkout.paid',
      reference,
      externalPaymentId: `${transactionId}:${token}`,
      method: bit ? 'bit' : 'card',
      amountAgorot: growAgorot(sum),
      occurredAt: new Date().toISOString(),
    };
  }

  /** Grow asks for an acknowledgment after each paid transaction; the payment stands even when it fails. */
  private async approve(t: LinkTransaction, token: string) {
    try {
      await this.call('approve', {
        action: 'approve',
        transactionId: t.transactionId,
        transactionToken: token,
        fullName: t.fullName ?? '',
        payerPhone: t.payerPhone ?? '',
        asmachta: t.asmachta ?? '',
      });
    } catch {
      /* Grow processes the payment either way. */
    }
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

  /** A refund through the scenario's refund arm (Grow issues the credit document). */
  async refund(_ctx: ProviderContext, req: { externalPaymentId: string; amount: Agorot }) {
    const m = /^(\d{1,20}):([A-Za-z0-9]{8,100})$/.exec(req.externalPaymentId);
    if (!m) throw new GrowMakeError('refund', 'not_grow', 'not a Grow transaction');
    if (req.amount <= 0) throw new GrowMakeError('refund', 'zero_amount', 'nothing to refund');
    const json = await this.call('refund', {
      action: 'refund',
      transactionId: m[1],
      transactionToken: m[2],
      sum: growSum(req.amount),
    });
    const a = z
      .object({
        status: scalar.optional(),
        error: z.string().optional(),
        data: z.object({ transactionId: scalar.optional() }).passthrough().nullish(),
      })
      .passthrough()
      .safeParse(json);
    if (!a.success || a.data.status !== '1')
      throw new GrowMakeError(
        'refund',
        'grow_refused',
        (a.success && a.data.error) || 'Grow refused the refund',
      );
    return { externalRefundId: a.data.data?.transactionId || `grow_refund:${m[1]}` };
  }
}

/** Grow's page shows the title: no markup, no line breaks. */
function plain(s: string): string {
  return s
    .replace(/[<>\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
