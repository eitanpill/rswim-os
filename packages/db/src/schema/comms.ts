import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  BLOCK_REASONS,
  BOT_HANDOFF_REASONS,
  BOT_KNOWLEDGE_SOURCES,
  BOT_MODES,
  BOT_KNOWLEDGE_STATUSES,
  BOT_REPLY_OUTCOMES,
  BOT_REVIEWS,
  BROADCAST_STATUSES,
  GHL_BRIDGE_MODES,
  GHL_BRIDGE_STATUSES,
  HOLD_REASONS,
  INBOUND_INTENTS,
  INBOUND_STATUSES,
  MESSAGE_CHANNELS,
  MESSAGE_STATUSES,
  PUSH_PLATFORMS,
  TEMPLATE_KEYS,
  WHATSAPP_CONNECTION_SOURCES,
  WHATSAPP_CONNECTION_STATUSES,
  TRIAGE_ACTION_KINDS,
  TRIAGE_ACTION_STATUSES,
} from '@rswim/contracts';
import { bytea, createdAt, id, inList, orgId, updatedAt } from './_helpers';
import { organizations } from './tenancy';

/** The text of every message the school sends, per organization and language. Keys are fixed; the owner edits bodies. */
export const messageTemplates = pgTable(
  'message_templates',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    locale: text('locale').notNull().default('he'),
    channel: text('channel').notNull().default('whatsapp'),
    /** `{{variable}}` placeholders; a message with a missing variable is blocked, never sent half-filled. */
    body: text('body').notNull(),
    /** The approved WhatsApp template in GHL, for messages outside the 24-hour window. */
    ghlTemplateId: text('ghl_template_id'),
    /** The approved template on Meta's Cloud API (WhatsApp W5): its name, and our variables for its {{1}}, {{2}}… */
    metaName: text('meta_name'),
    metaParams: text('meta_params')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Meta's review of that template (W10): its id there, its status (PENDING, APPROVED, REJECTED…) and a refusal. */
    metaTemplateId: text('meta_template_id'),
    metaStatus: text('meta_status'),
    metaError: text('meta_error'),
    metaSubmittedAt: timestamp('meta_submitted_at', { withTimezone: true }),
    active: boolean('active').notNull().default(true),
    updatedBy: uuid('updated_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('message_templates_org_id').on(t.organizationId, t.id),
    unique('message_templates_key_locale').on(t.organizationId, t.key, t.locale),
    check('message_templates_key_check', sql.raw(`key in (${inList(TEMPLATE_KEYS)})`)),
    check('message_templates_locale_check', sql`${t.locale} in ('he', 'en')`),
    check('message_templates_channel_check', sql.raw(`channel in (${inList(MESSAGE_CHANNELS)})`)),
  ],
);

/** Which domain event sends which template. The owner turns each one on or off. */
export const automationRules = pgTable(
  'automation_rules',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    templateKey: text('template_key').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    delayMin: integer('delay_min').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('automation_rules_org_id').on(t.organizationId, t.id),
    unique('automation_rules_event').on(t.organizationId, t.eventType),
    check('automation_rules_template_check', sql.raw(`template_key in (${inList(TEMPLATE_KEYS)})`)),
    check('automation_rules_delay_check', sql`${t.delayMin} between 0 and 10080`),
  ],
);

/** A message to a segment of families: a template or free text, now or at a set time. */
export const broadcasts = pgTable(
  'broadcasts',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    segment: jsonb('segment').notNull().default({}),
    templateKey: text('template_key'),
    body: text('body'),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    status: text('status').notNull().default('draft'),
    /** { recipients, queued, blocked } once sent. */
    counts: jsonb('counts').notNull().default({}),
    createdBy: uuid('created_by'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('broadcasts_org_id').on(t.organizationId, t.id),
    check('broadcasts_status_check', sql.raw(`status in (${inList(BROADCAST_STATUSES)})`)),
    check(
      'broadcasts_content_check',
      sql`${t.templateKey} is not null or coalesce(${t.body}, '') <> ''`,
    ),
  ],
);

/**
 * The outbound log and queue: every message the system meant to send, whatever happened to it. queued → sent or
 * failed; held waits for its send window; blocked never goes out and says why.
 */
export const messages = pgTable(
  'messages',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    guardianId: uuid('guardian_id'),
    householdId: uuid('household_id'),
    toPhoneE164: text('to_phone_e164'),
    channel: text('channel').notNull().default('whatsapp'),
    templateKey: text('template_key').notNull(),
    locale: text('locale').notNull().default('he'),
    /** The rendered text (null when a variable was missing). */
    body: text('body'),
    status: text('status').notNull(),
    notBefore: timestamp('not_before', { withTimezone: true }).notNull().defaultNow(),
    holdReason: text('hold_reason'),
    blockReason: text('block_reason'),
    /** The decision's explanation ({ code, params }). */
    explanation: jsonb('explanation'),
    error: text('error'),
    attempts: smallint('attempts').notNull().default(0),
    sourceEventId: uuid('source_event_id'),
    sourceEventType: text('source_event_type'),
    broadcastId: uuid('broadcast_id'),
    inboundMessageId: uuid('inbound_message_id'),
    providerMessageId: text('provider_message_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    /** The template's variables as rendered, for an approved Meta template outside the 24-hour window (W5). */
    vars: jsonb('vars'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Meta's delivery receipts (W5). */
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('messages_org_id').on(t.organizationId, t.id),
    unique('messages_idempotency').on(t.organizationId, t.idempotencyKey),
    index('messages_due').on(t.status, t.notBefore),
    index('messages_org_created').on(t.organizationId, t.createdAt),
    index('messages_household').on(t.householdId),
    check('messages_channel_check', sql.raw(`channel in (${inList(MESSAGE_CHANNELS)})`)),
    check('messages_template_check', sql.raw(`template_key in (${inList(TEMPLATE_KEYS)})`)),
    check('messages_status_check', sql.raw(`status in (${inList(MESSAGE_STATUSES)})`)),
    check(
      'messages_hold_check',
      sql.raw(`hold_reason is null or hold_reason in (${inList(HOLD_REASONS)})`),
    ),
    check(
      'messages_block_check',
      sql.raw(
        `(status = 'blocked') = (block_reason is not null) and (block_reason is null or block_reason in (${inList(BLOCK_REASONS)}))`,
      ),
    ),
    check('messages_sent_check', sql`(${t.status} = 'sent') = (${t.sentAt} is not null)`),
  ],
);

/** A family's (or anyone's) WhatsApp message, matched to a guardian when the phone is known, with its classification. */
export const inboundMessages = pgTable(
  'inbound_messages',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull().default('ghl'),
    externalId: text('external_id').notNull(),
    fromPhoneE164: text('from_phone_e164'),
    guardianId: uuid('guardian_id'),
    householdId: uuid('household_id'),
    staffMemberId: uuid('staff_member_id'),
    /** A number the business does not know yet: the lead it opened (WhatsApp track, stage 1). */
    leadId: uuid('lead_id'),
    body: text('body').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    intent: text('intent').notNull(),
    confidence: smallint('confidence').notNull(),
    /** The full Classification (classifier, entities, signals). */
    classification: jsonb('classification').notNull(),
    status: text('status').notNull().default('new'),
    handledBy: uuid('handled_by'),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('inbound_messages_org_id').on(t.organizationId, t.id),
    unique('inbound_messages_external').on(t.organizationId, t.provider, t.externalId),
    index('inbound_messages_org_status').on(t.organizationId, t.status, t.receivedAt),
    index('inbound_messages_household').on(t.householdId),
    index('inbound_messages_lead').on(t.leadId),
    check('inbound_messages_intent_check', sql.raw(`intent in (${inList(INBOUND_INTENTS)})`)),
    check('inbound_messages_status_check', sql.raw(`status in (${inList(INBOUND_STATUSES)})`)),
    check('inbound_messages_confidence_check', sql`${t.confidence} between 0 and 100`),
  ],
);

/** The draft action an inbound message produced, approved or dismissed by the office with one tap. */
export const triageActions = pgTable(
  'triage_actions',
  {
    id: id(),
    organizationId: orgId(),
    inboundMessageId: uuid('inbound_message_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('pending'),
    /** The pre-filled form: { studentIds, date, sessionIds… } by kind. */
    payload: jsonb('payload').notNull().default({}),
    explanation: jsonb('explanation'),
    /** What approving created: { absenceNoticeIds… }. */
    result: jsonb('result'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('triage_actions_org_id').on(t.organizationId, t.id),
    foreignKey({
      name: 'triage_actions_inbound_fk',
      columns: [t.organizationId, t.inboundMessageId],
      foreignColumns: [inboundMessages.organizationId, inboundMessages.id],
    }).onDelete('cascade'),
    uniqueIndex('triage_actions_one_pending')
      .on(t.inboundMessageId)
      .where(sql`status = 'pending'`),
    check('triage_actions_kind_check', sql.raw(`kind in (${inList(TRIAGE_ACTION_KINDS)})`)),
    check('triage_actions_status_check', sql.raw(`status in (${inList(TRIAGE_ACTION_STATUSES)})`)),
  ],
);

/**
 * What the parents' bot did with one family message: the answer it sent, or the summary it handed to the office.
 * One row per inbound message; the office marks answers good or bad.
 */
export const botReplies = pgTable(
  'bot_replies',
  {
    id: id(),
    organizationId: orgId(),
    inboundMessageId: uuid('inbound_message_id').notNull(),
    householdId: uuid('household_id'),
    /** A new customer's message (WhatsApp track W2): the lead the bot answered, instead of a family. */
    leadId: uuid('lead_id'),
    /** A freediving club's diver (WhatsApp track W6): the diver the bot answered. */
    diverId: uuid('diver_id'),
    outcome: text('outcome').notNull(),
    /** The model (or `fake:rules`, or `rules` when the bot did not ask a model). */
    model: text('model').notNull(),
    answer: text('answer'),
    handoffReason: text('handoff_reason'),
    /** For the office: what the family asked and what is missing, in a line or two. */
    handoffSummary: text('handoff_summary'),
    /** The knowledge entries the answer leaned on. */
    knowledgeIds: jsonb('knowledge_ids').notNull().default([]),
    /** The read tools the model called, with their results. */
    trace: jsonb('trace').notNull().default([]),
    /** The outgoing WhatsApp message (the answer or the "we passed it on" note). */
    messageId: uuid('message_id'),
    review: text('review').notNull().default('unreviewed'),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('bot_replies_org_id').on(t.organizationId, t.id),
    unique('bot_replies_once').on(t.organizationId, t.inboundMessageId),
    foreignKey({
      name: 'bot_replies_inbound_fk',
      columns: [t.organizationId, t.inboundMessageId],
      foreignColumns: [inboundMessages.organizationId, inboundMessages.id],
    }).onDelete('cascade'),
    index('bot_replies_recent').on(t.organizationId, t.createdAt),
    index('bot_replies_household').on(t.householdId, t.createdAt),
    index('bot_replies_lead').on(t.leadId, t.createdAt),
    index('bot_replies_diver').on(t.diverId, t.createdAt),
    check('bot_replies_outcome_check', sql.raw(`outcome in (${inList(BOT_REPLY_OUTCOMES)})`)),
    check('bot_replies_review_check', sql.raw(`review in (${inList(BOT_REVIEWS)})`)),
    check(
      'bot_replies_handoff_check',
      sql.raw(
        `(outcome = 'handed_off') = (handoff_reason is not null) and (handoff_reason is null or handoff_reason in (${inList(BOT_HANDOFF_REASONS)}))`,
      ),
    ),
    check('bot_replies_answer_check', sql`${t.outcome} <> 'answered' or ${t.answer} is not null`),
  ],
);

/**
 * "I'm taking over" (WhatsApp track W9): while a row holds a phone, no bot answers that number. A person at the
 * office took the conversation and gives it back when done.
 */
export const chatHolds = pgTable(
  'chat_holds',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    phoneE164: text('phone_e164').notNull(),
    takenBy: uuid('taken_by'),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('chat_holds_org_id').on(t.organizationId, t.id),
    unique('chat_holds_phone').on(t.organizationId, t.phoneE164),
  ],
);

/**
 * The bot's questions and answers. The office writes them, and every answer the office gives to a question the bot
 * handed off becomes a suggestion here; only active entries reach the bot.
 */
export const botKnowledge = pgTable(
  'bot_knowledge',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    status: text('status').notNull().default('active'),
    source: text('source').notNull().default('office'),
    sourceInboundMessageId: uuid('source_inbound_message_id'),
    createdBy: uuid('created_by'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('bot_knowledge_org_id').on(t.organizationId, t.id),
    index('bot_knowledge_org_status').on(t.organizationId, t.status),
    uniqueIndex('bot_knowledge_one_per_inbound')
      .on(t.organizationId, t.sourceInboundMessageId)
      .where(sql`source_inbound_message_id is not null`),
    check('bot_knowledge_status_check', sql.raw(`status in (${inList(BOT_KNOWLEDGE_STATUSES)})`)),
    check('bot_knowledge_source_check', sql.raw(`source in (${inList(BOT_KNOWLEDGE_SOURCES)})`)),
    check('bot_knowledge_question_check', sql`length(${t.question}) between 1 and 500`),
    check('bot_knowledge_answer_check', sql`length(${t.answer}) between 1 and 1000`),
  ],
);

/**
 * The business's own WhatsApp number on Meta's Cloud API (WhatsApp track W5), connected by the owner. The access token
 * and the app secret are sealed with the organization's data key; only the tenant's system role opens them (the worker
 * to send, the webhook to check Meta's signature). The verify token answers Meta's subscription check.
 */
export const whatsappConnections = pgTable(
  'whatsapp_connections',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('connected'),
    phoneNumberId: text('phone_number_id').notNull(),
    businessAccountId: text('business_account_id').notNull(),
    displayPhone: text('display_phone').notNull(),
    verifyToken: text('verify_token').notNull(),
    encAccessToken: bytea('enc_access_token').notNull(),
    encAppSecret: bytea('enc_app_secret').notNull(),
    lastInboundAt: timestamp('last_inbound_at', { withTimezone: true }),
    lastError: text('last_error'),
    /** The connection check (W10): what Meta says about the number, and whether its messages are sent to us. */
    verifiedName: text('verified_name'),
    quality: text('quality'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    subscribedAt: timestamp('subscribed_at', { withTimezone: true }),
    checkError: text('check_error'),
    connectedBy: uuid('connected_by'),
    /** manual (copied from WhatsApp Manager) or signup (the one button, Meta's Embedded Signup). */
    source: text('source').notNull().default('manual'),
    /** The number stays on the WhatsApp Business phone app too (coexistence): it is never registered again. */
    coexistence: boolean('coexistence').notNull().default(false),
    /** The two-step verification PIN the platform gave a number it registered (signup), sealed like the token. */
    encPin: bytea('enc_pin'),
    /** When the worker finished setting up a signed-up number (subscribed, registered, checked). */
    onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
    /** Coexistence: what was asked of Meta (contacts, history) and what came back (`WhatsAppAppSync`). */
    appSync: jsonb('app_sync').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('whatsapp_connections_org_id').on(t.organizationId, t.id),
    unique('whatsapp_connections_org').on(t.organizationId),
    unique('whatsapp_connections_phone').on(t.phoneNumberId),
    check(
      'whatsapp_connections_status_check',
      sql.raw(`status in (${inList(WHATSAPP_CONNECTION_STATUSES)})`),
    ),
    check(
      'whatsapp_connections_source_check',
      sql.raw(`source in (${inList(WHATSAPP_CONNECTION_SOURCES)})`),
    ),
  ],
);

/**
 * The chats a number on the WhatsApp Business phone app handed over once (coexistence history sync), kept apart from
 * the inbox: no bot answers them and no lead opens from them. Only the owner reads them.
 */
export const whatsappHistory = pgTable(
  'whatsapp_history',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    phoneE164: text('phone_e164').notNull(),
    /** Written by the business (from the phone app), or by the person. */
    fromBusiness: boolean('from_business').notNull(),
    externalId: text('external_id').notNull(),
    body: text('body').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('whatsapp_history_org_id').on(t.organizationId, t.id),
    unique('whatsapp_history_external').on(t.organizationId, t.externalId),
    index('whatsapp_history_phone').on(t.organizationId, t.phoneE164, t.sentAt),
  ],
);

/** The contacts saved on the WhatsApp Business phone app (coexistence contacts sync), owner only. */
export const whatsappAppContacts = pgTable(
  'whatsapp_app_contacts',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    phoneE164: text('phone_e164').notNull(),
    fullName: text('full_name'),
    removed: boolean('removed').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('whatsapp_app_contacts_org_id').on(t.organizationId, t.id),
    unique('whatsapp_app_contacts_phone').on(t.organizationId, t.phoneE164),
  ],
);

/**
 * WhatsApp through the business's own GHL sub-account (the GHL bridge): the number lives in GHL, GHL's workflow tells
 * us a person wrote (the hook URL carries `hook_token`), and the worker reads the conversation from GHL's API with the
 * sub-account's Private Integration token, sealed with the org's data key. `mode` shadow keeps every bot answer as a
 * suggestion for a person; live lets them answer. `foreign_replies` counts answers in GHL that we did not send (a
 * person in GHL, or the old GHL bot still on): each one gives that conversation to a person.
 *
 * Since 2026-11-28 any business connects its sub-account itself (the GHL connection): `summary` keeps what the check
 * found there (contacts, pipelines, tags, WhatsApp conversations, missing permissions), and `whatsapp` says whether the
 * business also chose to run its WhatsApp through it. Without that, nothing is read from or sent through GHL's
 * conversations, and the connection serves only contacts and pipelines.
 */
export const ghlConnections = pgTable(
  'ghl_connections',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('connected'),
    mode: text('mode').notNull().default('shadow'),
    locationId: text('location_id').notNull(),
    hookToken: text('hook_token').notNull(),
    encToken: bytea('enc_token').notNull(),
    locationName: text('location_name'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    checkError: text('check_error'),
    lastInboundAt: timestamp('last_inbound_at', { withTimezone: true }),
    lastError: text('last_error'),
    foreignReplies: integer('foreign_replies').notNull().default(0),
    lastForeignAt: timestamp('last_foreign_at', { withTimezone: true }),
    whatsapp: boolean('whatsapp').notNull().default(false),
    summary: jsonb('summary'),
    /** The last search for our WhatsApp templates in the sub-account (`linkGhlTemplates`). */
    templateLinks: jsonb('template_links'),
    /**
     * Whether changes made here (a family's name, phone, email) are written back to the business's GHL contacts. Off
     * until the owner turns it on, so connecting and importing never touch the sub-account (feature A2).
     */
    writeBack: boolean('write_back').notNull().default(false),
    /**
     * Ongoing sync from the sub-account (feature A4): every few minutes the worker reads the contacts GHL changed since
     * `synced_at` (a new one becomes a lead, a linked one updates its person) and each linked lead's pipeline stage.
     * Off until the owner turns it on; turning it on starts the cursor at that moment (the smart import covers the past).
     */
    sync: boolean('sync').notNull().default(false),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    /** The last sync run as the owner sees it (`GhlSyncState`: when, what it did, GHL's refusal if any). */
    syncState: jsonb('sync_state'),
    /**
     * The newest WhatsApp conversation the catch-up looked at: conversations GHL's workflow did not report (a workflow
     * without re-entry, a paused one) are read when their last message is newer than this.
     */
    chatsCheckedAt: timestamp('chats_checked_at', { withTimezone: true }),
    /**
     * Our lead stages to the business's GHL pipeline (feature A4b, `GhlStageMap`): the pipeline, a GHL stage per lead
     * stage (none = do not move), and whether a joined lead's opportunity is marked won. Null until the owner maps it.
     */
    stageMap: jsonb('stage_map'),
    /** Leads that moved here move their GHL opportunity too (needs write-back, the sync and a map). Off by default. */
    stagePush: boolean('stage_push').notNull().default(false),
    connectedBy: uuid('connected_by'),
    connectedAt: timestamp('connected_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('ghl_connections_org_id').on(t.organizationId, t.id),
    unique('ghl_connections_org').on(t.organizationId),
    check('ghl_connections_status_check', sql.raw(`status in (${inList(GHL_BRIDGE_STATUSES)})`)),
    check('ghl_connections_mode_check', sql.raw(`mode in (${inList(GHL_BRIDGE_MODES)})`)),
  ],
);

/**
 * A phone with the store app that may get push notifications (store stage 6), per person and school. The app
 * registers its token on each signed-in page (`/api/push`), so a person who switches schools registers there too.
 * The dispatcher sends a family's message here first and falls back to WhatsApp; a token the platform calls dead is
 * removed.
 */
export const pushDevices = pgTable(
  'push_devices',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    platform: text('platform').notNull(),
    token: text('token').notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('push_devices_org_id').on(t.organizationId, t.id),
    unique('push_devices_token').on(t.organizationId, t.token),
    index('push_devices_user').on(t.organizationId, t.userId),
    check('push_devices_platform_check', sql.raw(`platform in (${inList(PUSH_PLATFORMS)})`)),
  ],
);

/**
 * The bot in one place (bot settings screen), one row per business: its mode (off, suggest, live) and whom it answers.
 * Without a row the policy's `comms.bot_enabled` / `comms.lead_bot_enabled` decide, as before. New customers are
 * answered only after the owner went over her personal contacts (`personal_reviewed_at`).
 */
export const botSettings = pgTable(
  'bot_settings',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull().default('suggest'),
    families: boolean('families').notNull().default(true),
    leads: boolean('leads').notNull().default(false),
    personalReviewedAt: timestamp('personal_reviewed_at', { withTimezone: true }),
    updatedBy: uuid('updated_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [check('bot_settings_mode_check', sql.raw(`mode in (${inList(BOT_MODES)})`))],
);
