/**
 * Provider interfaces (brief §4.2). Adapters (GHL, Grow, Green Invoice, WhatsApp Cloud API) implement these
 * in later phases, so a tenant can swap providers without touching domain code.
 * Every call takes an idempotency key: adapters must make retries safe.
 */
import type { Agorot } from '@rswim/money';

export interface ProviderContext {
  organizationId: string;
  idempotencyKey: string;
}

// ─── Messaging (Phase 5): WhatsApp via GHL now, Cloud API later ──────────────
export interface OutboundMessage {
  toPhoneE164: string;
  /**
   * Approved template for messages outside the 24h window; free text inside it. GHL names it by id; Meta's Cloud API
   * by name, with the body's {{1}}, {{2}}… values in order.
   */
  template?: { id: string; variables: Record<string, string>; values?: string[] };
  text?: string;
  locale: 'he' | 'en';
}
export interface MessagingProvider {
  /**
   * True when the sender itself must respect WhatsApp's 24-hour window (Meta's Cloud API): outside it, only an
   * approved template may go, and the dispatcher picks one or blocks the message. GHL decides by itself.
   */
  readonly window?: boolean;
  send(ctx: ProviderContext, message: OutboundMessage): Promise<{ providerMessageId: string }>;
}

// ─── Payments (Phase 4): Grow (Meshulam) ─────────────────────────────────────
export interface PaymentLinkRequest {
  householdId: string;
  amount: Agorot;
  description: string;
  /** Printed on the link, e.g. how a trial fee is offset (brief §1.3). */
  termsText?: string;
}
export interface ChargeResult {
  externalPaymentId: string;
  /** Grow answers a token charge at once; `pending` means the result arrives by webhook. */
  status: 'succeeded' | 'failed' | 'pending';
  failureReason?: string;
  /** The tax document the processor issued by itself on this charge, when it did (we then issue none). */
  document?: ProcessorDocument;
}
export interface ProcessorDocument {
  documentId: string;
  number: string;
  pdfUrl: string;
}
export interface PaymentProvider {
  /** Charges a standing order's card token for this month's statement. */
  chargeStandingOrder(
    ctx: ProviderContext,
    req: { mandateId: string; amount: Agorot; description: string },
  ): Promise<ChargeResult>;
  createPaymentLink(
    ctx: ProviderContext,
    req: PaymentLinkRequest,
  ): Promise<{ url: string; externalId: string }>;
  createStandingOrder(
    ctx: ProviderContext,
    req: { householdId: string; amount: Agorot; dayOfMonth: number },
  ): Promise<{ mandateId: string }>;
  cancelStandingOrder(ctx: ProviderContext, mandateId: string): Promise<void>;
  refund(
    ctx: ProviderContext,
    req: { externalPaymentId: string; amount: Agorot },
  ): Promise<{ externalRefundId: string }>;
}

// ─── Invoicing (Phase 4): Green Invoice / iCount ─────────────────────────────
export interface FiscalLine {
  description: string;
  amount: Agorot;
  quantity: number;
}
export interface InvoicingProvider {
  issueInvoiceReceipt(
    ctx: ProviderContext,
    req: {
      client: { name: string; nationalId?: string; email?: string };
      lines: FiscalLine[];
      paymentMethod: string;
      notes?: string;
      /** The processor's id of the payment the document receipts (a Cardcom deal number), when it has one. */
      paymentReference?: string;
    },
  ): Promise<{ documentId: string; number: string; pdfUrl: string }>;
  issueCreditNote(
    ctx: ProviderContext,
    req: { originalDocumentId: string; lines: FiscalLine[] },
  ): Promise<{ documentId: string; number: string }>;
  /** A tax invoice (חשבונית מס) to an institution that pays later (Phase 8). */
  issueTaxInvoice(
    ctx: ProviderContext,
    req: {
      client: { name: string; nationalId?: string; email?: string };
      lines: FiscalLine[];
      dueOn: string;
      notes?: string;
    },
  ): Promise<{ documentId: string; number: string; pdfUrl: string }>;
  /** A receipt (קבלה) for a payment against an earlier tax invoice. */
  issueReceipt(
    ctx: ProviderContext,
    req: {
      client: { name: string; nationalId?: string; email?: string };
      invoiceDocumentId: string;
      amount: Agorot;
      paymentMethod: string;
    },
  ): Promise<{ documentId: string; number: string; pdfUrl: string }>;
}

// ─── CRM (Phase 1/5): GoHighLevel ─────────────────────────────────────────────
export interface CrmContact {
  externalId?: string;
  firstName: string;
  lastName: string;
  phoneE164?: string;
  email?: string;
  tags: string[];
  customFields: Record<string, string>;
}
export interface CrmProvider {
  upsertContact(ctx: ProviderContext, contact: CrmContact): Promise<{ externalId: string }>;
  moveOpportunity(ctx: ProviderContext, req: OpportunityMove): Promise<void>;
}

/** Where a contact's opportunity goes: a pipeline, its stage, and open (the default), won or lost. */
export interface OpportunityMove {
  contactExternalId: string;
  pipelineId: string;
  stageId: string;
  status?: 'open' | 'won' | 'lost';
}
export * from './arbox';
export * from './ghl';
export * from './grow';
export * from './gateways';
export * from './cardcom';
export * from './grow-gateway';
export * from './sumit';
export * from './payplus';
export * from './tranzila';
export * from './invoice4u';
export * from './grow-make';
export * from './morning-gateway';
export * from './morning';
export * from './cards';
export * from './fakes';
export * from './messaging';
export * from './meta-signup';
export * from './copilot';
export * from './insights';

// ─── DNS (Phase 10): custom domain verification ─────────────────────────────
export interface DnsResolver {
  /** TXT records of a name, each as its chunks; throws or returns [] when there are none. */
  resolveTxt(name: string): Promise<string[][]>;
}
export * from './dns';
export * from './storage';
export * from './supabase';
export * from './columns';
export * from './contacts-ai';
export * from './whatsapp-scan-ai';
export * from './sheets-ai';
export * from './rows-ai';
export * from './usage';
export * from './push';
