/**
 * The business's own payment processor (סליקה). Each business connects its processor in-app; an adapter per processor
 * turns our requests into its API calls, so another Israeli processor plugs in without touching the domain.
 *
 * A gateway can do everything the monthly billing needs (`PaymentProvider`: charge a standing order, links, refunds)
 * and, for the customer's one-click payment, open a hosted checkout for a card, Bit or a new standing order, and read
 * the processor's callback once it has verified it really came from the processor.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { CheckoutMethod, PaymentGatewayKind } from '@rswim/contracts';
import type { Agorot } from '@rswim/money';
import { CardcomGateway, type CardcomOptions } from './cardcom';
import { FakePaymentProvider } from './fakes';
import { GROW_SANDBOX_URL, GrowGateway, type GrowOptions } from './grow-gateway';
import { GrowMakeGateway, MAKE_HOOK_URL, type GrowMakeOptions } from './grow-make';
import { INVOICE4U_QA_URL, Invoice4UGateway, type Invoice4UOptions } from './invoice4u';
import type { MorningOptions } from './morning';
import { MorningGateway } from './morning-gateway';
import type { PaymentProvider, ProcessorDocument, ProviderContext } from './index';
import { PAYPLUS_STAGING_URL, PayPlusGateway, type PayPlusOptions } from './payplus';
import { SumitGateway, type SumitOptions } from './sumit';
import { TranzilaGateway, type TranzilaOptions } from './tranzila';

export interface CredentialField {
  key: string;
  /** Secret fields are never shown again after saving (only their last characters). */
  secret: boolean;
  pattern: RegExp;
  /** May be left empty (e.g. a Bit page the processor has not opened for the business). */
  optional?: boolean;
}

export interface GatewaySpec {
  kind: PaymentGatewayKind;
  /** Display name (a brand name, the same in every language). */
  name: string;
  fields: readonly CredentialField[];
  methods: readonly CheckoutMethod[];
  /**
   * Whether a real adapter talks to this processor yet. Credentials can be saved before; payments start once the
   * adapter is checked against the processor's sandbox with the business's own account.
   */
  live: boolean;
  /**
   * Whether the processor has a sandbox of its own (separate addresses, no real money) that a business can try its
   * connection on in test mode, before its adapter is live for real payments.
   */
  testMode: boolean;
}

const id = /^[A-Za-z0-9._-]{2,80}$/;
const secret = /^[A-Za-z0-9._~+/=-]{6,200}$/;

/** The processors a business can choose, and what each one asks for. */
export const PAYMENT_GATEWAYS: Record<PaymentGatewayKind, GatewaySpec> = {
  grow: {
    kind: 'grow',
    name: 'Grow (Meshulam)',
    fields: [
      { key: 'userId', secret: false, pattern: id },
      { key: 'pageCode', secret: false, pattern: id },
      // Grow gives Bit its own page code; without it the business offers card and standing order only.
      { key: 'bitPageCode', secret: false, pattern: id, optional: true },
      // Grow gives the platform its key (GROW_PLATFORM_API_KEY); a business key is only for a business Grow gave one.
      { key: 'apiKey', secret: true, pattern: secret, optional: true },
    ],
    methods: ['card', 'bit', 'standing_order'],
    live: false,
    testMode: true,
  },
  cardcom: {
    kind: 'cardcom',
    name: 'Cardcom',
    fields: [
      { key: 'terminalNumber', secret: false, pattern: /^\d{3,10}$/ },
      { key: 'apiName', secret: false, pattern: id },
      { key: 'apiPassword', secret: true, pattern: secret },
    ],
    methods: ['card', 'bit', 'standing_order'],
    live: false,
    testMode: false,
  },
  sumit: {
    kind: 'sumit',
    name: 'SUMIT',
    fields: [
      { key: 'companyId', secret: false, pattern: /^\d{1,12}$/ },
      { key: 'apiKey', secret: true, pattern: secret },
    ],
    // Bit on SUMIT's hosted page is not documented: card and standing order until it is checked.
    methods: ['card', 'standing_order'],
    live: false,
    testMode: false,
  },
  tranzila: {
    kind: 'tranzila',
    name: 'Tranzila',
    fields: [
      { key: 'terminalName', secret: false, pattern: /^[A-Za-z0-9_-]{2,40}$/ },
      { key: 'appKey', secret: true, pattern: secret },
      { key: 'secretKey', secret: true, pattern: secret },
    ],
    methods: ['card', 'bit', 'standing_order'],
    live: false,
    testMode: false,
  },
  payplus: {
    kind: 'payplus',
    name: 'PayPlus',
    fields: [
      { key: 'apiKey', secret: true, pattern: secret },
      { key: 'secretKey', secret: true, pattern: secret },
      { key: 'paymentPageUid', secret: false, pattern: id },
      // A standing order's monthly charge runs on the terminal and its cashier.
      { key: 'terminalUid', secret: false, pattern: id },
      { key: 'cashierUid', secret: false, pattern: id },
    ],
    methods: ['card', 'bit', 'standing_order'],
    live: false,
    testMode: true,
  },
  morning: {
    kind: 'morning',
    name: 'Morning (חשבונית ירוקה)',
    fields: [
      { key: 'apiKeyId', secret: false, pattern: id },
      { key: 'apiKeySecret', secret: true, pattern: secret },
      // Only when the account has more than one clearing plugin.
      { key: 'pluginId', secret: false, pattern: id, optional: true },
    ],
    // Morning's form takes what its clearing plugin offers; standing orders through Morning are not offered yet.
    methods: ['card', 'bit'],
    live: false,
    testMode: true,
  },
  invoice4u: {
    kind: 'invoice4u',
    name: 'Invoice4U',
    fields: [{ key: 'apiKey', secret: true, pattern: /^[A-Za-z0-9-]{16,64}$/ }],
    // A standing order is a card saved on the family's customer at Invoice4U, charged by our monthly billing.
    methods: ['card', 'bit', 'standing_order'],
    live: false,
    testMode: true,
  },
  grow_make: {
    kind: 'grow_make',
    name: 'Grow + Make',
    // The address of the business's Make webhook (our template): whoever holds it opens links in its Grow.
    fields: [{ key: 'makeUrl', secret: true, pattern: MAKE_HOOK_URL }],
    // One-time links only (card with Apple Pay and Google Pay, or Bit): Make cannot charge a saved card.
    methods: ['card', 'bit'],
    live: false,
    testMode: false,
  },
  fake: {
    kind: 'fake',
    name: 'Demo',
    fields: [{ key: 'merchantId', secret: false, pattern: id }],
    methods: ['card', 'bit', 'standing_order'],
    live: true,
    testMode: false,
  },
};

export type GatewayCredentials = Record<string, string>;

/** Checks credentials against a processor's fields; returns the first bad field's key, or null. */
export function invalidCredentialField(
  kind: PaymentGatewayKind,
  creds: GatewayCredentials,
): string | null {
  for (const f of PAYMENT_GATEWAYS[kind].fields) {
    const v = creds[f.key];
    if (f.optional && (v === undefined || v === '')) continue;
    if (typeof v !== 'string' || !f.pattern.test(v)) return f.key;
  }
  return null;
}

/** The last characters of each field, for the owner's screen (secrets show only the last 4). */
export function credentialHints(
  kind: PaymentGatewayKind,
  creds: GatewayCredentials,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of PAYMENT_GATEWAYS[kind].fields) {
    const v = creds[f.key] ?? '';
    if (f.optional && !v) continue;
    out[f.key] = f.secret ? `••••${v.slice(-4)}` : v;
  }
  return out;
}

export interface CheckoutRequest {
  /** Our checkout id: the processor echoes it back in its callback. */
  reference: string;
  method: CheckoutMethod;
  amount: Agorot;
  description: string;
  customer: { name: string; phoneE164?: string; email?: string };
  /** Where the processor sends the customer back, and where it posts the result. */
  successUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  /** Our own page that plays the processor in demo mode. */
  sandboxUrl: string;
}

export interface CheckoutSession {
  redirectUrl: string;
  externalId: string;
}

/**
 * A processor's own tax document: its id there, its number and a link to it, each empty when the processor did not
 * report it (SUMIT names only its id; PayPlus gives links but no number).
 */
export const ProcessorDocumentSchema = z.object({
  documentId: z.string().min(1).max(200),
  number: z.string().max(100),
  pdfUrl: z.string().max(2000),
});

/** A processor callback, after verification, in our words. */
export const GatewayEvent = z.object({
  /** The processor's event id: a redelivery carries the same one. */
  eventId: z.string().min(1).max(200),
  /** `document.issued`: the processor's tax document for a payment it already reported (Grow sends it later). */
  type: z.enum(['checkout.paid', 'checkout.failed', 'document.issued']),
  reference: z.uuid(),
  externalPaymentId: z.string().min(1).max(200),
  method: z.enum(['card', 'bit', 'standing_order']),
  amountAgorot: z.number().int().nonnegative(),
  /** A card saved for a standing order (its token at the processor). */
  mandate: z
    .object({ mandateId: z.string().min(1).max(200), cardLast4: z.string().regex(/^\d{4}$/) })
    .optional(),
  failureReason: z.string().max(200).optional(),
  /** The tax document the processor issued by itself on this payment, as far as it reported it. */
  document: ProcessorDocumentSchema.optional(),
  occurredAt: z.iso.datetime({ offset: true }),
});
export type GatewayEvent = z.infer<typeof GatewayEvent>;

export interface PaymentGateway extends PaymentProvider {
  readonly kind: PaymentGatewayKind;
  /** A harmless call that proves the credentials work. */
  testConnection(): Promise<{ ok: true } | { ok: false; reason: string }>;
  createCheckout(ctx: ProviderContext, req: CheckoutRequest): Promise<CheckoutSession>;
  /** Verifies a callback came from the processor and reads it; null when it did not or is not about a checkout. */
  readWebhook(rawBody: string, headers: Headers): Promise<GatewayEvent | null>;
  /**
   * Asks the processor for the tax document it issued on one of its payments (only processors with such a call:
   * PayPlus). Null while it has none yet.
   */
  paymentDocument?(payment: {
    externalPaymentId: string;
    paidOn: string;
  }): Promise<ProcessorDocument | null>;
}

// ─── The demo processor ─────────────────────────────────────────────────────

export const SANDBOX_SIGNATURE_HEADER = 'x-rswim-sandbox-signature';

export function signSandboxEvent(rawBody: string, webhookSecret: string): string {
  return createHmac('sha256', webhookSecret).update(rawBody, 'utf8').digest('hex');
}

/**
 * The demo processor: approves everything (a merchant id or card containing "fail" is declined, as with the Grow
 * fake), and its hosted page is our own sandbox page. Its callbacks are signed with the connection's webhook secret,
 * exactly as a real processor's would be verified.
 */
export class SandboxGateway extends FakePaymentProvider implements PaymentGateway {
  constructor(
    readonly kind: PaymentGatewayKind,
    private readonly creds: GatewayCredentials,
    private readonly webhookSecret: string,
  ) {
    super();
  }

  async testConnection() {
    return Object.values(this.creds).some((v) => v.includes('fail'))
      ? ({ ok: false, reason: 'auth_failed' } as const)
      : ({ ok: true } as const);
  }

  async createCheckout(ctx: ProviderContext, req: CheckoutRequest): Promise<CheckoutSession> {
    this.calls.push({ op: 'link', ctx, req });
    const externalId = `sbx_${createHash('sha256').update(ctx.idempotencyKey).digest('hex').slice(0, 16)}`;
    const url = new URL(req.sandboxUrl);
    url.searchParams.set('m', req.method);
    url.searchParams.set('x', externalId);
    return { redirectUrl: url.toString(), externalId };
  }

  async readWebhook(rawBody: string, headers: Headers): Promise<GatewayEvent | null> {
    const sig = headers.get(SANDBOX_SIGNATURE_HEADER);
    if (!sig || !/^[0-9a-f]{64}$/.test(sig)) return null;
    const expected = Buffer.from(signSandboxEvent(rawBody, this.webhookSecret), 'hex');
    if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return null;
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return null;
    }
    const parsed = GatewayEvent.safeParse(json);
    return parsed.success ? parsed.data : null;
  }
}

export class GatewayNotLiveError extends Error {
  constructor(readonly kind: PaymentGatewayKind) {
    super(`payment gateway ${kind} has no live adapter yet`);
  }
}

/**
 * Builds the gateway for a business's connection. With `sandbox` (local, CI, the live demo) every processor runs as
 * the demo processor, so a demo can show "Grow connected" without a real account. With `testMode` (the business's own
 * choice) the real adapter runs even before its live switch, because only the owner's ₪1 test payment can open on a
 * connection in test mode (customers, links and the monthly run never reach it); it runs on the processor's sandbox
 * when the platform has one configured (`testModeOnSandbox`), otherwise for real money that the owner refunds from the
 * same screen. Otherwise a processor whose adapter is not live yet (and the demo processor itself) throws
 * `GatewayNotLiveError`, and nothing is charged.
 */
export function createGateway(
  kind: PaymentGatewayKind,
  creds: GatewayCredentials,
  opts: {
    webhookSecret: string;
    sandbox: boolean;
    testMode?: boolean;
    env?: Record<string, string | undefined>;
    cardcom?: CardcomOptions;
    grow?: GrowOptions;
    sumit?: SumitOptions;
    payplus?: PayPlusOptions;
    tranzila?: TranzilaOptions;
    morning?: MorningOptions;
    invoice4u?: Invoice4UOptions;
    growMake?: GrowMakeOptions;
  },
): PaymentGateway {
  if (opts.sandbox) return new SandboxGateway(kind, creds, opts.webhookSecret);
  // The demo processor approves everything: it never runs outside a sandboxed process.
  if (kind === 'fake') throw new GatewayNotLiveError(kind);
  const env = opts.env ?? process.env;
  if (!opts.testMode && !gatewayLive(kind, env)) throw new GatewayNotLiveError(kind);
  if (kind === 'cardcom') return new CardcomGateway(creds, opts.cardcom);
  if (kind === 'grow') {
    const onSandbox = opts.testMode && testModeOnSandbox('grow', env);
    return new GrowGateway(creds, {
      platformApiKey:
        (onSandbox ? env.GROW_SANDBOX_API_KEY : env.GROW_PLATFORM_API_KEY) || undefined,
      publicUrl: env.RSWIM_PUBLIC_URL || undefined,
      ...(onSandbox || env.GROW_SANDBOX === '1' ? { baseUrl: GROW_SANDBOX_URL } : {}),
      ...opts.grow,
    });
  }
  if (kind === 'grow_make') return new GrowMakeGateway(creds, opts.growMake);
  if (kind === 'sumit') return new SumitGateway(creds, opts.sumit);
  if (kind === 'tranzila') return new TranzilaGateway(creds, opts.tranzila);
  if (kind === 'morning')
    return new MorningGateway(creds, { sandbox: env.MORNING_SANDBOX === '1', ...opts.morning });
  if (kind === 'invoice4u')
    return new Invoice4UGateway(creds, {
      ...(env.INVOICE4U_QA === '1' ? { baseUrl: INVOICE4U_QA_URL } : {}),
      ...opts.invoice4u,
    });
  if (kind === 'payplus')
    return new PayPlusGateway(creds, {
      ...(env.PAYPLUS_STAGING === '1' ? { baseUrl: PAYPLUS_STAGING_URL } : {}),
      ...opts.payplus,
    });
  throw new GatewayNotLiveError(kind);
}

/**
 * Whether a connection in test mode runs on the processor's sandbox (no real money) rather than for a real ₪1 that the
 * owner refunds: Grow's when the platform has Grow's sandbox key (`GROW_SANDBOX_API_KEY`) or points at it
 * (`GROW_SANDBOX=1`), PayPlus's with `PAYPLUS_STAGING=1`. The others have no sandbox here.
 */
export function testModeOnSandbox(
  kind: PaymentGatewayKind,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (kind === 'grow') return Boolean(env.GROW_SANDBOX_API_KEY) || env.GROW_SANDBOX === '1';
  if (kind === 'payplus') return env.PAYPLUS_STAGING === '1';
  if (kind === 'morning') return env.MORNING_SANDBOX === '1';
  if (kind === 'invoice4u') return env.INVOICE4U_QA === '1';
  return false;
}

/**
 * The secret part of a connection's callback address (/api/webhooks/pay/<connectionId>/<key>), derived from its
 * sealed webhook secret, so a callback to a guessed or old address is refused before anything is read.
 */
export function webhookUrlKey(webhookSecret: string): string {
  return createHmac('sha256', webhookSecret)
    .update('notify-url', 'utf8')
    .digest('base64url')
    .slice(0, 32);
}

const REDACTED_KEY =
  /card|cc_?num|cvv|cvc|pan\b|token|pass|secret|key|hash|sign|holder|id_?num|teudat|tz\b|mail|phone|mobile|name/i;

/**
 * A processor callback as the owner's log keeps it: values of sensitive fields (cards, tokens, keys, signatures,
 * names and contact details) masked, any other run of 9+ digits masked too, and at most 4000 characters.
 */
export function redactWebhookBody(raw: string): string {
  const digits = (v: string) => v.replace(/\d{9,}/g, (d) => `•••${d.slice(-2)}`);
  const walk = (v: unknown, key = ''): unknown => {
    if (key && REDACTED_KEY.test(key) && v !== null && typeof v !== 'object') return '•••';
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return typeof v === 'string' ? digits(v) : v;
  };
  let out: string;
  const text = raw.trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      out = JSON.stringify(walk(JSON.parse(text)));
    } catch {
      out = digits(text);
    }
  } else if (/^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(text)) {
    const form = new URLSearchParams(text);
    const kept = new URLSearchParams();
    for (const [k, v] of form) kept.append(k, REDACTED_KEY.test(k) ? '•••' : digits(v));
    out = decodeURIComponent(kept.toString().replace(/\+/g, ' '));
  } else {
    out = digits(text);
  }
  return out.length > 4000 ? `${out.slice(0, 4000)}…` : out;
}

/**
 * Whether a processor's real adapter may run in this process. Cardcom's adapter is written and tested against
 * recorded answers, and runs only once `RSWIM_CARDCOM_LIVE=1` is set (after a test in Cardcom's test terminal).
 * Grow's the same with `RSWIM_GROW_LIVE=1` (`GROW_SANDBOX=1` points it at Grow's sandbox), SUMIT's with
 * `RSWIM_SUMIT_LIVE=1`, PayPlus's with `RSWIM_PAYPLUS_LIVE=1` (`PAYPLUS_STAGING=1` points it at PayPlus's staging),
 * Tranzila's with `RSWIM_TRANZILA_LIVE=1`, Morning's payment form with `RSWIM_MORNING_PAY_LIVE=1` (`MORNING_SANDBOX=1` for
 * its sandbox), Invoice4U's with `RSWIM_INVOICE4U_LIVE=1` (`INVOICE4U_QA=1` for its QA host), Grow through Make's with
 * `RSWIM_GROW_MAKE_LIVE=1`.
 */
export function gatewayLive(
  kind: PaymentGatewayKind,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (kind === 'cardcom') return env.RSWIM_CARDCOM_LIVE === '1';
  if (kind === 'grow') return env.RSWIM_GROW_LIVE === '1';
  if (kind === 'sumit') return env.RSWIM_SUMIT_LIVE === '1';
  if (kind === 'payplus') return env.RSWIM_PAYPLUS_LIVE === '1';
  if (kind === 'tranzila') return env.RSWIM_TRANZILA_LIVE === '1';
  if (kind === 'morning') return env.RSWIM_MORNING_PAY_LIVE === '1';
  if (kind === 'invoice4u') return env.RSWIM_INVOICE4U_LIVE === '1';
  if (kind === 'grow_make') return env.RSWIM_GROW_MAKE_LIVE === '1';
  return PAYMENT_GATEWAYS[kind].live;
}

/** Whether this process runs processors as the demo processor (never set in production). */
export function gatewaySandbox(env: Record<string, string | undefined> = process.env): boolean {
  return (
    env.RSWIM_PAYMENTS_SANDBOX === '1' || env.RSWIM_GROW_FAKE === '1' || env.RSWIM_DEMO_MODE === '1'
  );
}
