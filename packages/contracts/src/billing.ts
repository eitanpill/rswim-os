import { z } from 'zod';

/** Billing, payments and receipts (brief §5 "Money", §6.7). Amounts are integer agorot everywhere. */

/**
 * A ledger entry's kind. Amounts are signed: positive is owed by the family (charge, refund paid out to them),
 * negative reduces what they owe (discount, credit, payment, write-off). Adjustments may go either way.
 */
export const LEDGER_ENTRY_TYPES = [
  'charge',
  'discount',
  'credit',
  'payment',
  'refund',
  'write_off',
  'adjustment',
] as const;
export const LedgerEntryType = z.enum(LEDGER_ENTRY_TYPES);
export type LedgerEntryType = z.infer<typeof LedgerEntryType>;

/** Where an entry came from. */
export const LEDGER_SOURCES = [
  'billing_run',
  'manual',
  'trial_offset',
  'closure_credit',
  'payment',
  'refund',
  'reversal',
  /** A balance brought in from the business's previous system (a file import). */
  'import',
] as const;
export const LedgerSource = z.enum(LEDGER_SOURCES);
export type LedgerSource = z.infer<typeof LedgerSource>;

/** What a billing run line charges for. */
export const BILLING_LINE_KINDS = [
  'seat',
  'slots',
  'package',
  'trial',
  'sibling_discount',
] as const;
export const BillingLineKind = z.enum(BILLING_LINE_KINDS);
export type BillingLineKind = z.infer<typeof BillingLineKind>;

/** A run is drafted, reviewed, then posted to the ledger (approving posts it) or discarded. */
export const BILLING_RUN_STATUSES = ['draft', 'posted', 'discarded'] as const;
export const BillingRunStatus = z.enum(BILLING_RUN_STATUSES);
export type BillingRunStatus = z.infer<typeof BillingRunStatus>;

/** What the pre-run review flags (brief §6.7). */
export const ANOMALY_KINDS = [
  'charge_without_enrollment',
  'enrollment_without_charge',
  'duplicate_mandate',
  'missing_mandate',
  'amount_changed',
] as const;
export const AnomalyKind = z.enum(ANOMALY_KINDS);
export type AnomalyKind = z.infer<typeof AnomalyKind>;

export const PAYMENT_METHODS = [
  'credit_card',
  'standing_order',
  'bit',
  'paybox',
  'cash',
  'bank_transfer',
  'cheque',
  'other',
] as const;
export const PaymentMethod = z.enum(PAYMENT_METHODS);
export type PaymentMethod = z.infer<typeof PaymentMethod>;

/** Methods the office records by hand (the rest come from the payment provider). */
export const MANUAL_PAYMENT_METHODS = [
  'bit',
  'paybox',
  'cash',
  'bank_transfer',
  'cheque',
  'other',
] as const satisfies readonly PaymentMethod[];

export const PAYMENT_STATUSES = ['pending', 'succeeded', 'failed', 'cancelled'] as const;
export const PaymentStatus = z.enum(PAYMENT_STATUSES);
export type PaymentStatus = z.infer<typeof PaymentStatus>;

/** `payment` collects money; `refund` returns it (through the provider, or off-platform with proof). */
export const PAYMENT_KINDS = ['payment', 'refund'] as const;
export const PaymentKind = z.enum(PAYMENT_KINDS);
export type PaymentKind = z.infer<typeof PaymentKind>;

/** `failing`: the last charge failed and a dunning case is open. */
export const STANDING_ORDER_STATUSES = ['active', 'failing', 'cancelled'] as const;
export const StandingOrderStatus = z.enum(STANDING_ORDER_STATUSES);
export type StandingOrderStatus = z.infer<typeof StandingOrderStatus>;
/**
 * The provider of a standing order brought in from the processor's own list (the smart import): the processor keeps
 * charging it by itself, so the runs never charge it and the family is not asked for a link or a new signature.
 */
export const IMPORTED_MANDATE_PROVIDER = 'imported';

export const PAYMENT_LINK_STATUSES = ['open', 'paid', 'cancelled'] as const;
export const PaymentLinkStatus = z.enum(PAYMENT_LINK_STATUSES);
export type PaymentLinkStatus = z.infer<typeof PaymentLinkStatus>;

export const FISCAL_DOCUMENT_KINDS = ['invoice_receipt', 'credit_note'] as const;
export const FiscalDocumentKind = z.enum(FISCAL_DOCUMENT_KINDS);
export type FiscalDocumentKind = z.infer<typeof FiscalDocumentKind>;

export const FISCAL_DOCUMENT_STATUSES = ['pending', 'issued', 'failed'] as const;
export const FiscalDocumentStatus = z.enum(FISCAL_DOCUMENT_STATUSES);
export type FiscalDocumentStatus = z.infer<typeof FiscalDocumentStatus>;

/** `open`: retrying; `escalated`: the owner has it; `resolved`: paid; `written_off`: given up. */
export const DUNNING_STATUSES = ['open', 'escalated', 'resolved', 'written_off'] as const;
export const DunningStatus = z.enum(DUNNING_STATUSES);
export type DunningStatus = z.infer<typeof DunningStatus>;

export const REIMBURSEMENT_KINDS = [
  'ministry_of_defense',
  'insurance',
  'reservists',
  'employer',
  'other',
] as const;
export const ReimbursementKind = z.enum(REIMBURSEMENT_KINDS);
export type ReimbursementKind = z.infer<typeof ReimbursementKind>;

/** How a household prefers to pay. `standing_order` follows billing.method_required; the rest get a link or pay by hand. */
export const PREFERRED_METHODS = ['standing_order', 'payment_link', 'manual'] as const;
export const PreferredMethod = z.enum(PREFERRED_METHODS);
export type PreferredMethod = z.infer<typeof PreferredMethod>;

export const FREEZE_STATUSES = ['requested', 'approved', 'rejected', 'cancelled'] as const;
export const FreezeStatus = z.enum(FREEZE_STATUSES);
export type FreezeStatus = z.infer<typeof FreezeStatus>;

export const FREEZE_REASONS = ['medical', 'vacation', 'other'] as const;
export const FreezeReason = z.enum(FREEZE_REASONS);
export type FreezeReason = z.infer<typeof FreezeReason>;

/** A family's own request from the portal, processed by the worker with the office's rules (Phase 7). */
export const PORTAL_REQUEST_KINDS = ['freeze', 'cancellation'] as const;
export const PortalRequestKind = z.enum(PORTAL_REQUEST_KINDS);
export type PortalRequestKind = z.infer<typeof PortalRequestKind>;
export const PORTAL_REQUEST_STATUSES = ['pending', 'done', 'refused', 'withdrawn'] as const;
export const PortalRequestStatus = z.enum(PORTAL_REQUEST_STATUSES);
export type PortalRequestStatus = z.infer<typeof PortalRequestStatus>;

/** Why a family leaves (brief §6.14 churn reasons), asked on every cancellation. */
export const CHURN_REASONS = [
  'cold_water',
  'schedule',
  'fear',
  'moving',
  'cost',
  'level_done',
  'other',
] as const;
export const ChurnReason = z.enum(CHURN_REASONS);
export type ChurnReason = z.infer<typeof ChurnReason>;

export const CANCELLATION_STATUSES = ['active', 'withdrawn'] as const;
export const CancellationStatus = z.enum(CANCELLATION_STATUSES);
export type CancellationStatus = z.infer<typeof CancellationStatus>;

/**
 * Text printed on legal documents (invoice-receipts). It is fiscal content sent to the invoicing provider in Hebrew
 * whatever the reader's UI language, not interface text; a reimbursement profile adds its own wording on top.
 */
export const FISCAL_TEXT_HE = {
  methods: {
    credit_card: 'כרטיס אשראי',
    standing_order: 'הוראת קבע (כרטיס אשראי)',
    bit: 'ביט',
    paybox: 'פייבוקס',
    cash: 'מזומן',
    bank_transfer: 'העברה בנקאית',
    cheque: 'המחאה',
    other: 'אחר',
  } satisfies Record<PaymentMethod, string>,
  sessionDates: 'תאריכי המפגשים',
  nationalId: 'ת.ז.',
  prepayment: 'תשלום על חשבון (יתרת זכות)',
  period: 'חודש',
} as const;

/** "YYYY-MM": a billing period (a calendar month in Israel). */
export const BillingPeriod = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'forms.errors.period');
export type BillingPeriod = z.infer<typeof BillingPeriod>;

/** An Israeli ID number (9 digits with the check digit; shorter ones are left-padded with zeros). */
export function isValidIsraeliId(raw: string): boolean {
  const s = raw.trim();
  if (!/^\d{5,9}$/.test(s)) return false;
  const digits = s.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const d = Number(digits[i]) * ((i % 2) + 1);
    sum += d > 9 ? d - 9 : d;
  }
  return sum % 10 === 0;
}

// ─── The business's own payment processor (סליקה), connected in-app ─────────

/**
 * Processors a business can connect. `fake` is the demo processor (local, CI, the live demo). Real adapters plug in
 * behind the same interface (`@rswim/integrations` gateways), one per processor.
 */
export const PAYMENT_GATEWAY_KINDS = [
  'grow',
  'cardcom',
  'sumit',
  'tranzila',
  'payplus',
  'morning',
  'invoice4u',
  'grow_make',
  'fake',
] as const;
export const PaymentGatewayKind = z.enum(PAYMENT_GATEWAY_KINDS);
export type PaymentGatewayKind = z.infer<typeof PaymentGatewayKind>;

/** How a customer can pay on the checkout page: a card, Bit, or by setting up a standing order (הוראת קבע). */
export const CHECKOUT_METHODS = ['card', 'bit', 'standing_order'] as const;
export const CheckoutMethod = z.enum(CHECKOUT_METHODS);
export type CheckoutMethod = z.infer<typeof CheckoutMethod>;

/** Where a business issues its receipts (its own account; docs/payments/MORNING.md). */
export const INVOICING_PROVIDERS = ['morning'] as const;
export const InvoicingProviderKind = z.enum(INVOICING_PROVIDERS);
export type InvoicingProviderKind = z.infer<typeof InvoicingProviderKind>;

export const PAYMENT_CONNECTION_STATUSES = ['connected', 'failed', 'disconnected'] as const;
export const PaymentConnectionStatus = z.enum(PAYMENT_CONNECTION_STATUSES);
export type PaymentConnectionStatus = z.infer<typeof PaymentConnectionStatus>;

/**
 * What a checkout pays for: a family's balance or link (`household`), only a standing order for future months
 * (`mandate`), a dive booking, a dive pass, a lodging stay, or the owner's own test payment while the processor is in
 * test mode (`test`: settles nothing).
 */
export const CHECKOUT_PURPOSES = [
  'household',
  'mandate',
  'dive_booking',
  'dive_pass',
  'lodging_stay',
  'test',
] as const;

/** The owner's test payment in test mode: ₪1, on the processor's sandbox (no real money). */
export const TEST_CHECKOUT_AGOROT = 100;

/** What a processor callback came to, as the owner's callback log shows it. */
export const PAYMENT_WEBHOOK_OUTCOMES = [
  'paid',
  'already',
  'failed',
  'mismatch',
  'unknown',
  'duplicate',
  'rejected',
  'bad_key',
  'not_configured',
  'error',
] as const;
export const PaymentWebhookOutcome = z.enum(PAYMENT_WEBHOOK_OUTCOMES);
export type PaymentWebhookOutcome = z.infer<typeof PaymentWebhookOutcome>;
export const CheckoutPurpose = z.enum(CHECKOUT_PURPOSES);
export type CheckoutPurpose = z.infer<typeof CheckoutPurpose>;

export const CHECKOUT_STATUSES = ['open', 'paid', 'failed', 'expired', 'cancelled'] as const;
export const CheckoutStatus = z.enum(CHECKOUT_STATUSES);
export type CheckoutStatus = z.infer<typeof CheckoutStatus>;
