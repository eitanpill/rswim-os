import { z } from 'zod';
import { eq, schema } from '@rswim/db';
import { withOrg } from '@rswim/db/service';
import type { ClaudeUsage } from '@rswim/contracts';
import {
  applyContactWebhook,
  failSmartImport,
  pushGuardian,
  runContactImport,
  runSmartImport,
  SMART_IMPORT_REQUESTED,
} from '@rswim/domain-crm';
import { aiAllowed, recordAiUsage } from '@rswim/domain-platform';
import {
  ClaudeContactClassifier,
  FakeContactClassifier,
  trackUsage,
  type ContactClassifier,
} from '@rswim/integrations';
import { markWebhookProcessed, webhookContact } from '@rswim/domain-crm/webhook';
import { consumeOnce } from '@rswim/domain-core/worker';
import { getDb, inngest, log } from '../client';
import { ghlBridgeFor, ghlFor } from '../ghl';
import { toEnvelope } from './core-ping';

/**
 * OS → GHL: a guardian was created or edited here. Skips changes that came from GHL itself; pushGuardian skips
 * anything already in sync. The outbox event id is the idempotency key, so a redelivered event upserts once.
 */
export const crmPushGuardian = inngest.createFunction(
  { id: 'crm-push-guardian', triggers: [{ event: 'people.guardian_upserted' }], retries: 5 },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const { guardianId, source } = z
      .object({ guardianId: z.uuid(), source: z.string() })
      .parse(envelope.payload);
    if (source === 'ghl') return { skipped: 'from_ghl' };
    return step.run('push', async () => {
      let outcome = 'not_configured';
      await consumeOnce(getDb(), 'crm-push-guardian', envelope, async (tx) => {
        const ghl = await ghlFor(tx, envelope.organizationId);
        if (!ghl) return;
        if (!ghl.writeBack) {
          outcome = 'write_back_off';
          return;
        }
        outcome = await pushGuardian(
          tx,
          { orgId: envelope.organizationId, userId: null },
          ghl.client,
          guardianId,
          envelope.id,
        );
      });
      return { outcome };
    });
  },
);

/** The owner pressed "import now": read every GHL contact and link or create families. */
export const crmImportContacts = inngest.createFunction(
  {
    id: 'crm-import-contacts',
    triggers: [{ event: 'crm.import_requested' }],
    concurrency: { limit: 1, key: 'event.data.organizationId' },
    retries: 2,
  },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const { importRunId } = z.object({ importRunId: z.uuid() }).parse(envelope.payload);
    const orgId = envelope.organizationId;
    try {
      return await step.run('import', async () => {
        let stats: Record<string, number> | null = null;
        await consumeOnce(getDb(), 'crm-import-contacts', envelope, async (tx) => {
          const ghl = await ghlFor(tx, orgId);
          if (!ghl) throw new Error('GHL is not configured for this organization');
          const { plan } = await runContactImport(
            tx,
            { orgId, userId: null },
            ghl.client,
            ghl.tagMap,
            importRunId,
          );
          stats = plan.stats;
        });
        return { stats };
      });
    } catch (e) {
      // Record the failure where the owner sees it, then let Inngest retry.
      await withOrg(getDb(), orgId, (tx) =>
        tx
          .update(schema.importRuns)
          .set({
            status: 'failed',
            error: e instanceof Error ? e.message.slice(0, 500) : 'failed',
            finishedAt: new Date(),
          })
          .where(eq(schema.importRuns.id, importRunId)),
      );
      log.error({ err: e, importRunId }, 'GHL contact import failed');
      throw e;
    }
  },
);

/** GHL → OS: apply a stored ContactCreate/ContactUpdate webhook to the linked guardian. */
export const crmApplyWebhook = inngest.createFunction(
  { id: 'crm-apply-webhook', triggers: [{ event: 'crm.contact_webhook_received' }], retries: 5 },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const { webhookEventId } = z.object({ webhookEventId: z.uuid() }).parse(envelope.payload);
    return step.run('apply', async () => {
      const contact = await webhookContact(getDb(), envelope.organizationId, webhookEventId);
      if (!contact) return { outcome: 'missing' };
      let outcome = 'duplicate';
      await consumeOnce(getDb(), 'crm-apply-webhook', envelope, async (tx) => {
        outcome = await applyContactWebhook(tx, contact);
      });
      await markWebhookProcessed(
        getDb(),
        webhookEventId,
        outcome === 'unknown_contact' ? 'ignored' : 'processed',
      );
      return { outcome };
    });
  },
);

/** Claude reads the conversations with ANTHROPIC_API_KEY; RSWIM_IMPORT_AI_FAKE=1 uses the rules-only stand-in. */
function contactClassifier(): ContactClassifier | null {
  if (process.env.RSWIM_IMPORT_AI_FAKE === '1') return new FakeContactClassifier();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? new ClaudeContactClassifier({ apiKey }) : null;
}

/**
 * The owner asked for the smart import (feature A2): read the business's own GHL sub-account (contacts, opportunities,
 * the newest WhatsApp conversations), sort every contact, and keep it as a draft for her to review. Claude reads the
 * conversations only when she asked for it and the month's AI allowance is not used up; what it cost is recorded.
 * Nothing is saved for the business and nothing is written to GHL here.
 */
export const crmSmartImport = inngest.createFunction(
  {
    id: 'crm-smart-import',
    triggers: [{ event: SMART_IMPORT_REQUESTED }],
    concurrency: { limit: 1, key: 'event.data.organizationId' },
    retries: 2,
  },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const { importRunId } = z.object({ importRunId: z.uuid() }).parse(envelope.payload);
    const orgId = envelope.organizationId;
    try {
      return await step.run('read', async () => {
        let stats: Record<string, number> | null = null;
        await consumeOnce(getDb(), 'crm-smart-import', envelope, async (tx) => {
          const crm = await ghlFor(tx, orgId);
          const own = await ghlBridgeFor(tx, orgId);
          if (!crm || !own) throw new Error('GHL is not connected for this business');
          const ai = (await aiAllowed(tx)) ? contactClassifier() : null;
          const usage: ClaudeUsage[] = [];
          stats = await runSmartImport(
            tx,
            { orgId, userId: null },
            {
              crm: crm.client,
              bridge: own.client,
              classify: ai ? (input) => trackUsage(usage, () => ai.classify(input)) : null,
              reader: ai?.name ?? null,
            },
            importRunId,
          );
          await recordAiUsage(tx, orgId, 'import_contacts', usage);
        });
        return { stats };
      });
    } catch (e) {
      await withOrg(getDb(), orgId, (tx) =>
        failSmartImport(tx, importRunId, e instanceof Error ? e.message : 'failed'),
      );
      log.error({ err: e, importRunId }, 'GHL smart import failed');
      throw e;
    }
  },
);
