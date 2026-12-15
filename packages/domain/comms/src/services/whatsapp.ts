/**
 * The business's own WhatsApp number on Meta's Cloud API (WhatsApp track W5). The owner connects it with what Meta's
 * WhatsApp Manager shows (the number's id, the business account's id, an access token and the app secret); the token
 * and the secret are sealed with the organization's data key and never shown again. Meta's webhook names the
 * connection in its URL: the GET answers Meta's subscription check with the verify token, the POST is checked against
 * the app secret and brings the people's messages into the inbox (where the bots pick them up) and the receipts of
 * ours onto the message log.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  WhatsAppConnectInput,
  MetaTemplateInput,
  WhatsAppSignupInput,
  type TemplateKey,
  type WhatsAppConnectionSource,
} from '@rswim/contracts';
import { and, eq, schema, sql, type Tx } from '@rswim/db';
import {
  decryptField,
  DomainError,
  emit,
  encryptField,
  orgDataKey,
  type ServiceContext,
} from '@rswim/domain-core';
import { metaParamsFrom } from '../policies';
import { setBotMode } from './bot-setup';
import { ensureCommsDefaults } from './templates';

/** The worker sets up a number connected with the one button: subscribes our app, registers it, checks it. */
export const WHATSAPP_ONBOARD_REQUESTED = 'comms.whatsapp_onboard_requested';

const { whatsappConnections, messageTemplates } = schema;

const enc = (column: string, rowId: string) => ({
  table: 'whatsapp_connections',
  column,
  rowId,
});

/** The connection as the owner and the office see it: never its secrets. */
export async function whatsappConnection(tx: Tx) {
  const [row] = await tx
    .select({
      id: whatsappConnections.id,
      status: whatsappConnections.status,
      phoneNumberId: whatsappConnections.phoneNumberId,
      businessAccountId: whatsappConnections.businessAccountId,
      displayPhone: whatsappConnections.displayPhone,
      // Only the owner gets it back (null for the office), through app.whatsapp_verify_token().
      verifyToken: sql<string | null>`app.whatsapp_verify_token()`,
      lastInboundAt: whatsappConnections.lastInboundAt,
      lastError: whatsappConnections.lastError,
      verifiedName: whatsappConnections.verifiedName,
      quality: whatsappConnections.quality,
      checkedAt: whatsappConnections.checkedAt,
      subscribedAt: whatsappConnections.subscribedAt,
      checkError: whatsappConnections.checkError,
      source: whatsappConnections.source,
      coexistence: whatsappConnections.coexistence,
      onboardedAt: whatsappConnections.onboardedAt,
      updatedAt: whatsappConnections.updatedAt,
    })
    .from(whatsappConnections);
  return row ?? null;
}
export type WhatsAppConnectionView = NonNullable<Awaited<ReturnType<typeof whatsappConnection>>>;

/**
 * The owner connects (or replaces) the number. Every secret is entered again and sealed; the verify token is kept
 * when the connection already had one, so Meta's subscription keeps working.
 */
export async function connectWhatsApp(tx: Tx, ctx: ServiceContext, raw: WhatsAppConnectInput) {
  const input = WhatsAppConnectInput.parse(raw);
  return saveConnection(tx, ctx, {
    ...input,
    source: 'manual',
    coexistence: false,
    pin: null,
  });
}

/** A two-step PIN for a number the platform registers: six digits, never all the same. */
function newPin(): string {
  for (;;) {
    const pin = String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, '0');
    if (!/^(\d)\1{5}$/.test(pin)) return pin;
  }
}

/** Only the owner connects a number: checked before Meta's code is spent. */
export async function assertWhatsAppOwner(tx: Tx) {
  const r = await tx.execute<{ ok: boolean }>(sql`select app.is_owner() ok`);
  if (!r.rows[0]?.ok) throw new DomainError('whatsapp.errors.ownerOnly');
}

/**
 * The one button (Meta's Embedded Signup): the server already exchanged Meta's code for the business's token, so the
 * number is saved as connected through the platform's app, the worker is asked to finish setting it up (subscribe our
 * app, register the number unless it stays on the phone app, check it), and the bot starts in "suggests only": nothing
 * reaches a customer until the owner chooses otherwise on the bot screen.
 */
export async function connectWhatsAppBySignup(
  tx: Tx,
  ctx: ServiceContext,
  raw: Omit<WhatsAppSignupInput, 'code'>,
  secrets: { accessToken: string; appSecret: string },
) {
  const input = WhatsAppSignupInput.omit({ code: true }).parse(raw);
  await assertWhatsAppOwner(tx);
  const saved = await saveConnection(tx, ctx, {
    phoneNumberId: input.phoneNumberId,
    businessAccountId: input.businessAccountId,
    displayPhone: '',
    accessToken: secrets.accessToken,
    appSecret: secrets.appSecret,
    source: 'signup',
    coexistence: input.coexistence,
    pin: input.coexistence ? null : newPin(),
  });
  await setBotMode(tx, ctx, { mode: 'suggest' });
  await emit(tx, {
    organizationId: ctx.orgId,
    type: WHATSAPP_ONBOARD_REQUESTED,
    payload: { connectionId: saved.id },
    idempotencyKey: `${WHATSAPP_ONBOARD_REQUESTED}:${saved.id}:${randomUUID()}`,
  });
  return saved;
}

async function saveConnection(
  tx: Tx,
  ctx: ServiceContext,
  input: {
    phoneNumberId: string;
    businessAccountId: string;
    displayPhone: string;
    accessToken: string;
    appSecret: string;
    source: WhatsAppConnectionSource;
    coexistence: boolean;
    pin: string | null;
  },
) {
  const dek = await orgDataKey(tx, ctx.orgId);
  if (!dek) throw new DomainError('whatsapp.errors.noMasterKey');
  const [existing] = await tx
    .select({
      id: whatsappConnections.id,
      verifyToken: sql<string | null>`app.whatsapp_verify_token()`,
    })
    .from(whatsappConnections)
    .where(eq(whatsappConnections.organizationId, ctx.orgId));
  const rowId = existing?.id ?? randomUUID();
  const values = {
    status: 'connected',
    phoneNumberId: input.phoneNumberId,
    businessAccountId: input.businessAccountId,
    displayPhone: input.displayPhone,
    verifyToken: existing?.verifyToken ?? randomBytes(24).toString('hex'),
    encAccessToken: encryptField(dek, input.accessToken, enc('enc_access_token', rowId)),
    encAppSecret: encryptField(dek, input.appSecret, enc('enc_app_secret', rowId)),
    encPin: input.pin ? encryptField(dek, input.pin, enc('enc_pin', rowId)) : null,
    source: input.source,
    coexistence: input.coexistence,
    onboardedAt: null,
    lastError: null,
    verifiedName: null,
    quality: null,
    checkedAt: null,
    subscribedAt: null,
    checkError: null,
    connectedBy: ctx.userId,
  };
  try {
    if (existing) {
      const rows = await tx
        .update(whatsappConnections)
        .set(values)
        .where(eq(whatsappConnections.id, rowId))
        .returning({ id: whatsappConnections.id });
      if (!rows.length) throw new DomainError('whatsapp.errors.ownerOnly');
    } else {
      await tx
        .insert(whatsappConnections)
        .values({ id: rowId, organizationId: ctx.orgId, ...values });
    }
  } catch (e) {
    if (
      (e as { code?: string }).code === '23505' ||
      (e as { cause?: { code?: string } }).cause?.code === '23505'
    )
      throw new DomainError('whatsapp.errors.numberTaken');
    throw e;
  }
  return { id: rowId };
}

/** Switches the number off: messages go back to the business's other route (GHL), or wait. */
export async function disconnectWhatsApp(tx: Tx) {
  const rows = await tx
    .update(whatsappConnections)
    .set({ status: 'disconnected' })
    .returning({ id: whatsappConnections.id });
  if (rows.length === 0) throw new DomainError('whatsapp.errors.notConnected');
}

export interface LoadedWhatsApp {
  connectionId: string;
  phoneNumberId: string;
  businessAccountId: string;
  verifyToken: string;
  accessToken: string;
  appSecret: string;
  source: WhatsAppConnectionSource;
  coexistence: boolean;
  /** The PIN the platform gave the number (signup), for registering it. */
  pin: string | null;
}

/** The tenant's connected number with its secrets, opened as its system role (the worker, the webhook). */
export async function loadWhatsApp(tx: Tx, orgId: string): Promise<LoadedWhatsApp | null> {
  const r = await tx.execute<{
    id: string;
    phone_number_id: string;
    business_account_id: string;
    verify_token: string;
    t: Buffer;
    s: Buffer;
    p: Buffer | null;
    source: WhatsAppConnectionSource;
    coexistence: boolean;
  }>(
    sql`select id, phone_number_id, business_account_id, verify_token, enc_access_token t, enc_app_secret s,
               enc_pin p, source, coexistence
        from whatsapp_connections
        where organization_id = ${orgId} and status = 'connected'`,
  );
  const row = r.rows[0];
  if (!row) return null;
  const dek = await orgDataKey(tx, orgId);
  if (!dek) throw new DomainError('whatsapp.errors.noMasterKey');
  return {
    connectionId: row.id,
    phoneNumberId: row.phone_number_id,
    businessAccountId: row.business_account_id,
    verifyToken: row.verify_token,
    accessToken: decryptField(dek, row.t, enc('enc_access_token', row.id)),
    appSecret: decryptField(dek, row.s, enc('enc_app_secret', row.id)),
    source: row.source,
    coexistence: row.coexistence,
    pin: row.p ? decryptField(dek, row.p, enc('enc_pin', row.id)) : null,
  };
}

/** A send that Meta refused: kept on the connection, so the owner sees why on the connection page. */
export async function recordWhatsAppError(tx: Tx, error: string | null) {
  await tx
    .update(whatsappConnections)
    .set({ lastError: error ? error.slice(0, 500) : null })
    .where(eq(whatsappConnections.status, 'connected'));
}

/**
 * The approved Meta template for one message (key and language): its name in WhatsApp Manager and which of the
 * message's variables fill its {{1}}, {{2}}… An empty name removes it (the message then goes only inside the window).
 */
export async function setMetaTemplate(tx: Tx, ctx: ServiceContext, raw: MetaTemplateInput) {
  const input = MetaTemplateInput.parse(raw);
  await ensureCommsDefaults(tx, ctx.orgId);
  const [tpl] = await tx
    .select({ id: messageTemplates.id, body: messageTemplates.body })
    .from(messageTemplates)
    .where(
      and(
        eq(messageTemplates.key, input.key as TemplateKey),
        eq(messageTemplates.locale, input.locale),
      ),
    );
  if (!tpl) throw new DomainError('common.errors.notFound');
  const params = input.metaName ? metaParamsFrom(input.metaParams, tpl.body) : null;
  if (params && !params.ok)
    throw new DomainError('whatsapp.errors.unknownVariable', { names: params.unknown.join(', ') });
  await tx
    .update(messageTemplates)
    .set({
      metaName: input.metaName || null,
      metaParams: params?.ok ? params.params : [],
      // Named by hand: taken as approved, with nothing of ours waiting at Meta.
      metaTemplateId: null,
      metaStatus: null,
      metaError: null,
      metaSubmittedAt: null,
      updatedBy: ctx.userId,
    })
    .where(eq(messageTemplates.id, tpl.id));
}
