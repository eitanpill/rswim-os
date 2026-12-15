/**
 * Meta's webhook for a business's own WhatsApp number (WhatsApp track W5). The connection in the URL names the
 * business, so it is looked up across tenants (the owner connection) before anything runs as that tenant.
 *
 * Numbers connected with the one button (Embedded Signup) live on the platform's own Meta app, whose one webhook
 * (`/api/webhooks/whatsapp`) is signed with the platform's app secret and names each number by its id: each part is
 * handed to the school whose connected number it is.
 */
import { and, eq, schema, type Db } from '@rswim/db';
import { asPlatform, withOrg } from '@rswim/db/service';
import { verifyMetaSignature } from '@rswim/integrations';
import { parseMetaAppSync, parseMetaWebhook, type MetaAppSync } from '../policies';
import { intakeInbound } from './inbox';
import { loadWhatsApp, type LoadedWhatsApp } from './whatsapp';
import { ingestAppSync, type AppSyncOutcome } from './whatsapp-app-sync';

const { whatsappConnections, messages } = schema;

const orgOfConnection = async (db: Db, connectionId: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(connectionId)) return null;
  const [row] = await asPlatform(db, (tx) =>
    tx
      .select({
        orgId: whatsappConnections.organizationId,
        verifyToken: whatsappConnections.verifyToken,
      })
      .from(whatsappConnections)
      .where(eq(whatsappConnections.id, connectionId)),
  );
  return row ?? null;
};

/** Meta's subscription check (GET hub.mode=subscribe): the challenge back when the verify token is the connection's. */
export async function metaSubscriptionCheck(
  db: Db,
  connectionId: string,
  q: { mode: string | null; token: string | null; challenge: string | null },
): Promise<string | null> {
  if (q.mode !== 'subscribe' || !q.token || !q.challenge) return null;
  const conn = await orgOfConnection(db, connectionId);
  return conn && conn.verifyToken === q.token ? q.challenge : null;
}

export interface MetaCounts {
  inbound: number;
  duplicates: number;
  receipts: number;
}
export type MetaWebhookOutcome = 'unknown_connection' | 'not_connected' | 'rejected' | MetaCounts;

/**
 * Meta's webhook for one connection: checked against the business's app secret (a forged one is refused), then each
 * message goes into the inbox once (by Meta's id) and each receipt onto the message it is about.
 */
export async function ingestMetaWebhook(
  db: Db,
  connectionId: string,
  rawBody: string,
  signature: string | null,
): Promise<MetaWebhookOutcome> {
  const conn = await orgOfConnection(db, connectionId);
  if (!conn) return 'unknown_connection';
  const orgId = conn.orgId;
  const loaded = await withOrg(db, orgId, (tx) => loadWhatsApp(tx, orgId));
  if (!loaded || loaded.connectionId !== connectionId) return 'not_connected';
  if (!verifyMetaSignature(rawBody, signature, loaded.appSecret)) return 'rejected';
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return 'rejected';
  }
  return ingestParsed(db, orgId, loaded, parseMetaWebhook(body));
}

/** The connected number with this id (one connected with the one button), across tenants, or null. */
export async function orgOfPhoneNumber(db: Db, phoneNumberId: string) {
  if (!/^\d{6,20}$/.test(phoneNumberId)) return null;
  const [row] = await asPlatform(db, (tx) =>
    tx
      .select({ orgId: whatsappConnections.organizationId })
      .from(whatsappConnections)
      .where(
        and(
          eq(whatsappConnections.phoneNumberId, phoneNumberId),
          eq(whatsappConnections.status, 'connected'),
          eq(whatsappConnections.source, 'signup'),
        ),
      ),
  );
  return row?.orgId ?? null;
}

/** One number's part of the platform app's webhook: people's messages and receipts, and what its phone app sent. */
export interface PlatformPart extends ParsedMetaWebhook {
  app: MetaAppSync;
}

/** The phone number ids a webhook body names, each with its own part of the body. */
export function splitByNumber(body: unknown): Map<string, PlatformPart> {
  const parsed = parseMetaWebhook(body);
  const app = parseMetaAppSync(body);
  const out = new Map<string, PlatformPart>();
  const part = (id: string) => {
    let p = out.get(id);
    if (!p)
      out.set(
        id,
        (p = {
          inbound: [],
          receipts: [],
          app: { history: [], historyDeclined: [], echoes: [], contacts: [] },
        }),
      );
    return p;
  };
  for (const m of parsed.inbound) if (m.phoneNumberId) part(m.phoneNumberId).inbound.push(m);
  for (const r of parsed.receipts) if (r.phoneNumberId) part(r.phoneNumberId).receipts.push(r);
  for (const m of app.history) if (m.phoneNumberId) part(m.phoneNumberId).app.history.push(m);
  for (const m of app.echoes) if (m.phoneNumberId) part(m.phoneNumberId).app.echoes.push(m);
  for (const c of app.contacts) if (c.phoneNumberId) part(c.phoneNumberId).app.contacts.push(c);
  for (const id of app.historyDeclined) part(id).app.historyDeclined.push(id);
  return out;
}

/**
 * One school's part of the platform app's webhook (the signature was already checked against the platform's app
 * secret): people's messages as on a business's own webhook, and what a number on the phone app sent.
 */
export async function ingestPlatformPart(
  db: Db,
  orgId: string,
  phoneNumberId: string,
  part: PlatformPart,
): Promise<MetaWebhookOutcome | (MetaCounts & { app: AppSyncOutcome })> {
  const loaded = await withOrg(db, orgId, (tx) => loadWhatsApp(tx, orgId));
  if (!loaded || loaded.phoneNumberId !== phoneNumberId || loaded.source !== 'signup')
    return 'not_connected';
  const messagesOut = await ingestParsed(db, orgId, loaded, part);
  if (typeof messagesOut === 'string') return messagesOut;
  return { ...messagesOut, app: await ingestAppSync(db, orgId, loaded.connectionId, part.app) };
}

type ParsedMetaWebhook = ReturnType<typeof parseMetaWebhook>;

async function ingestParsed(
  db: Db,
  orgId: string,
  loaded: LoadedWhatsApp,
  parsed: ParsedMetaWebhook,
): Promise<MetaWebhookOutcome> {
  const connectionId = loaded.connectionId;
  const ctx = { orgId, userId: null };
  const out = { inbound: 0, duplicates: 0, receipts: 0 };
  for (const m of parsed.inbound) {
    if (m.phoneNumberId && m.phoneNumberId !== loaded.phoneNumberId) continue;
    const r = await withOrg(db, orgId, async (tx) => {
      const stored = await intakeInbound(tx, ctx, {
        provider: 'meta',
        externalId: m.id,
        phoneE164: m.fromE164,
        ghlContactId: null,
        body: m.text,
        receivedAt: m.at,
      });
      await tx
        .update(whatsappConnections)
        .set({ lastInboundAt: m.at })
        .where(eq(whatsappConnections.id, connectionId));
      return stored;
    });
    if (r.outcome === 'duplicate') out.duplicates++;
    else if (r.outcome === 'stored') out.inbound++;
  }
  if (parsed.receipts.length) {
    await withOrg(db, orgId, async (tx) => {
      for (const r of parsed.receipts) {
        const set =
          r.status === 'delivered'
            ? { deliveredAt: r.at }
            : r.status === 'read'
              ? { readAt: r.at }
              : r.status === 'failed'
                ? { status: 'failed', error: r.error }
                : null;
        if (!set) continue;
        const rows = await tx
          .update(messages)
          .set(set)
          .where(and(eq(messages.providerMessageId, r.id), eq(messages.status, 'sent')))
          .returning({ id: messages.id });
        out.receipts += rows.length;
      }
    });
  }
  return out;
}
