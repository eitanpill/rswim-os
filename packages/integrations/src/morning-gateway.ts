/**
 * Morning (Green Invoice) as a business's own processor: customers pay on Morning's payment form (`POST
 * /payments/form`), through the clearing plugin the business activated in Morning (Grow, Cardcom, ...), and Morning
 * issues the tax invoice-receipt itself. The owner enters the API key id and secret from Morning's "developer tools"
 * (the same key as the receipts connection), and optionally the plugin id when the account has more than one.
 *
 * Morning does not sign its notify call (a form post that names the `documentId` it issued). We never trust it: we
 * fetch that document with the business's own key (`GET /documents/<id>`) and take the sum from it. Our checkout id
 * travels as `custom` on the form and, because the notify body is not documented to echo it, also in the notify
 * address's query (`?ref=`); when the document carries `custom` it must agree. A document settles one checkout at most
 * (its id is the event id). Written from public integrations of Morning's API (read 2026-12-04): Morning's own reference
 * was not reachable from here, so the first trial payment settles the open points in `docs/payments/MORNING-PAY.md`.
 */
import { z } from 'zod';
import { agorot, type Agorot } from '@rswim/money';
import type {
  CheckoutRequest,
  CheckoutSession,
  GatewayCredentials,
  GatewayEvent,
  PaymentGateway,
} from './gateways';
import type { ChargeResult, PaymentLinkRequest, ProviderContext } from './index';
import { MorningClient, MorningError, type MorningOptions } from './morning';

/** The header our callback route adds with the notify address's query string (`?ref=<checkout id>`). */
export const NOTIFY_QUERY_HEADER = 'x-rswim-notify-query';

/** A link we keep only when it is an https address. */
const httpsOnly = (u: string) => (u.startsWith('https://') ? u.slice(0, 2000) : '');

/** Morning's invoice-receipt (חשבונית מס קבלה), the document a payment form issues. */
export const MORNING_INVOICE_RECEIPT = 320;

export const morningShekels = (a: number) => Math.round(a) / 100;
export const morningAgorot = (shekels: number): Agorot => agorot(Math.round(shekels * 100));

/** The document id in Morning's notify call (form or JSON); nothing else in it is used. */
export function morningNotifyDocumentId(rawBody: string): string | null {
  const text = rawBody.trim();
  let id: unknown;
  try {
    if (text.startsWith('{')) {
      const j = JSON.parse(text) as Record<string, unknown>;
      id = j.documentId ?? (j.document as { id?: unknown } | undefined)?.id ?? j.id;
    } else {
      id = new URLSearchParams(text).get('documentId');
    }
  } catch {
    return null;
  }
  return typeof id === 'string' && /^[A-Za-z0-9-]{6,80}$/.test(id) ? id : null;
}

const MorningDocument = z
  .object({
    id: z.string(),
    type: z.coerce.number().nullish(),
    amount: z.coerce.number().nullish(),
    amountTotal: z.coerce.number().nullish(),
    currency: z.string().nullish(),
    custom: z.string().nullish(),
    status: z.coerce.number().nullish(),
    number: z.union([z.string(), z.number()]).nullish(),
    url: z
      .object({ origin: z.string().nullish(), he: z.string().nullish(), en: z.string().nullish() })
      .passthrough()
      .nullish(),
    payment: z
      .array(
        z
          .object({ type: z.coerce.number().nullish(), price: z.coerce.number().nullish() })
          .passthrough(),
      )
      .nullish(),
  })
  .passthrough();
export type MorningDocument = z.infer<typeof MorningDocument>;

/** Morning's payment row type for Bit (its documented payment types: 3 credit card, 10 payment app). */
const PAYMENT_APP = 10;

/**
 * The paid sum of a document Morning issued for a payment form: the payments recorded on it, else its total. Null
 * when it is not an ILS document of a kind a payment form issues.
 */
export function morningPaidSum(doc: MorningDocument): { amount: Agorot; bit: boolean } | null {
  if (doc.currency && doc.currency !== 'ILS') return null;
  if (doc.type != null && doc.type !== MORNING_INVOICE_RECEIPT && doc.type !== 400) return null;
  const rows = doc.payment ?? [];
  const paid = rows.reduce((s, p) => s + (p.price ?? 0), 0);
  const total = paid > 0 ? paid : (doc.amountTotal ?? doc.amount ?? 0);
  if (!(total > 0)) return null;
  return { amount: morningAgorot(total), bit: rows.some((p) => p.type === PAYMENT_APP) };
}

export class MorningGateway implements PaymentGateway {
  readonly kind = 'morning' as const;
  readonly client: MorningClient;
  private readonly pluginId: string | undefined;

  constructor(creds: GatewayCredentials, opts: MorningOptions = {}) {
    this.client = new MorningClient(
      { apiKeyId: creds.apiKeyId ?? '', apiKeySecret: creds.apiKeySecret ?? '' },
      opts,
    );
    this.pluginId = creds.pluginId || undefined;
  }

  /** The key works when Morning gives it a token (no document is made). */
  async testConnection(): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      await this.client.accessToken();
      return { ok: true };
    } catch (e) {
      if (e instanceof MorningError) return { ok: false, reason: 'auth_failed' };
      throw e;
    }
  }

  /** Opens Morning's payment form for the sum (card, or whatever else the business's plugin offers there). */
  async createCheckout(_ctx: ProviderContext, req: CheckoutRequest): Promise<CheckoutSession> {
    if (req.method === 'standing_order')
      throw new MorningError('/payments/form', 'method_not_offered', 'standing order');
    if (req.amount <= 0)
      throw new MorningError('/payments/form', 'zero_amount', 'nothing to charge');
    const notify = new URL(req.notifyUrl);
    notify.searchParams.set('ref', req.reference);
    const r = await this.client.post<{ url?: string; errorCode?: unknown }>('/payments/form', {
      description: req.description.slice(0, 200),
      type: MORNING_INVOICE_RECEIPT,
      lang: 'he',
      currency: 'ILS',
      // The amount is what the customer pays, VAT included.
      vatType: 1,
      amount: morningShekels(req.amount),
      maxPayments: 1,
      ...(this.pluginId ? { pluginId: this.pluginId } : {}),
      client: {
        name: req.customer.name.slice(0, 100),
        ...(req.customer.email ? { emails: [req.customer.email] } : {}),
        ...(req.customer.phoneE164 ? { phone: req.customer.phoneE164 } : {}),
        add: false,
      },
      successUrl: req.successUrl,
      failureUrl: req.cancelUrl,
      notifyUrl: notify.toString(),
      custom: req.reference,
    });
    if (!r?.url || !r.url.startsWith('https://'))
      throw new MorningError('/payments/form', String(r?.errorCode ?? 'no_url'), 'no form');
    return { redirectUrl: r.url, externalId: `morning:${req.reference}` };
  }

  async readWebhook(rawBody: string, headers: Headers): Promise<GatewayEvent | null> {
    const documentId = morningNotifyDocumentId(rawBody);
    if (!documentId) return null;
    const queryRef = new URLSearchParams(headers.get(NOTIFY_QUERY_HEADER) ?? '').get('ref');
    let doc: MorningDocument;
    try {
      const parsed = MorningDocument.safeParse(
        await this.client.get(`/documents/${encodeURIComponent(documentId)}`),
      );
      if (!parsed.success || parsed.data.id !== documentId) return null;
      doc = parsed.data;
    } catch {
      return null;
    }
    const reference = doc.custom || queryRef;
    if (!reference || !z.uuid().safeParse(reference).success) return null;
    if (doc.custom && queryRef && doc.custom !== queryRef) return null;
    const paid = morningPaidSum(doc);
    if (!paid) return null;
    return {
      eventId: `morning:${documentId}`,
      type: 'checkout.paid',
      reference,
      method: paid.bit ? 'bit' : 'card',
      externalPaymentId: documentId,
      amountAgorot: paid.amount,
      // The form issued this invoice-receipt itself: it is the payment's document.
      document: {
        documentId,
        number: doc.number != null ? String(doc.number) : '',
        pdfUrl: httpsOnly(doc.url?.he ?? doc.url?.origin ?? ''),
      },
      occurredAt: new Date().toISOString(),
    };
  }

  /** Standing orders through Morning are not offered yet, so there is no saved card to charge. */
  async chargeStandingOrder(ctx: ProviderContext): Promise<ChargeResult> {
    return {
      externalPaymentId: `morning:none:${ctx.idempotencyKey}`.slice(0, 200),
      status: 'failed',
      failureReason: 'morning_no_standing_orders',
    };
  }

  async createPaymentLink(_ctx: ProviderContext, _req: PaymentLinkRequest): Promise<never> {
    throw new MorningError('link', 'use_checkout', 'use a checkout');
  }

  async createStandingOrder(): Promise<never> {
    throw new MorningError('standing_order', 'method_not_offered', 'standing order');
  }

  async cancelStandingOrder(): Promise<void> {}

  /** Refunds over Morning's API are not documented: the owner refunds in Morning, which issues the credit document. */
  async refund(): Promise<never> {
    throw new MorningError('refund', 'refund_in_morning', 'refund in Morning');
  }
}
