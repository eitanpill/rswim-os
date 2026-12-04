/**
 * Invoice4U (https://invoice4u.gitbook.io/invoice4u-docs) as a business's own processor. The owner enters the API key
 * from Invoice4U's business settings ("API" tab); the business's own clearing terminal at Invoice4U (Cardcom, UPay or
 * Meshulam behind it) takes the card or Bit on Invoice4U's hosted page, and Invoice4U issues the receipt itself.
 *
 * Every call is `POST <base>/<Method>` with a JSON body. A page opens with `ProcessApiRequestV2` (`{ request: {...} }`,
 * the key as `Invoice4UUserApiKey`) and answers `{ d: { ClearingRedirectUrl, OpenInfo: [{ Key, Value }], Errors } }`.
 *
 * Invoice4U does not sign its callback (a form field `Data` holding JSON). We never trust it: we read only its
 * `PaymentId` and ask `GetClearingLogByParams` with the business's own key for that payment, then take the result,
 * the sum and our reference (`OrderIdClientUsage`) from Invoice4U's log. A refund is the same page call with
 * `Refund: true`. Written from Invoice4U's docs (read 2026-12-04); not checked against a real account yet:
 * `docs/payments/INVOICE4U.md` lists what the first trial payment settles.
 *
 * A standing order is a card saved at Invoice4U (`AddToken`, or `AddTokenAndCharge` when something is owed now) on
 * the customer Invoice4U keeps for the family. Invoice4U never shows the token: it keeps one card per customer and a
 * charge names the customer (`ChargeWithToken` + `CustomerId`), so the mandate is `i4u:<CustomerId>`. A callback that
 * says a card was saved is trusted only when Invoice4U's own customer record, read with the business's key, has a
 * card (`GetCustomerById` → `HasToken`); a charge on it is still checked in the clearing log. Our monthly billing
 * decides the sums and charges them itself; Invoice4U's own standing orders (fixed sums it runs alone) are not used.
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

export const INVOICE4U_BASE_URL = 'https://api.invoice4u.co.il/Services/ApiService.svc';
export const INVOICE4U_QA_URL = 'https://apiqa.invoice4u.co.il/Services/ApiService.svc';

export interface Invoice4UOptions {
  baseUrl?: string;
  /** Injected in tests (recorded Invoice4U answers); the global fetch otherwise. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class Invoice4UError extends Error {
  constructor(
    readonly endpoint: string,
    readonly reason: string,
    message: string,
  ) {
    super(`invoice4u ${endpoint}: ${message}`);
  }
}

/** Invoice4U writes booleans as strings in callbacks and logs. */
const truthy = (v: unknown) => v === true || (typeof v === 'string' && /^(true|1)$/i.test(v));
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export const invoice4uShekels = (a: number) => Math.round(a) / 100;
export const invoice4uAgorot = (shekels: number): Agorot => agorot(Math.round(shekels * 100));

const PageAnswer = z.object({
  d: z
    .object({
      ClearingRedirectUrl: z.string().nullish(),
      OpenInfo: z.array(z.object({ Key: z.string(), Value: z.unknown() }).passthrough()).nullish(),
      Info: z.array(z.object({ ID: z.unknown() }).passthrough()).nullish(),
      Errors: z.array(z.object({ Error: z.string().nullish() }).passthrough()).nullish(),
    })
    .passthrough(),
});
type PageAnswer = z.infer<typeof PageAnswer>['d'];

const openInfo = (d: PageAnswer, key: string) => {
  const v = d.OpenInfo?.find((o) => o.Key === key)?.Value;
  return v == null ? null : String(v);
};

/** What a callback's `Data` claims. Nothing in it is trusted until Invoice4U answers for it with the business's key. */
export interface Invoice4UCallback {
  paymentId: string | null;
  reference: string | null;
  /** Invoice4U's customer that a saved card belongs to. */
  customerId: string | null;
  cardSuffix: string | null;
  /** A card saved without a charge (`AddToken`), or saved and charged (`AddTokenAndCharge`). */
  tokenOnly: boolean;
  tokenAndCharge: boolean;
  success: boolean;
}

/** The callback's `Data` (form field or JSON body), read as claims only. */
export function invoice4uCallback(rawBody: string): Invoice4UCallback | null {
  let data: unknown;
  const text = rawBody.trim();
  try {
    if (text.startsWith('{')) {
      const outer = JSON.parse(text) as Record<string, unknown>;
      data = typeof outer.Data === 'string' ? JSON.parse(outer.Data) : (outer.Data ?? outer);
    } else {
      const form = new URLSearchParams(text);
      const raw = form.get('Data') ?? form.get('data');
      data = raw ? JSON.parse(raw) : Object.fromEntries(form);
    }
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const str = (...keys: string[]) => {
    const v = keys.map((k) => d[k]).find((x) => x != null && x !== '');
    return v == null ? null : String(v);
  };
  const paymentId = str('PaymentId', 'paymentId');
  const customerId = str('CustomerId', 'customerId');
  const suffix = str('CardSuffix', 'cardSuffix')?.replace(/\D/g, '').slice(-4) ?? '';
  return {
    // A page that has not charged yet carries "0" (Invoice4U's docs).
    paymentId:
      paymentId && paymentId !== '0' && /^[A-Za-z0-9_-]{1,80}$/.test(paymentId) ? paymentId : null,
    reference: str('OrderIdClientUsage', 'orderIdClientUsage'),
    customerId: customerId && /^\d{1,12}$/.test(customerId) ? customerId : null,
    cardSuffix: suffix.length === 4 ? suffix : null,
    tokenOnly: truthy(d.TokenCaptureOnly),
    tokenAndCharge: truthy(d.TokenCaptureAndCharge),
    success: truthy(d.Success ?? d.success),
  };
}

/** The callback's payment id and reference; null when it names no payment. */
export function invoice4uCallbackPaymentId(rawBody: string): {
  paymentId: string;
  reference: string | null;
} | null {
  const cb = invoice4uCallback(rawBody);
  return cb?.paymentId ? { paymentId: cb.paymentId, reference: cb.reference } : null;
}

/** The mandate of a card saved on an Invoice4U customer: a charge names the customer, never the card. */
export const invoice4uMandateId = (customerId: string) => `i4u:${customerId}`;
export function parseInvoice4UMandate(mandateId: string): string | null {
  return /^i4u:(\d{1,12})$/.exec(mandateId)?.[1] ?? null;
}

const CustomerAnswer = z
  .object({
    d: z
      .object({
        ID: z.unknown().optional(),
        HasToken: z.unknown().optional(),
        CreditCardNumber: z.unknown().optional(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

/** A row of Invoice4U's clearing log, as much of it as we read. */
const LogRow = z
  .object({
    PaymentId: z.unknown().optional(),
    IsSuccess: z.unknown().optional(),
    Success: z.unknown().optional(),
    Amount: z.unknown().optional(),
    Sum: z.unknown().optional(),
    OrderIdClientUsage: z.unknown().optional(),
    IsBitPayment: z.unknown().optional(),
    ErrorMessage: z.unknown().optional(),
  })
  .passthrough();
type LogRow = z.infer<typeof LogRow>;

export interface Invoice4UVerified {
  paymentId: string;
  reference: string;
  approved: boolean;
  amount: Agorot;
  bit: boolean;
  error: string | null;
}

/**
 * What Invoice4U's own log says about a payment: approved when a row for it succeeded, with its sum and our reference
 * (the callback's reference only when the log does not echo one). Null when the business's key cannot see it.
 */
export function invoice4uVerdict(
  paymentId: string,
  callbackReference: string | null,
  rows: LogRow[],
): Invoice4UVerified | null {
  const mine = rows.filter((r) => r.PaymentId == null || String(r.PaymentId) === paymentId);
  if (mine.length === 0) return null;
  const ok = mine.find((r) => truthy(r.IsSuccess) || truthy(r.Success));
  const pick = (k: keyof LogRow) => mine.map((r) => r[k]).find((v) => v != null && v !== '');
  const reference = String(pick('OrderIdClientUsage') ?? callbackReference ?? '');
  if (!z.uuid().safeParse(reference).success) return null;
  const sum = num(ok?.Amount ?? ok?.Sum ?? pick('Amount') ?? pick('Sum'));
  return {
    paymentId,
    reference,
    approved: Boolean(ok) && sum != null,
    amount: invoice4uAgorot(sum ?? 0),
    bit: truthy(pick('IsBitPayment')),
    error: ok ? null : String(pick('ErrorMessage') ?? 'declined').slice(0, 150),
  };
}

export class Invoice4UClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(
    readonly apiKey: string,
    opts: Invoice4UOptions = {},
  ) {
    this.baseUrl = (opts.baseUrl ?? INVOICE4U_BASE_URL).replace(/\/$/, '');
    this.fetchFn = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  async post(method: string, body: Record<string, unknown>): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Invoice4U drops the connection on a bad key or another business's payment (its docs say so).
      throw new Invoice4UError(method, 'no_answer', 'no answer');
    }
    const text = await res.text();
    if (!res.ok) throw new Invoice4UError(method, `http_${res.status}`, `http ${res.status}`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Invoice4UError(method, 'unexpected', 'not JSON');
    }
  }

  /** `ProcessApiRequestV2`: opens a page, or (with `Refund`) refunds a payment. */
  async process(request: Record<string, unknown>): Promise<PageAnswer> {
    const parsed = PageAnswer.safeParse(
      await this.post('ProcessApiRequestV2', {
        request: { Invoice4UUserApiKey: this.apiKey, Currency: 'NIS', Type: 1, ...request },
      }),
    );
    if (!parsed.success) throw new Invoice4UError('ProcessApiRequestV2', 'unexpected', 'shape');
    const err = parsed.data.d.Errors?.find((e) => e.Error)?.Error;
    if (err) throw new Invoice4UError('ProcessApiRequestV2', 'refused', err.slice(0, 150));
    return parsed.data.d;
  }

  async openPage(req: {
    reference: string;
    sum: number;
    description: string;
    bit: boolean;
    customer: { name: string; phone?: string; email?: string };
    returnUrl: string;
    callbackUrl: string;
    /** Save the card on the customer: alone (nothing owed now) or with this charge. */
    saveCard?: 'only' | 'and_charge';
  }) {
    const charge = req.saveCard !== 'only';
    const d = await this.process({
      ...(charge
        ? {
            Sum: req.sum,
            PaymentsNum: 1,
            IsDocCreate: true,
            DocHeadline: req.description.slice(0, 100),
          }
        : { AddToken: true }),
      ...(req.saveCard === 'and_charge' ? { AddTokenAndCharge: true } : {}),
      Description: req.description.slice(0, 200),
      OrderIdClientUsage: req.reference,
      FullName: req.customer.name.slice(0, 100),
      Phone: req.customer.phone ?? '',
      Email: req.customer.email ?? '',
      // Invoice4U finds the family's customer by phone, or opens one: the saved card lives on it.
      IsAutoCreateCustomer: true,
      ReturnUrl: req.returnUrl,
      CallBackUrl: req.callbackUrl,
      ...(req.bit && !req.saveCard ? { IsBitPayment: true } : {}),
    });
    const url = d.ClearingRedirectUrl ?? '';
    // On a refusal by the terminal behind it, Invoice4U puts the error text where the address would be.
    if (!url.startsWith('https://'))
      throw new Invoice4UError('ProcessApiRequestV2', 'refused', url.slice(0, 150) || 'no page');
    return { url, traceId: openInfo(d, 'ClearingTraceId') };
  }

  async clearingLog(paymentId: string): Promise<LogRow[]> {
    const data = await this.post('GetClearingLogByParams', {
      searchParams: { PaymentId: paymentId },
      token: this.apiKey,
    });
    const d = (data as { d?: unknown } | null)?.d ?? data;
    const list = Array.isArray(d)
      ? d
      : Array.isArray((d as { Response?: unknown })?.Response)
        ? (d as { Response: unknown[] }).Response
        : [];
    return list.flatMap((r) => {
      const p = LogRow.safeParse(r);
      return p.success ? [p.data] : [];
    });
  }

  /** Invoice4U's customer record: whether a card is saved on it (the card itself is never shown). */
  async customer(customerId: string): Promise<{ hasToken: boolean; cardLast4: string | null }> {
    const parsed = CustomerAnswer.safeParse(
      await this.post('GetCustomerById', { custId: Number(customerId), token: this.apiKey }),
    );
    const d = parsed.success ? parsed.data.d : null;
    if (!d || String(d.ID ?? customerId) !== customerId)
      throw new Invoice4UError('GetCustomerById', 'not_found', 'no customer');
    const digits = String(d.CreditCardNumber ?? '').replace(/\D/g, '');
    return {
      hasToken: truthy(d.HasToken),
      cardLast4: digits.length >= 4 ? digits.slice(-4) : null,
    };
  }

  /**
   * Charges the card saved on a customer (`ChargeWithToken`). Invoice4U issues the invoice-receipt for every charge
   * by itself. A decline is not an error at Invoice4U: the answer says `token-clearance-failed`.
   */
  async chargeToken(req: {
    customerId: string;
    sum: number;
    description: string;
  }): Promise<{ approved: boolean; paymentId: string | null }> {
    const d = await this.process({
      ChargeWithToken: true,
      CustomerId: Number(req.customerId),
      Sum: req.sum,
      Description: req.description.slice(0, 200),
      DocHeadline: req.description.slice(0, 100),
      IsDocCreate: true,
    });
    const status = openInfo(d, 'TokenClearanceStatus');
    const approved =
      status != null ? status === 'success' : d.ClearingRedirectUrl === 'token-clearance-success';
    return { approved, paymentId: openInfo(d, 'PaymentId') };
  }

  async refund(paymentId: string, sum: number): Promise<string> {
    const d = await this.process({ Refund: true, PaymentId: paymentId, Sum: sum });
    const ok = d.Info?.some((i) => String(i.ID) === '2');
    if (!ok) throw new Invoice4UError('ProcessApiRequestV2', 'refund_refused', 'refund refused');
    return openInfo(d, 'PaymentId') ?? `refund:${paymentId}`;
  }

  /**
   * The key works when Invoice4U opens a ₪1 page that nobody is sent to (its docs' own connection check); a refusal
   * names the reason.
   */
  async check(): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      await this.openPage({
        reference: '00000000-0000-4000-8000-000000000000',
        sum: 1,
        description: 'בדיקת חיבור',
        bit: false,
        customer: { name: 'בדיקת חיבור' },
        returnUrl: 'https://example.invalid/',
        callbackUrl: 'https://example.invalid/',
      });
      return { ok: true };
    } catch (e) {
      if (e instanceof Invoice4UError)
        return { ok: false, reason: e.reason === 'no_answer' ? 'auth_failed' : e.reason };
      throw e;
    }
  }
}

export class Invoice4UGateway implements PaymentGateway {
  readonly kind = 'invoice4u' as const;
  readonly client: Invoice4UClient;

  constructor(creds: GatewayCredentials, opts: Invoice4UOptions = {}) {
    this.client = new Invoice4UClient(creds.apiKey ?? '', opts);
  }

  testConnection() {
    return this.client.check();
  }

  /**
   * Opens Invoice4U's page for a card or a Bit payment, or for a standing order: the card saved on the family's
   * customer at Invoice4U, and charged now when something is owed.
   */
  async createCheckout(_ctx: ProviderContext, req: CheckoutRequest): Promise<CheckoutSession> {
    const saveCard =
      req.method === 'standing_order' ? (req.amount > 0 ? 'and_charge' : 'only') : undefined;
    if (req.amount <= 0 && !saveCard)
      throw new Invoice4UError('ProcessApiRequestV2', 'zero_amount', 'nothing to charge');
    const page = await this.client.openPage({
      reference: req.reference,
      sum: invoice4uShekels(req.amount),
      description: req.description,
      bit: req.method === 'bit',
      customer: {
        name: req.customer.name,
        phone: req.customer.phoneE164,
        email: req.customer.email,
      },
      returnUrl: req.successUrl,
      callbackUrl: req.notifyUrl,
      ...(saveCard ? { saveCard } : {}),
    });
    return { redirectUrl: page.url, externalId: page.traceId ?? `i4u:${req.reference}` };
  }

  async readWebhook(rawBody: string): Promise<GatewayEvent | null> {
    const cb = invoice4uCallback(rawBody);
    if (!cb) return null;
    if (cb.tokenOnly || cb.tokenAndCharge) return this.readCardSaved(cb);
    if (!cb.paymentId) return null;
    return this.readPayment({ paymentId: cb.paymentId, reference: cb.reference });
  }

  /** A card saved for a standing order: trusted only when Invoice4U's customer record has a card. */
  private async readCardSaved(cb: Invoice4UCallback): Promise<GatewayEvent | null> {
    const reference = cb.reference ?? '';
    if (!z.uuid().safeParse(reference).success) return null;
    const occurredAt = new Date().toISOString();
    if (!cb.success)
      return {
        eventId: `invoice4u:card:${reference}:failed`,
        type: 'checkout.failed',
        reference,
        method: 'standing_order',
        externalPaymentId: cb.paymentId ?? `i4u:card:${reference}`,
        amountAgorot: 0,
        failureReason: 'invoice4u_card_not_saved',
        occurredAt,
      };
    if (!cb.customerId) return null;
    let customer: { hasToken: boolean; cardLast4: string | null };
    try {
      customer = await this.client.customer(cb.customerId);
    } catch {
      return null;
    }
    if (!customer.hasToken) return null;
    const mandate = {
      mandateId: invoice4uMandateId(cb.customerId),
      cardLast4: customer.cardLast4 ?? cb.cardSuffix ?? '0000',
    };
    if (cb.tokenAndCharge) {
      // The charge itself is read from Invoice4U's clearing log, as any payment.
      if (!cb.paymentId) return null;
      const paid = await this.readPayment({ paymentId: cb.paymentId, reference });
      if (!paid || paid.reference !== reference) return null;
      return paid.type === 'checkout.paid'
        ? { ...paid, method: 'standing_order', mandate }
        : { ...paid, method: 'standing_order' };
    }
    return {
      eventId: `invoice4u:card:${reference}`,
      type: 'checkout.paid',
      reference,
      method: 'standing_order',
      externalPaymentId: `i4u:card:${cb.customerId}`,
      amountAgorot: 0,
      mandate,
      occurredAt,
    };
  }

  private async readPayment(cb: {
    paymentId: string;
    reference: string | null;
  }): Promise<GatewayEvent | null> {
    let rows: LogRow[];
    try {
      rows = await this.client.clearingLog(cb.paymentId);
    } catch {
      return null;
    }
    const v = invoice4uVerdict(cb.paymentId, cb.reference, rows);
    if (!v) return null;
    const base = {
      eventId: `invoice4u:${v.paymentId}`,
      reference: v.reference,
      method: v.bit ? ('bit' as const) : ('card' as const),
      externalPaymentId: v.paymentId,
      occurredAt: new Date().toISOString(),
    };
    return v.approved
      ? { ...base, type: 'checkout.paid', amountAgorot: v.amount }
      : {
          ...base,
          type: 'checkout.failed',
          amountAgorot: 0,
          failureReason: `invoice4u_${v.error ?? 'declined'}`.slice(0, 200),
        };
  }

  /**
   * Charges the card saved on the family's Invoice4U customer. Invoice4U documents no idempotency key for a charge,
   * so a call whose answer never arrived is not sent again (that could charge twice): it comes back `pending` for
   * the office to check in Invoice4U.
   */
  async chargeStandingOrder(
    ctx: ProviderContext,
    req: { mandateId: string; amount: Agorot; description: string },
  ): Promise<ChargeResult> {
    const none = `i4u:none:${ctx.idempotencyKey}`.slice(0, 200);
    const customerId = parseInvoice4UMandate(req.mandateId);
    if (!customerId)
      return { externalPaymentId: none, status: 'failed', failureReason: 'bad_mandate' };
    if (req.amount <= 0)
      return { externalPaymentId: none, status: 'failed', failureReason: 'zero_amount' };
    try {
      const r = await this.client.chargeToken({
        customerId,
        sum: invoice4uShekels(req.amount),
        description: req.description,
      });
      if (r.approved)
        return {
          externalPaymentId: r.paymentId ?? `i4u:charged:${ctx.idempotencyKey}`.slice(0, 200),
          status: 'succeeded',
        };
      return {
        externalPaymentId: r.paymentId ?? none,
        status: 'failed',
        failureReason: 'invoice4u_declined',
      };
    } catch (e) {
      // Invoice4U refused the call itself (no card saved, a closed terminal): nothing was charged.
      if (e instanceof Invoice4UError && e.reason === 'refused')
        return {
          externalPaymentId: none,
          status: 'failed',
          failureReason: `invoice4u_${e.message.replace(/^invoice4u [^:]+: /, '')}`.slice(0, 200),
        };
      return {
        externalPaymentId: `i4u:unconfirmed:${ctx.idempotencyKey}`.slice(0, 200),
        status: 'pending',
        failureReason: 'invoice4u_unconfirmed',
      };
    }
  }

  /** Links go through our own payment page (`/pay/<token>`, a checkout); a bare link is never asked of a gateway. */
  async createPaymentLink(_ctx: ProviderContext, _req: PaymentLinkRequest): Promise<never> {
    throw new Invoice4UError('link', 'use_checkout', 'use a checkout');
  }

  /** A standing order needs the customer's card on Invoice4U's page (a `standing_order` checkout). */
  async createStandingOrder(): Promise<never> {
    throw new Invoice4UError('standing_order', 'use_checkout', 'use a standing_order checkout');
  }

  /**
   * The saved card is only charged when we ask: cancelling is ours to record. Invoice4U has no call that deletes a
   * card (a new card on the customer replaces it).
   */
  async cancelStandingOrder(): Promise<void> {}

  async refund(_ctx: ProviderContext, req: { externalPaymentId: string; amount: Agorot }) {
    return {
      externalRefundId: await this.client.refund(
        req.externalPaymentId,
        invoice4uShekels(req.amount),
      ),
    };
  }
}
