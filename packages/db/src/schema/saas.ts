/**
 * Phase 10 SaaS: plans and subscriptions, the platform's own invoices to schools, custom domains and the template
 * marketplace. Plans and templates are platform-wide; the rest belongs to one school. A school without a
 * subscription row (R-SWIM itself before Phase 10) has no limits.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  AI_FEATURES,
  DOMAIN_STATUSES,
  PLAN_FEATURES,
  PLATFORM_INVOICE_STATUSES,
  ORG_EXTRAS,
  SUBSCRIPTION_STATUSES,
  TENANT_DATABASE_PROVIDERS,
  TENANT_DATABASE_STATUSES,
  TEMPLATE_KINDS,
  TEMPLATE_STATUSES,
} from '@rswim/contracts';
import { createdAt, id, inList, orgId, updatedAt } from './_helpers';
import { organizations } from './tenancy';

export const plans = pgTable(
  'plans',
  {
    code: text('code').primaryKey(),
    nameHe: text('name_he').notNull(),
    nameEn: text('name_en').notNull(),
    priceAgorot: integer('price_agorot').notNull(),
    /** null = unlimited. */
    maxStudents: integer('max_students'),
    maxStaff: integer('max_staff'),
    maxVenues: integer('max_venues'),
    features: text('features')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    trialDays: smallint('trial_days').notNull().default(14),
    /** The owner is reminded this many days before the trial ends and the first charge. */
    trialReminderDays: smallint('trial_reminder_days').notNull().default(3),
    /** Days a declined school stays past due before it is suspended. */
    graceDays: smallint('grace_days').notNull().default(10),
    /** A declined charge is tried again every this many days, at most `maxChargeAttempts` times. */
    retryEveryDays: smallint('retry_every_days').notNull().default(3),
    maxChargeAttempts: smallint('max_charge_attempts').notNull().default(4),
    /** AI actions (rows of `ai_usage`) a school may run in a calendar month. null = no cap. */
    aiMonthlyActions: integer('ai_monthly_actions'),
    /** The month's AI actions while the school is on its free trial (fix plan, item 4). null = `aiMonthlyActions`. */
    aiTrialActions: integer('ai_trial_actions'),
    /**
     * The owner's assistant's own monthly limit, on top of the AI allowance (migration 0123): questions (rows of
     * `ai_usage` with feature `copilot`) and what they may cost the platform, in millionths of a dollar. null = none.
     */
    copilotMonthlyQuestions: integer('copilot_monthly_questions'),
    copilotMonthlyMicros: bigint('copilot_monthly_micros', { mode: 'number' }),
    /**
     * The pack of more questions the owner may buy when the month's run out (migrations 0124, 0126): its questions,
     * the cost it adds to the month's ceiling (micro-USD), its price (paid at once) and how many a month. null = none.
     */
    copilotPackQuestions: integer('copilot_pack_questions'),
    copilotPackMicros: bigint('copilot_pack_micros', { mode: 'number' }),
    copilotPackPriceAgorot: integer('copilot_pack_price_agorot'),
    copilotPackMax: smallint('copilot_pack_max'),
    /** More AI actions for the month, bought and paid at once (migration 0126). null actions = none. */
    aiPackActions: integer('ai_pack_actions'),
    aiPackPriceAgorot: integer('ai_pack_price_agorot'),
    aiPackMax: smallint('ai_pack_max'),
    /**
     * The plan's standing-order link in Morning (its fixed monthly price), set by a platform admin. While it is set the
     * owner opens her standing order there instead of saving a card (migration 0113).
     */
    standingOrderUrl: text('standing_order_url'),
    /**
     * The VAT added on top of `price_agorot`, in hundredths of a percent (1800 = 18%); 0 = the price includes VAT
     * (migration 0130). Plan prices are before VAT since Pit 2026-12-29.
     */
    vatBasisPoints: smallint('vat_basis_points').notNull().default(0),
    active: boolean('active').notNull().default(true),
    sortOrder: smallint('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    check('plans_price_check', sql`${t.priceAgorot} >= 0`),
    check('plans_ai_actions_check', sql`${t.aiMonthlyActions} >= 0`),
    check('plans_ai_trial_actions_check', sql`${t.aiTrialActions} >= 0`),
    check('plans_copilot_questions_check', sql`${t.copilotMonthlyQuestions} >= 0`),
    check('plans_copilot_micros_check', sql`${t.copilotMonthlyMicros} >= 0`),
    check(
      'plans_copilot_pack_check',
      sql.raw(
        '(copilot_pack_questions is null) = (copilot_pack_price_agorot is null) and coalesce(copilot_pack_questions, 1) > 0 and coalesce(copilot_pack_micros, 0) >= 0 and coalesce(copilot_pack_price_agorot, 1) > 0 and coalesce(copilot_pack_max, 1) > 0',
      ),
    ),
    check(
      'plans_ai_pack_check',
      sql.raw(
        '(ai_pack_actions is null) = (ai_pack_price_agorot is null) and coalesce(ai_pack_actions, 1) > 0 and coalesce(ai_pack_price_agorot, 1) > 0 and coalesce(ai_pack_max, 1) > 0',
      ),
    ),
    check('plans_vat_check', sql.raw('vat_basis_points between 0 and 10000')),
    check('plans_trial_reminder_days_check', sql`${t.trialReminderDays} >= 0`),
    check('plans_standing_order_url_check', sql.raw(`standing_order_url ~ '^https://[^\\s]+$'`)),
    check('plans_features_check', sql.raw(`features <@ array[${inList(PLAN_FEATURES)}]::text[]`)),
  ],
);

export const orgSubscriptions = pgTable(
  'org_subscriptions',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planCode: text('plan_code')
      .notNull()
      .references(() => plans.code),
    status: text('status').notNull().default('trialing'),
    trialEndsOn: date('trial_ends_on'),
    /** The school's standing payment authorization with the platform's payment provider. */
    mandateId: text('mandate_id'),
    /** The saved card's last digits (the card itself stays at the processor). */
    cardLast4: text('card_last4'),
    cardSavedAt: timestamp('card_saved_at', { withTimezone: true }),
    pastDueSince: date('past_due_since'),
    /** The last day the school is served after its owner cancelled; null = renews every month. */
    cancelsOn: date('cancels_on'),
    /** Who the tax invoice is made out to (defaults: the school's name, the owner's email). */
    billingName: text('billing_name'),
    billingTaxId: text('billing_tax_id'),
    billingEmail: text('billing_email'),
    /** The plan whose Morning standing order a platform admin confirmed, and since when (migration 0113). */
    standingOrderPlan: text('standing_order_plan'),
    standingOrderSince: date('standing_order_since'),
    /** The plan the owner said she opened a standing order for, and when (`owner_report_standing_order`). */
    standingOrderReportedPlan: text('standing_order_reported_plan'),
    standingOrderReportedOn: date('standing_order_reported_on'),
    /** Options the platform turned on for this business alone (ORG_EXTRAS), e.g. the GHL bridge. */
    extras: text('extras')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check(
      'org_subscriptions_status_check',
      sql.raw(`status in (${inList(SUBSCRIPTION_STATUSES)})`),
    ),
    check(
      'org_subscriptions_extras_check',
      sql.raw(`extras <@ array[${inList(ORG_EXTRAS)}]::text[]`),
    ),
  ],
);

/** The platform's monthly bill to a school. One per school and month; corrections void and reissue. */
export const platformInvoices = pgTable(
  'platform_invoices',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    /** First day of the billed month. */
    period: date('period').notNull(),
    /** The first day billed: the 1st, or the day after the trial for a prorated first month. */
    coversFrom: date('covers_from').notNull(),
    planCode: text('plan_code').notNull(),
    amountAgorot: integer('amount_agorot').notNull(),
    /** The part of the amount for the assistant's packs bought the month before (migration 0124). */
    packsAgorot: integer('packs_agorot').notNull().default(0),
    /** The VAT included in the amount (migration 0130); 0 for a school whose price includes VAT. */
    vatAgorot: integer('vat_agorot').notNull().default(0),
    status: text('status').notNull().default('open'),
    attempts: smallint('attempts').notNull().default(0),
    lastAttemptOn: date('last_attempt_on'),
    externalPaymentId: text('external_payment_id'),
    failureCode: text('failure_code'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    /** The tax invoice-receipt for the payment (Morning). */
    documentId: text('document_id'),
    documentNumber: text('document_number'),
    documentUrl: text('document_url'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('platform_invoices_org_id').on(t.organizationId, t.id),
    unique('platform_invoices_org_period').on(t.organizationId, t.period),
    check('platform_invoices_amount_check', sql`${t.amountAgorot} >= 0`),
    check(
      'platform_invoices_packs_check',
      sql.raw('packs_agorot >= 0 and packs_agorot <= amount_agorot'),
    ),
    check(
      'platform_invoices_vat_check',
      sql.raw('vat_agorot >= 0 and vat_agorot <= amount_agorot'),
    ),
    check(
      'platform_invoices_status_check',
      sql.raw(`status in (${inList(PLATFORM_INVOICE_STATUSES)})`),
    ),
  ],
);

/** One visit of the owner to the processor's card page; its callback saves the card on this row's school only. */
export const platformCardSetups = pgTable(
  'platform_card_setups',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('open'),
    externalId: text('external_id'),
    failureReason: text('failure_reason'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    index('platform_card_setups_org').on(t.organizationId, t.createdAt),
    check('platform_card_setups_status_check', sql`${t.status} in ('open', 'saved', 'failed')`),
  ],
);

/** A school's own host name (white label). Verified by a DNS TXT record `_rswim.<host>` holding the token. */
export const orgDomains = pgTable(
  'org_domains',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    host: text('host').notNull().unique(),
    status: text('status').notNull().default('pending'),
    token: text('token').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('org_domains_org_id').on(t.organizationId, t.id),
    check('org_domains_status_check', sql.raw(`status in (${inList(DOMAIN_STATUSES)})`)),
    check(
      'org_domains_host_check',
      sql`${t.host} ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'`,
    ),
  ],
);

/** Shared starting points other schools can install: regulations, a catalog with prices, message wording. */
export const templates = pgTable(
  'templates',
  {
    id: id(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('draft'),
    name: text('name').notNull(),
    description: text('description'),
    payload: jsonb('payload').notNull(),
    /** The school that shared it; null for the platform's own. */
    sourceOrganizationId: uuid('source_organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    createdBy: uuid('created_by'),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('templates_status_kind').on(t.status, t.kind),
    check('templates_kind_check', sql.raw(`kind in (${inList(TEMPLATE_KINDS)})`)),
    check('templates_status_check', sql.raw(`status in (${inList(TEMPLATE_STATUSES)})`)),
  ],
);

export const templateInstalls = pgTable(
  'template_installs',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'cascade' }),
    installedBy: uuid('installed_by'),
    /** What the install created (policy version id, price list id, programs added, templates updated). */
    result: jsonb('result').notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    unique('template_installs_org_id').on(t.organizationId, t.id),
    index('template_installs_org').on(t.organizationId, t.createdAt),
  ],
);

/**
 * Platform-wide switches (control plane). `new_school_database`: 'shared' | 'dedicated'. In a school's own
 * database the single row `database_role = 'tenant'` marks it as one, so its triggers report changes upward.
 */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: updatedAt(),
});

/**
 * Control plane only: the school's own database. The connection string (with its password) is sealed with a key
 * derived from RSWIM_MASTER_KEY; it is never shown and never leaves the server.
 */
export const tenantDatabases = pgTable(
  'tenant_databases',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    status: text('status').notNull().default('requested'),
    /** Supabase project ref (or the local database's name). */
    projectRef: text('project_ref'),
    region: text('region'),
    connectionSealed: text('connection_sealed'),
    attempts: smallint('attempts').notNull().default(0),
    lastError: text('last_error'),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'tenant_databases_status_check',
      sql.raw(`status in (${inList(TENANT_DATABASE_STATUSES)})`),
    ),
    check(
      'tenant_databases_provider_check',
      sql.raw(`provider in (${inList(TENANT_DATABASE_PROVIDERS)})`),
    ),
    unique('tenant_databases_project_ref').on(t.projectRef),
  ],
);

/**
 * Control plane only: who belongs to a school whose data lives in its own database. The school's database keeps
 * the real memberships (with their guardian and staff links); this copy is what sign-in reads to issue a token.
 */
export const directoryMemberships = pgTable(
  'directory_memberships',
  {
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(), // FK to auth.users added in SQL
    role: text('role').notNull(),
    permissions: text('permissions')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: text('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId] }),
    index('directory_memberships_user').on(t.userId),
  ],
);

/**
 * One piece of AI work for a school (SaaS stage 6): which feature, which model, the tokens and what it cost in
 * millionths of a dollar. Append-only; the month's count is held against the plan's `ai_monthly_actions`.
 */
/**
 * A pack of more questions for the owner's assistant (migration 0124): bought by the owner for the month (`period`, its
 * 1st), it raises that month's limit, and the next month's invoice charges it (`invoiceId`). Never deleted.
 */
/**
 * The packs a school bought on their own (migrations 0124, 0126): more questions for the owner's assistant or more AI
 * actions for the month, each paid at once on the platform's payment page. The database fills a pack from the plan;
 * it counts for its month only once the processor confirmed the payment (`status = 'paid'`).
 */
export const copilotPacks = pgTable(
  'copilot_packs',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('questions'),
    period: date('period').notNull(),
    questions: integer('questions'),
    actions: integer('actions'),
    micros: bigint('micros', { mode: 'number' }),
    priceAgorot: integer('price_agorot').notNull(),
    boughtBy: uuid('bought_by').notNull(),
    status: text('status').notNull().default('pending'),
    /** The processor's payment page, and its payment once confirmed. */
    externalId: text('external_id'),
    paymentId: text('payment_id'),
    paidAgorot: integer('paid_agorot'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    failure: text('failure'),
    /** The receipt for the payment (the platform's Morning). */
    documentNumber: text('document_number'),
    documentUrl: text('document_url'),
    invoiceId: uuid('invoice_id'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('copilot_packs_org_id').on(t.organizationId, t.id),
    index('copilot_packs_period').on(t.organizationId, t.period),
    index('copilot_packs_paid')
      .on(t.organizationId, t.kind, t.period)
      .where(sql`status = 'paid'`),
    foreignKey({
      name: 'copilot_packs_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [platformInvoices.organizationId, platformInvoices.id],
    }),
    check('copilot_packs_kind_check', sql.raw(`kind in ('questions', 'actions')`)),
    check('copilot_packs_status_check', sql.raw(`status in ('pending', 'paid', 'failed')`)),
    check(
      'copilot_packs_amounts_check',
      sql.raw(
        "price_agorot > 0 and coalesce(micros, 0) >= 0 and case kind when 'questions' then questions > 0 and actions is null else actions > 0 and questions is null end",
      ),
    ),
    check(
      'copilot_packs_paid_check',
      sql.raw(
        "(status = 'paid') = (paid_at is not null) and (status <> 'paid' or paid_agorot = price_agorot)",
      ),
    ),
  ],
);

export const aiUsage = pgTable(
  'ai_usage',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    feature: text('feature').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('ai_usage_org_id').on(t.organizationId, t.id),
    index('ai_usage_month').on(t.organizationId, t.createdAt),
    check('ai_usage_feature_check', sql.raw(`feature in (${inList(AI_FEATURES)})`)),
    check(
      'ai_usage_tokens_check',
      sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.cacheReadTokens} >= 0 and ${t.cacheWriteTokens} >= 0 and ${t.costMicros} >= 0`,
    ),
  ],
);

/**
 * Control plane only: a platform admin working inside a school (support access, `/platform` → "enter the school").
 * Each row is one visit: who, which school, when it began and ended, and whether the visit added the admin's owner
 * membership (removed again on the way out, or put back to what it was before).
 */
export const platformSupportSessions = pgTable(
  'platform_support_sessions',
  {
    id: id(),
    userId: uuid('user_id').notNull(), // FK to auth.users added in SQL
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** The membership the admin had there before the visit (null: none), restored when the visit ends. */
    priorRole: text('prior_role'),
    priorStatus: text('prior_status'),
    addedMembership: boolean('added_membership').notNull().default(false),
  },
  (t) => [
    index('platform_support_sessions_user').on(t.userId),
    index('platform_support_sessions_org').on(t.organizationId, t.startedAt),
  ],
);
