import { z } from 'zod';
import type { DomainEventEnvelope } from '@rswim/contracts';
import { and, eq, or, schema } from '@rswim/db';
import { asPlatform, withOrg } from '@rswim/db/service';
import {
  GHL_BRIDGE_CHECK_REQUESTED,
  GHL_BRIDGE_PULL_REQUESTED,
  linkGhlTemplates,
  runGhlBridgeCheck,
  runGhlChatCatchUp,
  runGhlBridgePull,
} from '@rswim/domain-comms';
import { runGhlSync } from '@rswim/domain-crm';
import { requestWhatsappScan } from '@rswim/domain-imports';
import { consumeOnce } from '@rswim/domain-core/worker';
import { getDb, inngest } from '../client';
import { ghlBridgeFor, ghlFor } from '../ghl';
import { toEnvelope } from './core-ping';
import { relayNow } from './nudges';

const sys = (envelope: DomainEventEnvelope) => ({ orgId: envelope.organizationId, userId: null });
const CheckPayload = z.object({ connectionId: z.uuid() });
const PullPayload = CheckPayload.extend({ contactId: z.string().min(1).max(64) });

/** The GHL bridge's connection check: GHL answers for the sub-account with the business's token, or says why not. */
export const commsGhlBridgeCheck = inngest.createFunction(
  { id: 'comms-ghl-bridge-check', triggers: [{ event: GHL_BRIDGE_CHECK_REQUESTED }], retries: 2 },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const payload = CheckPayload.parse(envelope.payload);
    return step.run('check', async () => {
      let result: unknown = { skipped: 'already' };
      await consumeOnce(getDb(), 'comms-ghl-bridge-check', envelope, async (tx) => {
        const own = await ghlBridgeFor(tx, envelope.organizationId);
        if (!own || own.bridge.connectionId !== payload.connectionId) {
          result = { skipped: 'not_connected' };
          return;
        }
        const outcome = await runGhlBridgeCheck(tx, own.bridge, own.client);
        // The first passed check starts the WhatsApp scan at setup (once per business; later scans the owner asks for).
        if (outcome === 'ok') await requestWhatsappScan(tx, sys(envelope), { auto: true });
        // A passed check also ties the messages to the WhatsApp templates our setup pasted into the sub-account.
        result =
          outcome === 'ok' && own.bridge.whatsapp
            ? {
                outcome,
                templates: await linkGhlTemplates(
                  tx,
                  envelope.organizationId,
                  own.bridge,
                  own.client,
                ),
              }
            : { outcome };
      });
      return result;
    });
  },
);

/**
 * GHL's workflow said a contact wrote: the worker reads that conversation from GHL (the person's new WhatsApp messages
 * go into the inbox and to the bots) and, when an answer was too fresh to judge, reads it once more a minute later.
 */
export const commsGhlBridgePull = inngest.createFunction(
  {
    id: 'comms-ghl-bridge-pull',
    triggers: [{ event: GHL_BRIDGE_PULL_REQUESTED }],
    retries: 3,
    // One read of a conversation at a time: a burst of messages is read in order, each message once.
    concurrency: { limit: 1, key: 'event.data.payload.contactId' },
  },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const payload = PullPayload.parse(envelope.payload);
    const read = (consumer: string) =>
      step.run(consumer, async () => {
        let result: Record<string, unknown> = { skipped: 'already' };
        await consumeOnce(getDb(), consumer, envelope, async (tx) => {
          const own = await ghlBridgeFor(tx, envelope.organizationId);
          if (!own || own.bridge.connectionId !== payload.connectionId || !own.bridge.whatsapp) {
            result = { skipped: 'not_connected' };
            return;
          }
          const { plan: _plan, ...r } = await runGhlBridgePull(
            tx,
            sys(envelope),
            own.bridge,
            own.client,
            payload.contactId,
          );
          result = r;
        });
        return result;
      });
    const first = await read('comms-ghl-bridge-pull');
    // The person's new message is in the outbox: the bots read it now, not at the relay's next tick.
    if (typeof first.inbound === 'number' && first.inbound > 0) await relayNow(step);
    if (!(typeof first.deferred === 'number' && first.deferred > 0)) return first;
    await step.sleep('settle', '70s');
    const settled = await read('comms-ghl-bridge-pull-settle');
    if (typeof settled.inbound === 'number' && settled.inbound > 0) await relayNow(step);
    return { first, settled };
  },
);

/**
 * Every hour: each business that runs WhatsApp through GHL gets its messages tied to the templates found in its
 * sub-account by our fixed names (a template pasted in since, or made again after a refusal, is picked up by itself).
 */
export const commsGhlTemplateLinks = inngest.createFunction(
  { id: 'comms-ghl-template-links', triggers: [{ cron: '7 * * * *' }], concurrency: { limit: 1 } },
  async ({ step }) => {
    const orgIds = await asPlatform(getDb(), async (tx) =>
      (
        await tx
          .select({ id: schema.ghlConnections.organizationId })
          .from(schema.ghlConnections)
          .where(
            and(
              eq(schema.ghlConnections.status, 'connected'),
              eq(schema.ghlConnections.whatsapp, true),
            ),
          )
      ).map((r) => r.id),
    );
    let linked = 0;
    for (const orgId of orgIds) {
      linked += await step.run(`link-${orgId}`, () =>
        withOrg(getDb(), orgId, async (tx) => {
          const own = await ghlBridgeFor(tx, orgId);
          return own?.bridge.whatsapp
            ? (await linkGhlTemplates(tx, orgId, own.bridge, own.client)).linked
            : 0;
        }),
      );
    }
    return { orgs: orgIds.length, linked };
  },
);

/**
 * Every fifteen minutes, for each business connected to its own GHL sub-account: the ongoing sync (feature A4: new
 * contacts become leads, contacts on file are updated, linked leads follow their pipeline stage) when the owner turned
 * it on, and the WhatsApp catch-up when its WhatsApp runs through GHL (conversations GHL's workflow did not report).
 */
export const crmGhlSync = inngest.createFunction(
  { id: 'crm-ghl-sync', triggers: [{ cron: '*/15 * * * *' }], concurrency: { limit: 1 } },
  async ({ step }) => {
    const orgIds = await asPlatform(getDb(), async (tx) =>
      (
        await tx
          .select({ id: schema.ghlConnections.organizationId })
          .from(schema.ghlConnections)
          .where(
            and(
              eq(schema.ghlConnections.status, 'connected'),
              or(eq(schema.ghlConnections.sync, true), eq(schema.ghlConnections.whatsapp, true)),
            ),
          )
      ).map((r) => r.id),
    );
    let pulls = 0;
    for (const orgId of orgIds) {
      const done = await step.run(`sync-${orgId}`, () =>
        withOrg(getDb(), orgId, async (tx) => {
          const own = await ghlBridgeFor(tx, orgId);
          const crm = await ghlFor(tx, orgId);
          if (!own) return { sync: null, pulls: null };
          const ctx = { orgId, userId: null };
          const sync = crm
            ? await runGhlSync(tx, ctx, { crm: crm.client, bridge: own.client })
            : null;
          const caught = await runGhlChatCatchUp(tx, ctx, own.bridge, own.client);
          return { sync, pulls: caught };
        }),
      );
      pulls += done.pulls ?? 0;
    }
    // The catch-up's reads are in the outbox: they go out now, not at the relay's next tick.
    if (pulls > 0) await relayNow(step);
    return { orgs: orgIds.length, pulls };
  },
);
