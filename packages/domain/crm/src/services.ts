/**
 * GHL contact import and two-way sync. These run in the worker (withOrg), never in a web request: they call an
 * external API and must be retried safely.
 */
import { z } from 'zod';
import { and, desc, eq, isNotNull, ne, or, schema, sql, type Tx } from '@rswim/db';
import { emit, type ServiceContext } from '@rswim/domain-core';
import { parseStageMap, placeFor } from './push-policies';
import {
  allContacts,
  type CrmProvider,
  type GhlClient,
  type GhlContact,
} from '@rswim/integrations';
import {
  inboundUpdate,
  planContactImport,
  shouldPush,
  syncHash,
  type ImportAction,
  type ImportPlan,
  type TagMap,
} from './policies';

const { guardians, households, importRuns, orgSettings } = schema;

/** `org_settings.integrations.ghl`: which GHL location this org is, and how its tags map to fields. */
export const GhlSettings = z.object({
  locationId: z.string().min(1),
  tagMap: z.record(z.string(), z.unknown()).default({}),
  /** The sales pipeline a family moves along: a booked trial and a converted trial each have a stage. */
  pipeline: z
    .object({
      pipelineId: z.string().min(1),
      stages: z.object({
        trial_booked: z.string().optional(),
        trial_converted: z.string().optional(),
      }),
    })
    .optional(),
});

export type PipelineStage = 'trial_booked' | 'trial_converted';

/**
 * OS → GHL pipeline: moves the opportunities of a child's guardians (those linked to a GHL contact) to the stage
 * configured for this step. Without a configured pipeline or stage nothing happens. The event id keys retries.
 */
export async function syncPipelineStage(
  tx: Tx,
  ctx: ServiceContext,
  client: CrmProvider,
  q: { studentId: string; stage: PipelineStage; eventId: string },
): Promise<'moved' | 'not_configured' | 'no_contact'> {
  const [row] = await tx
    .select({ integrations: orgSettings.integrations })
    .from(orgSettings)
    .where(eq(orgSettings.organizationId, ctx.orgId));
  const settings = GhlSettings.safeParse((row?.integrations as { ghl?: unknown } | undefined)?.ghl);
  // The owner's stage map on the GHL page (A4b), once she turned it on, wins over the older per-school setting.
  const [conn] = (
    await tx.execute<{ map: unknown; on: boolean }>(
      sql`select stage_map map, (stage_push and write_back) "on" from ghl_connections where status = 'connected'`,
    )
  ).rows;
  const map = conn?.on ? parseStageMap(conn.map) : null;
  const mapped = map
    ? placeFor(map, q.stage === 'trial_converted' ? 'joined' : 'trial_booked')
    : null;
  const pipeline = map
    ? mapped && { pipelineId: map.pipelineId, stageId: mapped.stageId, status: mapped.status }
    : settings.success && settings.data.pipeline?.stages[q.stage]
      ? {
          pipelineId: settings.data.pipeline.pipelineId,
          stageId: settings.data.pipeline.stages[q.stage] as string,
          status: 'open' as const,
        }
      : null;
  if (!pipeline) return 'not_configured';
  const contacts = await tx
    .select({ id: guardians.id, ghl: guardians.ghlContactId })
    .from(guardians)
    .innerJoin(schema.students, eq(schema.students.householdId, guardians.householdId))
    .where(eq(schema.students.id, q.studentId));
  const linked = contacts.filter((c) => c.ghl);
  for (const c of linked) {
    await client.moveOpportunity(
      { organizationId: ctx.orgId, idempotencyKey: `${q.eventId}:${c.id}` },
      {
        contactExternalId: c.ghl as string,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        status: pipeline.status,
      },
    );
  }
  return linked.length > 0 ? 'moved' : 'no_contact';
}

export async function ghlSettings(
  tx: Tx,
  orgId: string,
): Promise<{ locationId: string; tagMap: TagMap } | null> {
  const [row] = await tx
    .select({ integrations: orgSettings.integrations })
    .from(orgSettings)
    .where(eq(orgSettings.organizationId, orgId));
  const parsed = GhlSettings.safeParse((row?.integrations as { ghl?: unknown } | undefined)?.ghl);
  return parsed.success
    ? { locationId: parsed.data.locationId, tagMap: parsed.data.tagMap as TagMap }
    : null;
}

/** Names the org's GHL location (its token is kept sealed with the business's own connection, `ghl_connections`). */
export async function saveGhlLocation(
  tx: Tx,
  ctx: ServiceContext,
  locationId: string,
  tagMap: TagMap,
) {
  const ghl = { locationId, tagMap };
  await tx
    .update(orgSettings)
    .set({
      integrations: sql`jsonb_set(${orgSettings.integrations}, '{ghl}', ${JSON.stringify(ghl)}::jsonb)`,
    })
    .where(eq(orgSettings.organizationId, ctx.orgId));
}

export async function listImportRuns(tx: Tx, limit = 10) {
  return tx
    .select()
    .from(importRuns)
    .where(eq(importRuns.provider, 'ghl'))
    .orderBy(desc(importRuns.startedAt))
    .limit(limit);
}

/** Asks the worker to run an import; the web request returns at once. */
export async function requestContactImport(tx: Tx, ctx: ServiceContext): Promise<string> {
  const [run] = await tx
    .insert(importRuns)
    .values({ organizationId: ctx.orgId, provider: 'ghl', kind: 'contacts', createdBy: ctx.userId })
    .returning({ id: importRuns.id });
  const runId = (run as { id: string }).id;
  await emit(tx, {
    organizationId: ctx.orgId,
    type: 'crm.import_requested',
    payload: { importRunId: runId },
    idempotencyKey: `crm.import_requested:${runId}`,
  });
  return runId;
}

/**
 * Reads all contacts, plans the import against current guardians, and applies it in the caller's transaction:
 * links by phone/email, creates a household + guardian for new people, and records a report line per contact.
 * Safe to run again: a second run only finds already-linked contacts.
 */
export async function runContactImport(
  tx: Tx,
  ctx: ServiceContext,
  client: GhlClient,
  tagMap: TagMap,
  importRunId?: string,
): Promise<{ runId: string; plan: ImportPlan }> {
  const contacts: GhlContact[] = [];
  for await (const c of allContacts(client, { organizationId: ctx.orgId, idempotencyKey: 'read' }))
    contacts.push(c);

  const existing = await tx
    .select({
      id: guardians.id,
      householdId: guardians.householdId,
      phoneE164: guardians.phoneE164,
      email: guardians.email,
      ghlContactId: guardians.ghlContactId,
    })
    .from(guardians);
  const plan = planContactImport(contacts, existing, tagMap);

  for (const a of plan.actions) await apply(tx, ctx, a);

  const report = plan.actions.map(reportLine);
  let runId = importRunId;
  if (runId) {
    await tx
      .update(importRuns)
      .set({ status: 'succeeded', stats: plan.stats, report, finishedAt: new Date() })
      .where(eq(importRuns.id, runId));
  } else {
    const [row] = await tx
      .insert(importRuns)
      .values({
        organizationId: ctx.orgId,
        provider: 'ghl',
        kind: 'contacts',
        status: 'succeeded',
        stats: plan.stats,
        report,
        createdBy: ctx.userId,
        finishedAt: new Date(),
      })
      .returning({ id: importRuns.id });
    runId = (row as { id: string }).id;
  }
  return { runId, plan };
}

async function apply(tx: Tx, ctx: ServiceContext, a: ImportAction) {
  if (a.action === 'link') {
    const [g] = await tx.select().from(guardians).where(eq(guardians.id, a.guardianId));
    if (!g) return;
    await tx
      .update(guardians)
      .set({
        ghlContactId: a.ghlId,
        crmProfile: a.profile,
        // The guardian's own data wins on link; the hash makes the next push send it to GHL once.
        ghlSyncedHash: null,
        ghlSyncedAt: new Date(),
      })
      .where(eq(guardians.id, a.guardianId));
    await emit(tx, {
      organizationId: ctx.orgId,
      type: 'people.guardian_upserted',
      payload: { guardianId: a.guardianId, source: 'import' },
      idempotencyKey: `people.guardian_upserted:${a.guardianId}:linked:${a.ghlId}`,
    });
  } else if (a.action === 'create') {
    const c = a.contact;
    const [h] = await tx
      .insert(households)
      .values({
        organizationId: ctx.orgId,
        displayName: `משפחת ${c.lastName || c.firstName}`,
        notes: 'יובא מ-GHL',
      })
      .returning({ id: households.id });
    const fields = {
      firstName: c.firstName || c.lastName,
      lastName: c.lastName || '-',
      phoneE164: c.phoneE164,
      email: c.email,
    };
    await tx.insert(guardians).values({
      organizationId: ctx.orgId,
      householdId: (h as { id: string }).id,
      ...fields,
      isBillingContact: true,
      ghlContactId: c.ghlId,
      crmProfile: a.profile,
      // Came from GHL as-is: nothing to push back.
      ghlSyncedHash: syncHash(fields),
      ghlSyncedAt: new Date(),
    });
  }
}

function reportLine(a: ImportAction): Record<string, unknown> {
  switch (a.action) {
    case 'link':
      return { ghlId: a.ghlId, action: a.action, guardianId: a.guardianId, matchedBy: a.matchedBy };
    case 'create':
      return {
        ghlId: a.ghlId,
        action: a.action,
        name: `${a.contact.firstName} ${a.contact.lastName}`.trim(),
      };
    default:
      return { ...a };
  }
}

/**
 * OS → GHL for one guardian. Skips when nothing changed since the last exchange (including the echo of a GHL
 * webhook we just applied). The idempotency key is the outbox event id, so a retried event upserts once.
 *
 * A guardian with no GHL id goes through GHL's upsert, which dedupes on phone and email. When another guardian
 * of the same business is already linked by that phone or email, GHL would hand back that guardian's contact:
 * pushing would write this guardian's name over it, and saving the id would break the one-contact-per-guardian
 * rule (guardians_org_ghl). Such a guardian is a 'duplicate': it is not pushed, and its hash is recorded so the
 * same data is not tried again. The same holds when GHL still answers with a contact someone else holds.
 */
export async function pushGuardian(
  tx: Tx,
  ctx: ServiceContext,
  client: GhlClient,
  guardianId: string,
  idempotencyKey: string,
): Promise<'pushed' | 'unchanged' | 'missing' | 'duplicate'> {
  const [g] = await tx.select().from(guardians).where(eq(guardians.id, guardianId));
  if (!g) return 'missing';
  if (!shouldPush(g)) return 'unchanged';
  const markDuplicate = async () => {
    await tx
      .update(guardians)
      .set({ ghlSyncedHash: syncHash(g), ghlSyncedAt: new Date() })
      .where(eq(guardians.id, guardianId));
    return 'duplicate' as const;
  };
  if (!g.ghlContactId && (g.phoneE164 || g.email)) {
    const [twin] = await tx
      .select({ id: guardians.id })
      .from(guardians)
      .where(
        and(
          eq(guardians.organizationId, g.organizationId),
          ne(guardians.id, g.id),
          isNotNull(guardians.ghlContactId),
          or(
            g.phoneE164 ? eq(guardians.phoneE164, g.phoneE164) : undefined,
            g.email ? eq(guardians.email, g.email) : undefined,
          ),
        ),
      )
      .limit(1);
    if (twin) return markDuplicate();
  }
  const { externalId } = await client.upsertContact(
    { organizationId: ctx.orgId, idempotencyKey },
    {
      externalId: g.ghlContactId ?? undefined,
      firstName: g.firstName,
      lastName: g.lastName,
      phoneE164: g.phoneE164 ?? undefined,
      email: g.email ?? undefined,
      tags: [],
      customFields: {},
    },
  );
  if (externalId !== g.ghlContactId) {
    const [holder] = await tx
      .select({ id: guardians.id })
      .from(guardians)
      .where(
        and(
          eq(guardians.organizationId, g.organizationId),
          eq(guardians.ghlContactId, externalId),
          ne(guardians.id, g.id),
        ),
      )
      .limit(1);
    if (holder) return markDuplicate();
  }
  await tx
    .update(guardians)
    .set({ ghlContactId: externalId, ghlSyncedHash: syncHash(g), ghlSyncedAt: new Date() })
    .where(eq(guardians.id, guardianId));
  return 'pushed';
}

/** GHL → OS: a ContactCreate/ContactUpdate webhook for a linked guardian. Unknown contacts wait for an import. */
export async function applyContactWebhook(
  tx: Tx,
  contact: GhlContact,
): Promise<'updated' | 'echo' | 'unknown_contact'> {
  const [g] = await tx.select().from(guardians).where(eq(guardians.ghlContactId, contact.id));
  if (!g) return 'unknown_contact';
  const update = inboundUpdate(g, contact);
  if (!update) return 'echo';
  // No outbox event: the change came from GHL, and the matching hash stops it from being pushed back.
  await tx
    .update(guardians)
    .set({ ...update, ghlSyncedAt: new Date() })
    .where(eq(guardians.id, g.id));
  return 'updated';
}
