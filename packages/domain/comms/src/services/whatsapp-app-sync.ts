/**
 * A number that stays on the WhatsApp Business phone app (coexistence, connected with the one button): right after the
 * signup the worker asks Meta, once each, for the app's contacts and its chats (up to 180 days); they arrive on the
 * platform's webhook and are kept apart from the inbox (`whatsapp_history`, `whatsapp_app_contacts`), for the owner
 * alone, so no bot answers an old message and no lead opens from it. What the owner writes from the phone app later
 * (echoes) goes on the conversation like any message the business sent; when the bot answers alone, a person writing
 * from the phone takes that conversation, so nobody hears two answers.
 */
import { z } from 'zod';
import { eq, schema, sql, type Db, type Tx } from '@rswim/db';
import { withOrg } from '@rswim/db/service';
import { isPersonalContact } from '@rswim/domain-crm';
import type { WhatsAppAdmin } from '@rswim/integrations';
import type { MetaAppSync } from '../policies';
import { commsRules } from './outbound';

const { whatsappConnections, whatsappHistory, whatsappAppContacts, messages, chatHolds } = schema;

/** What `whatsapp_connections.app_sync` remembers. */
export const WhatsAppAppSync = z.object({
  contactsRequestedAt: z.string().optional(),
  contactsRequestId: z.string().nullable().optional(),
  historyRequestedAt: z.string().optional(),
  historyRequestId: z.string().nullable().optional(),
  historyDeclined: z.boolean().optional(),
  historyLines: z.number().optional(),
  contacts: z.number().optional(),
  error: z.string().optional(),
});
export type WhatsAppAppSync = z.infer<typeof WhatsAppAppSync>;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

async function patchSync(tx: Tx, connectionId: string, patch: Partial<WhatsAppAppSync>) {
  await tx
    .update(whatsappConnections)
    .set({ appSync: sql`${whatsappConnections.appSync} || ${JSON.stringify(patch)}::jsonb` })
    .where(eq(whatsappConnections.id, connectionId));
}

async function currentSync(tx: Tx, connectionId: string): Promise<WhatsAppAppSync> {
  const [row] = await tx
    .select({ s: whatsappConnections.appSync })
    .from(whatsappConnections)
    .where(eq(whatsappConnections.id, connectionId));
  const parsed = WhatsAppAppSync.safeParse(row?.s ?? {});
  return parsed.success ? parsed.data : {};
}

/**
 * In the worker, after a coexistence signup: the contacts first, then the chats, each asked of Meta only once (Meta
 * refuses a second time). A refusal is kept for the owner and stops the rest.
 */
export async function requestAppSync(
  tx: Tx,
  connectionId: string,
  admin: WhatsAppAdmin,
  now = new Date(),
): Promise<'ok' | 'failed'> {
  const sync = await currentSync(tx, connectionId);
  try {
    if (!sync.contactsRequestedAt) {
      const id = await admin.requestAppSync('smb_app_state_sync');
      await patchSync(tx, connectionId, {
        contactsRequestedAt: now.toISOString(),
        contactsRequestId: id,
      });
    }
    if (!sync.historyRequestedAt) {
      const id = await admin.requestAppSync('history');
      await patchSync(tx, connectionId, {
        historyRequestedAt: now.toISOString(),
        historyRequestId: id,
      });
    }
    return 'ok';
  } catch (e) {
    await patchSync(tx, connectionId, { error: errorText(e) });
    return 'failed';
  }
}

export interface AppSyncOutcome {
  history: number;
  echoes: number;
  contacts: number;
}

/** One school's part of what the phone app sent: chats, echoes and contacts, each stored once. */
export async function ingestAppSync(
  db: Db,
  orgId: string,
  connectionId: string,
  part: MetaAppSync,
): Promise<AppSyncOutcome> {
  const out: AppSyncOutcome = { history: 0, echoes: 0, contacts: 0 };
  if (
    !part.history.length &&
    !part.echoes.length &&
    !part.contacts.length &&
    !part.historyDeclined.length
  )
    return out;
  return withOrg(db, orgId, async (tx) => {
    const personal = new Map<string, boolean>();
    const isPersonal = async (phone: string) => {
      let v = personal.get(phone);
      if (v === undefined) personal.set(phone, (v = await isPersonalContact(tx, phone)));
      return v;
    };
    for (const c of part.contacts) {
      const rows = await tx
        .insert(whatsappAppContacts)
        .values({
          organizationId: orgId,
          phoneE164: c.phoneE164,
          fullName: c.fullName,
          removed: c.removed,
        })
        .onConflictDoUpdate({
          target: [whatsappAppContacts.organizationId, whatsappAppContacts.phoneE164],
          set: c.removed ? { removed: true } : { fullName: c.fullName, removed: false },
        })
        .returning({ id: whatsappAppContacts.id });
      out.contacts += rows.length;
    }
    for (const m of part.history) {
      // The owner's friends and family are not the business's: their chats are never kept.
      if (await isPersonal(m.personE164)) continue;
      const rows = await tx
        .insert(whatsappHistory)
        .values({
          organizationId: orgId,
          phoneE164: m.personE164,
          fromBusiness: m.fromBusiness,
          externalId: m.id,
          body: m.text,
          sentAt: m.at,
        })
        .onConflictDoNothing()
        .returning({ id: whatsappHistory.id });
      out.history += rows.length;
    }
    if (part.echoes.length) {
      const live = (await commsRules(tx)).botMode === 'live';
      for (const m of part.echoes) {
        if (await isPersonal(m.personE164)) continue;
        const [row] = await tx
          .insert(messages)
          .values({
            organizationId: orgId,
            toPhoneE164: m.personE164,
            templateKey: 'free_text',
            body: m.text,
            status: 'sent',
            sentAt: m.at,
            notBefore: m.at,
            createdAt: m.at,
            providerMessageId: m.id,
            sourceEventType: 'meta.echo',
            idempotencyKey: `meta.echo:${m.id}`,
            explanation: { code: 'whatsapp.echo', params: {} },
          })
          .onConflictDoNothing()
          .returning({ id: messages.id });
        if (!row) continue;
        out.echoes++;
        // A person answered from the phone: while the bot answers alone, it steps back from this conversation.
        if (live)
          await tx
            .insert(chatHolds)
            .values({ organizationId: orgId, phoneE164: m.personE164, takenBy: null })
            .onConflictDoNothing();
      }
    }
    const now = await currentSync(tx, connectionId);
    await patchSync(tx, connectionId, {
      ...(part.historyDeclined.length ? { historyDeclined: true } : {}),
      ...(out.history ? { historyLines: (now.historyLines ?? 0) + out.history } : {}),
      ...(out.contacts ? { contacts: (now.contacts ?? 0) + out.contacts } : {}),
    });
    return out;
  });
}
