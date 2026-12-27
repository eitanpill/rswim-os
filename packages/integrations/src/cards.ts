/**
 * The platform's own card vault (SaaS stage 3): a school owner saves a card at the platform's processor (Cardcom's
 * "token only" page: the card is checked, not charged), and the processor calls back with a token the platform charges
 * every month. The card number never reaches us.
 *
 * Until the platform's Cardcom terminal is set in the environment, only the demo vault runs (sandboxed processes: local, CI,
 * the live demo), whose card page is our own `/billing/card/<setup>/sandbox`.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { ProviderContext } from './index';
import { CardcomCardVault, platformCardcomCredentials } from './cardcom';
import { gatewaySandbox } from './gateways';

export interface CardSetupRequest {
  /** Our setup id: the processor echoes it back in its callback. */
  reference: string;
  customer: { name: string; email?: string };
  successUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  /** Our own page that plays the processor in demo mode. */
  sandboxUrl: string;
}

/** A card-page callback, after verification, in our words. */
export const CardSetupEvent = z.object({
  eventId: z.string().min(1).max(200),
  type: z.enum(['card.saved', 'card.failed']),
  reference: z.uuid(),
  mandateId: z.string().min(1).max(200).optional(),
  cardLast4: z
    .string()
    .regex(/^\d{4}$/)
    .optional(),
  failureReason: z.string().max(200).optional(),
  occurredAt: z.iso.datetime({ offset: true }),
});
export type CardSetupEvent = z.infer<typeof CardSetupEvent>;

/** A one-time purchase on the platform's payment page (a pack of questions or AI actions, Pit 2026-12-26). */
export interface PurchaseRequest {
  /** Our pack's id: the processor echoes it back in its callback. */
  reference: string;
  amountAgorot: number;
  description: string;
  customer: { name: string; email?: string };
  successUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  /** Our own page that plays the processor in demo mode. */
  sandboxUrl: string;
}

/** A purchase-page callback, after verification, in our words: what was charged for which pack. */
export const PurchaseEvent = z.object({
  eventId: z.string().min(1).max(200),
  type: z.enum(['purchase.paid', 'purchase.failed']),
  reference: z.uuid(),
  amountAgorot: z.number().int().min(0),
  externalPaymentId: z.string().max(200).optional(),
  failureReason: z.string().max(200).optional(),
  /** The tax document the processor issued by itself on this payment, when it did (we then issue none). */
  document: z
    .object({
      documentId: z.string().min(1).max(200),
      number: z.string().min(1).max(100),
      pdfUrl: z.string().max(2000),
    })
    .optional(),
  occurredAt: z.iso.datetime({ offset: true }),
});
export type PurchaseEvent = z.infer<typeof PurchaseEvent>;

export interface CardVault {
  createCardSetup(
    ctx: ProviderContext,
    req: CardSetupRequest,
  ): Promise<{ redirectUrl: string; externalId: string }>;
  /** Verifies a callback came from the processor and reads it; null when it did not. */
  readCardWebhook(rawBody: string, headers: Headers): Promise<CardSetupEvent | null>;
  /** A page that charges the amount once (nothing is saved). */
  createPurchase(
    ctx: ProviderContext,
    req: PurchaseRequest,
  ): Promise<{ redirectUrl: string; externalId: string }>;
  /** Verifies a purchase callback came from the processor and reads it; null when it did not or is not final. */
  readPurchaseWebhook(rawBody: string, headers: Headers): Promise<PurchaseEvent | null>;
}

export const CARD_SANDBOX_SIGNATURE_HEADER = 'x-rswim-card-signature';

export function signCardEvent(rawBody: string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/** The demo vault: its card page is ours, and its callbacks are signed like a real processor's would be. */
export class SandboxCardVault implements CardVault {
  constructor(private readonly secret: string) {}

  async createCardSetup(ctx: ProviderContext, req: CardSetupRequest) {
    const externalId = `sbx_setup_${createHash('sha256').update(ctx.idempotencyKey).digest('hex').slice(0, 16)}`;
    const url = new URL(req.sandboxUrl);
    url.searchParams.set('x', externalId);
    return { redirectUrl: url.toString(), externalId };
  }

  async createPurchase(ctx: ProviderContext, req: PurchaseRequest) {
    const externalId = `sbx_buy_${createHash('sha256').update(ctx.idempotencyKey).digest('hex').slice(0, 16)}`;
    const url = new URL(req.sandboxUrl);
    url.searchParams.set('x', externalId);
    return { redirectUrl: url.toString(), externalId };
  }

  async readPurchaseWebhook(rawBody: string, headers: Headers): Promise<PurchaseEvent | null> {
    const json = this.verified(rawBody, headers);
    if (json === null) return null;
    const parsed = PurchaseEvent.safeParse(json);
    return parsed.success ? parsed.data : null;
  }

  private verified(rawBody: string, headers: Headers): unknown {
    const sig = headers.get(CARD_SANDBOX_SIGNATURE_HEADER);
    if (!sig || !/^[0-9a-f]{64}$/.test(sig)) return null;
    const expected = Buffer.from(signCardEvent(rawBody, this.secret), 'hex');
    if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return null;
    try {
      return JSON.parse(rawBody) as unknown;
    } catch {
      return null;
    }
  }

  /** What the demo card page sends when the owner approves or declines (signed with the vault's secret). */
  signedEvent(event: CardSetupEvent | PurchaseEvent): { body: string; headers: Headers } {
    const body = JSON.stringify(event);
    return {
      body,
      headers: new Headers({ [CARD_SANDBOX_SIGNATURE_HEADER]: signCardEvent(body, this.secret) }),
    };
  }

  async readCardWebhook(rawBody: string, headers: Headers): Promise<CardSetupEvent | null> {
    const json = this.verified(rawBody, headers);
    if (json === null) return null;
    const parsed = CardSetupEvent.safeParse(json);
    return parsed.success ? parsed.data : null;
  }
}

/**
 * The platform's card vault, or null while none is live. A sandboxed process gets the demo vault (its secret is
 * `GROW_WEBHOOK_SECRET` when set); otherwise the platform's Cardcom terminal once `PLATFORM_CARDCOM_TERMINAL_NUMBER`
 * and `PLATFORM_CARDCOM_API_NAME` are set (`PLATFORM_CARDCOM_API_PASSWORD` for refunds).
 */
export function platformCardVault(
  env: Record<string, string | undefined> = process.env,
): CardVault | null {
  if (gatewaySandbox(env))
    return new SandboxCardVault(env.GROW_WEBHOOK_SECRET ?? 'sandbox-card-vault');
  const cardcom = platformCardcomCredentials(env);
  if (cardcom) return new CardcomCardVault(cardcom);
  return null;
}
