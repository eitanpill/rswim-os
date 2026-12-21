import { z } from 'zod';
import { toE164IL, type ClaudeUsage } from '@rswim/contracts';
import { sql, type Tx } from '@rswim/db';
import { withOrg } from '@rswim/db/service';
import { historyChats, WHATSAPP_HISTORY_ARRIVED } from '@rswim/domain-comms';
import { knowledgeQuestions, suggestScannedKnowledge } from '@rswim/domain-copilot';
import { isPersonalContact } from '@rswim/domain-crm';
import {
  failWhatsappScan,
  finishWhatsappScan,
  getWhatsappScan,
  requestWhatsappScan,
  startWhatsappScan,
  WHATSAPP_SCAN_REQUESTED,
  type ScanChatMeta,
} from '@rswim/domain-imports';
import { aiAllowed, recordAiUsage } from '@rswim/domain-platform';
import {
  allContacts,
  ClaudeWhatsappScanReader,
  FakeWhatsappScanReader,
  trackUsage,
  type ChatForScan,
  type ScannedAnswer,
  type ScannedChild,
  type WhatsappScanReader,
} from '@rswim/integrations';
import { getDb, inngest, log } from '../client';
import { ghlBridgeFor, ghlFor } from '../ghl';
import { toEnvelope } from './core-ping';

/** At most this many chats are read (the newest), and this many messages of each. */
const SCAN_MAX_CHATS = 1500;
const SCAN_MESSAGES_PER_CHAT = 60;
/** Chats per Claude call, and calls at once in one step. */
const CHATS_PER_CALL = 15;
const CALLS_PER_STEP = 3;

/** Claude with ANTHROPIC_API_KEY; RSWIM_IMPORT_AI_FAKE=1 uses the rules-only stand-in. */
function scanReader(): WhatsappScanReader | null {
  if (process.env.RSWIM_IMPORT_AI_FAKE === '1') return new FakeWhatsappScanReader();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? new ClaudeWhatsappScanReader({ apiKey }) : null;
}

const sys = (orgId: string) => ({ orgId, userId: null });

async function vertical(tx: Tx): Promise<'swim' | 'freediving'> {
  const r = await tx.execute<{ vertical: string }>(
    sql`select vertical from organizations where id = current_setting('app.org_id')::uuid`,
  );
  return r.rows[0]?.vertical === 'freediving' ? 'freediving' : 'swim';
}

/** One chat to read: where its messages are, and what is known of the person. */
interface ChatRef extends ScanChatMeta {
  ref: number;
  /** GHL's conversation id; null for the phone app's history (read by phone). */
  conversationId: string | null;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** A failed Claude call in words short enough to keep with the scan (status and message, no request content). */
export function scanError(e: unknown): string {
  const status = (e as { status?: unknown })?.status;
  const message = e instanceof Error ? e.message : String(e);
  return `${typeof status === 'number' ? `${status} ` : ''}${message}`.slice(0, 300);
}

/**
 * The WhatsApp scan at setup: read the school's chats (its GHL sub-account, or the phone app's history when its own
 * number is connected), have Claude find the children who attend with their slots and the business's recurring
 * answers, then leave an import draft and suggestions on the bot screen for the owner. Nothing is sent to anyone.
 * The work goes in steps (the list, then a few batches per step, then the merge), so a long scan resumes where it
 * stopped. What Claude cost is recorded against the month's allowance.
 */
export const importsWhatsappScan = inngest.createFunction(
  {
    id: 'imports-whatsapp-scan',
    triggers: [{ event: WHATSAPP_SCAN_REQUESTED }],
    concurrency: { limit: 1, key: 'event.data.organizationId' },
    retries: 2,
  },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const { scanId } = z.object({ scanId: z.uuid() }).parse(envelope.payload);
    const orgId = envelope.organizationId;
    const reader = scanReader();
    try {
      const listed = await step.run('list', async () =>
        withOrg(getDb(), orgId, async (tx) => {
          const scan = await getWhatsappScan(tx, scanId);
          if (!scan || scan.status !== 'running') return null;
          if (!reader || !(await aiAllowed(tx))) throw new Error('ai_unavailable');
          const business = await vertical(tx);
          const chats: ChatRef[] = [];
          const own = await ghlBridgeFor(tx, orgId);
          if (own) {
            const crm = await ghlFor(tx, orgId);
            const people = new Map<string, ScanChatMeta>();
            if (crm)
              for await (const c of allContacts(crm.client, {
                organizationId: orgId,
                idempotencyKey: 'scan',
              }))
                people.set(c.id, {
                  phone: c.phone ? toE164IL(c.phone) : null,
                  name: c.contactName?.trim() || `${c.firstName ?? ''} ${c.lastName ?? ''}`.trim(),
                });
            const seen = new Set<string>();
            for (const conv of await own.client.whatsappConversations(SCAN_MAX_CHATS)) {
              if (seen.has(conv.contactId)) continue;
              seen.add(conv.contactId);
              const meta = people.get(conv.contactId) ?? { phone: null, name: '' };
              if (meta.phone && (await isPersonalContact(tx, meta.phone))) continue;
              chats.push({ ref: chats.length, conversationId: conv.id, ...meta });
            }
            await startWhatsappScan(tx, scanId, 'ghl');
          } else {
            for (const c of await historyChats(tx, { max: SCAN_MAX_CHATS, perChat: 1 }))
              chats.push({ ref: chats.length, conversationId: null, phone: c.phone, name: c.name });
            if (chats.length === 0) throw new Error('no_whatsapp');
            await startWhatsappScan(tx, scanId, 'meta');
          }
          return { business, chats, known: await knowledgeQuestions(tx) };
        }),
      );
      if (!listed || !reader) return { skipped: 'not_running' };
      const { business, chats } = listed;

      // Batches of chats: each step reads its chats' messages and has Claude read them, a few calls at once.
      const perStep = CHATS_PER_CALL * CALLS_PER_STEP;
      const children: ScannedChild[] = [];
      const answers: ScannedAnswer[] = [];
      let read = 0;
      let calls = 0;
      let failed = 0;
      let firstError: string | null = null;
      for (let i = 0; i < chats.length; i += perStep) {
        const part = await step.run(`read-${i / perStep}`, async () => {
          const slice = chats.slice(i, i + perStep);
          const forAi = await withOrg(getDb(), orgId, async (tx) => {
            const out: ChatForScan[] = [];
            const own = slice.some((c) => c.conversationId) ? await ghlBridgeFor(tx, orgId) : null;
            const history = slice.some((c) => !c.conversationId)
              ? new Map(
                  (
                    await historyChats(tx, {
                      max: slice.length,
                      perChat: SCAN_MESSAGES_PER_CHAT,
                      phones: slice
                        .filter((c) => !c.conversationId && c.phone)
                        .map((c) => c.phone as string),
                    })
                  ).map((h) => [h.phone, h]),
                )
              : new Map();
            for (const c of slice) {
              let messages: ChatForScan['messages'] = [];
              if (c.conversationId && own) {
                const list = await own.client.conversationMessages(
                  c.conversationId,
                  SCAN_MESSAGES_PER_CHAT,
                );
                messages = list
                  .filter((m) => m.whatsapp && m.body.trim())
                  .reverse()
                  .map((m) => ({
                    from: m.direction === 'inbound' ? 'them' : 'us',
                    at: day(m.at),
                    text: m.body,
                  }));
              } else if (c.phone) {
                messages = (history.get(c.phone)?.messages ?? [])
                  .filter((m: { text: string }) => m.text.trim())
                  .map((m: { fromBusiness: boolean; text: string; at: Date }) => ({
                    from: m.fromBusiness ? 'us' : 'them',
                    at: day(m.at),
                    text: m.text,
                  }));
              }
              // A chat where the business never wrote, or the person never did, teaches nothing.
              if (messages.some((m) => m.from === 'us') && messages.some((m) => m.from === 'them'))
                out.push({ ref: c.ref, name: c.name, messages });
            }
            return out;
          });
          const usage: ClaudeUsage[] = [];
          const errors: string[] = [];
          const calls = Math.ceil(forAi.length / CHATS_PER_CALL);
          const results = await trackUsage(usage, () =>
            Promise.all(
              Array.from({ length: calls }, (_, k) =>
                reader
                  .read({
                    business,
                    chats: forAi.slice(k * CHATS_PER_CALL, (k + 1) * CHATS_PER_CALL),
                  })
                  .catch((e: unknown) => {
                    log.warn({ err: e, scanId }, 'WhatsApp scan batch failed');
                    errors.push(scanError(e));
                    return { children: [], answers: [] };
                  }),
              ),
            ),
          );
          await withOrg(getDb(), orgId, (tx) => recordAiUsage(tx, orgId, 'whatsapp_scan', usage));
          return {
            read: forAi.length,
            calls,
            failed: errors.length,
            error: errors[0] ?? null,
            children: results.flatMap((r) => r.children),
            answers: results.flatMap((r) => r.answers),
          };
        });
        read += part.read;
        calls += part.calls;
        failed += part.failed;
        firstError ??= part.error;
        children.push(...part.children);
        answers.push(...part.answers);
      }

      // Every call to Claude failed: say so (with the first reason) instead of a scan that found nothing.
      if (calls > 0 && failed === calls) throw new Error(`ai_failed: ${firstError ?? ''}`.trim());

      const entries = await step.run('merge-answers', async () => {
        const usage: ClaudeUsage[] = [];
        const merged = await trackUsage(usage, () =>
          reader.merge({ business, answers, known: listed.known }),
        );
        await withOrg(getDb(), orgId, (tx) => recordAiUsage(tx, orgId, 'whatsapp_faq', usage));
        return merged;
      });

      return await step.run('finish', async () =>
        withOrg(getDb(), orgId, async (tx) => {
          const added = await suggestScannedKnowledge(tx, sys(orgId), entries);
          const draftId = await finishWhatsappScan(tx, sys(orgId), scanId, {
            business,
            children,
            chats: new Map(chats.map((c) => [c.ref, { phone: c.phone, name: c.name }])),
            stats: {
              chats: chats.length,
              read,
              children: children.length,
              enrolled: children.filter((c) => c.status === 'enrolled').length,
              answersFound: answers.length,
              answers: added,
              calls,
              failedCalls: failed,
            },
          });
          return { draftId, answers: added, children: children.length };
        }),
      );
    } catch (e) {
      await withOrg(getDb(), orgId, (tx) =>
        failWhatsappScan(tx, scanId, e instanceof Error ? e.message : 'failed'),
      );
      log.error({ err: e, scanId }, 'WhatsApp scan failed');
      throw e;
    }
  },
);

/**
 * A school connected its own number with the phone app's chats: they arrive in parts for a while, so this waits until
 * none came for 15 minutes. The first scan starts by itself; later ones only when the owner asks. (A GHL sub-account's
 * first scan starts from its passed connection check.)
 */
export const importsWhatsappScanAuto = inngest.createFunction(
  {
    id: 'imports-whatsapp-scan-auto',
    triggers: [{ event: WHATSAPP_HISTORY_ARRIVED }],
    debounce: { key: 'event.data.organizationId', period: '15m' },
    retries: 2,
  },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    return step.run('request', async () => ({
      scanId: await withOrg(getDb(), envelope.organizationId, (tx) =>
        requestWhatsappScan(tx, sys(envelope.organizationId), { auto: true }),
      ),
    }));
  },
);
