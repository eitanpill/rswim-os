/**
 * The ongoing sync from a business's own GHL sub-account (feature A4). Once the owner turns it on, the worker reads
 * every few minutes what GHL changed since its last run: a contact linked to a family updates that family's parent (as
 * GHL's contact webhook would), a contact with a phone or email already on file is linked, a lead on file is filled
 * in and linked, and anyone else becomes a lead with source "ghl". Then every linked lead follows its GHL pipeline
 * stage when that stage moved in GHL. Nothing is deleted. Only when the owner allowed writing to GHL, mapped her
 * pipeline and turned it on (feature A4b) does a lead that moved here move its GHL opportunity too, in the same run.
 */
import { sql, type Tx } from '@rswim/db';
import type { ServiceContext } from '@rswim/domain-core';
import type { LeadStage } from '@rswim/contracts';
import {
  contactChangedAt,
  type GhlBridgeClient,
  type GhlClient,
  type GhlContact,
  type GhlOpportunity,
} from '@rswim/integrations';
import { isPersonalContact } from './personal';
import { normaliseContact } from './policies';
import { applyContactWebhook } from './services';
import { opportunityByContact } from './smart-policies';
import {
  movedHereSince,
  opportunityIn,
  parseStageMap,
  pushTarget,
  stagePushOn,
  type GhlStageMap,
} from './push-policies';
import {
  ghlPlaceOf,
  newLeadStage,
  nextSyncCursor,
  syncAction,
  syncedLeadStage,
  type SyncMatches,
} from './sync-policies';

/** At most this many changed contacts are read in one run; the rest wait for the next. */
export const GHL_SYNC_MAX_CONTACTS = 1000;
/** At most this many opportunities are read in one run (100 a page). */
export const GHL_SYNC_MAX_OPPORTUNITIES = 3000;
/** At most this many opportunities are moved in GHL in one run (the first run after mapping may have many). */
export const GHL_PUSH_MAX = 200;

/** The last sync run, as the owner sees it on the GHL page. */
export interface GhlSyncState {
  at: string;
  /** Contacts GHL changed since the run before. */
  contacts: number;
  newLeads: number;
  leadsUpdated: number;
  /** Family parents GHL changed (name, phone, email). */
  people: number;
  /** People on file newly linked to their GHL contact. */
  linked: number;
  /** Leads moved to follow their GHL pipeline stage. */
  stages: number;
  skipped: number;
  /** More contacts changed than one run reads. */
  capped: boolean;
  /** GHL's refusal, when the run could not read the sub-account. */
  error: string | null;
  /** Opportunities moved in GHL to follow their lead's stage here (A4b; absent from runs before it). */
  pushed?: number;
  /** Moves GHL refused, and the first refusal. */
  pushFailed?: number;
  pushError?: string | null;
  /** More leads to move than one run moves. */
  pushCapped?: boolean;
}

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

const emptyState = (now: Date): GhlSyncState => ({
  at: now.toISOString(),
  contacts: 0,
  newLeads: 0,
  leadsUpdated: 0,
  people: 0,
  linked: 0,
  stages: 0,
  skipped: 0,
  capped: false,
  error: null,
  pushed: 0,
  pushFailed: 0,
  pushError: null,
  pushCapped: false,
});

/**
 * A4b: each linked lead the office (or the bot) moved here since the last run, whose stage maps to another place in
 * GHL, moves its opportunity there (created in the mapped pipeline when it has none). Only those: a lead GHL moved, or
 * one that sat still, is never pushed back to a coarser stage. The place written is remembered, so the next read does
 * not take it for a move GHL made. A refusal is counted on the run and not tried again.
 */
async function pushStages(
  tx: Tx,
  ctx: ServiceContext,
  crm: GhlClient,
  map: GhlStageMap,
  linked: readonly {
    id: string;
    stage: LeadStage;
    ghlContactId: string;
    ghlStage: string | null;
  }[],
  oppFor: (contactId: string) => GhlOpportunity | undefined,
  now: Date,
  state: GhlSyncState,
) {
  const due = linked
    .map((lead) => ({ lead, target: pushTarget(lead, map, oppFor(lead.ghlContactId)) }))
    .filter((d) => d.target !== null);
  state.pushCapped = due.length > GHL_PUSH_MAX;
  for (const { lead, target } of due.slice(0, GHL_PUSH_MAX)) {
    if (!target) continue;
    try {
      await crm.moveOpportunity(
        { organizationId: ctx.orgId, idempotencyKey: `ghl-push:${lead.id}:${target.place}` },
        {
          contactExternalId: lead.ghlContactId,
          pipelineId: map.pipelineId,
          stageId: target.stageId,
          status: target.status,
        },
      );
    } catch (e) {
      state.pushFailed = (state.pushFailed ?? 0) + 1;
      state.pushError ??= (e instanceof Error ? e.message : String(e)).slice(0, 300);
      continue;
    }
    await tx.execute(
      sql`update leads set ghl_stage = ${target.place}, updated_at = ${now.toISOString()}::timestamptz
          where id = ${lead.id}`,
    );
    state.pushed = (state.pushed ?? 0) + 1;
  }
}

async function saveState(
  tx: Tx,
  connectionId: string,
  state: GhlSyncState,
  syncedAt: Date | undefined,
) {
  await tx.execute(
    sql`update ghl_connections set sync_state = ${JSON.stringify(state)}::jsonb,
          synced_at = coalesce(${syncedAt?.toISOString() ?? null}::timestamptz, synced_at)
        where id = ${connectionId}`,
  );
}

async function matchesOf(tx: Tx, c: ReturnType<typeof normaliseContact>): Promise<SyncMatches> {
  const phone = c.phoneE164;
  const email = c.email;
  const [byGhl] = await rows<{ id: string }>(
    tx,
    sql`select id from guardians where ghl_contact_id = ${c.ghlId} limit 1`,
  );
  const [byContact] =
    phone || email
      ? await rows<{ id: string; ghlContactId: string | null }>(
          tx,
          sql`select id, ghl_contact_id "ghlContactId" from guardians
              where (${phone}::text is not null and phone_e164 = ${phone})
                 or (${email}::text is not null and lower(email) = ${email})
              order by (phone_e164 is not distinct from ${phone}) desc, created_at limit 1`,
        )
      : [];
  const [lead] = await rows<{ id: string; ghlContactId: string | null; name: string | null }>(
    tx,
    sql`select id, ghl_contact_id "ghlContactId", name from leads
        where ghl_contact_id = ${c.ghlId} or (${phone}::text is not null and phone_e164 = ${phone})
        order by (ghl_contact_id is not distinct from ${c.ghlId}) desc limit 1`,
  );
  const [other] = phone
    ? await rows<{ diver: boolean; staff: boolean }>(
        tx,
        sql`select exists (select 1 from dive_divers where phone_e164 = ${phone}) diver,
                   exists (select 1 from staff_members where phone_e164 = ${phone}) staff`,
      )
    : [];
  return {
    personByGhl: byGhl?.id ?? null,
    personByContact: byContact ?? null,
    lead: lead ?? null,
    diver: other?.diver ?? false,
    staff: other?.staff ?? false,
    personal: await isPersonalContact(tx, phone),
  };
}

/** The GHL contact is free to link: no other lead (or guardian) carries it already. */
async function ghlIdFree(tx: Tx, table: 'leads' | 'guardians', ghlId: string) {
  const [row] = await rows<{ taken: boolean }>(
    tx,
    table === 'leads'
      ? sql`select exists (select 1 from leads where ghl_contact_id = ${ghlId}) taken`
      : sql`select exists (select 1 from guardians where ghl_contact_id = ${ghlId}) taken`,
  );
  return !row?.taken;
}

/**
 * One sync run for the business in scope (the worker, every few minutes). Returns what it did, or null when the sync
 * is off. The first run after the owner turned it on only notes the moment: the past is the smart import's.
 */
export async function runGhlSync(
  tx: Tx,
  ctx: ServiceContext,
  ghl: { crm: GhlClient; bridge: GhlBridgeClient },
  now: Date = new Date(),
): Promise<GhlSyncState | null> {
  const [conn] = await rows<{
    id: string;
    syncedAt: Date | string | null;
    lastRunAt: string | null;
    writeBack: boolean;
    stagePush: boolean;
    stageMap: unknown;
  }>(
    tx,
    sql`select id, synced_at "syncedAt", sync_state ->> 'at' "lastRunAt", write_back "writeBack",
               stage_push "stagePush", stage_map "stageMap"
        from ghl_connections where status = 'connected' and sync for update`,
  );
  if (!conn) return null;
  const state = emptyState(now);
  if (!conn.syncedAt) {
    await saveState(tx, conn.id, state, now);
    return state;
  }
  const since = new Date(conn.syncedAt);
  let contacts: GhlContact[];
  let opps;
  try {
    contacts = await ghl.crm.changedContacts(
      { organizationId: ctx.orgId, idempotencyKey: `ghl-sync:${now.toISOString()}` },
      since,
      GHL_SYNC_MAX_CONTACTS,
    );
    opps = await ghl.bridge.opportunities(GHL_SYNC_MAX_OPPORTUNITIES);
  } catch (e) {
    state.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await saveState(tx, conn.id, state, undefined);
    return state;
  }
  const oppOf = opportunityByContact(opps);
  const map = parseStageMap(conn.stageMap);
  const push = stagePushOn({ ...conn, sync: true, stageMap: map });
  const lastRunAt = conn.lastRunAt ? new Date(conn.lastRunAt) : null;
  // With a map, a contact's opportunity in the mapped pipeline is the one the lead follows and moves.
  const oppFor = opportunityIn(map?.pipeline ?? null, opps, oppOf);
  state.contacts = contacts.length;
  state.capped = contacts.length >= GHL_SYNC_MAX_CONTACTS;

  for (const raw of contacts) {
    const c = normaliseContact(raw);
    const action = syncAction(c, await matchesOf(tx, c));
    switch (action.kind) {
      case 'update_person':
        if ((await applyContactWebhook(tx, raw)) === 'updated') state.people++;
        break;
      case 'link_person':
        if (await ghlIdFree(tx, 'guardians', c.ghlId)) {
          await tx.execute(
            sql`update guardians set ghl_contact_id = ${c.ghlId}, ghl_synced_at = ${now.toISOString()}::timestamptz
                where id = ${action.guardianId} and ghl_contact_id is null`,
          );
          state.linked++;
        } else state.skipped++;
        break;
      case 'fill_lead': {
        const link = action.link && (await ghlIdFree(tx, 'leads', c.ghlId));
        if (!link && !action.name) {
          state.skipped++;
          break;
        }
        await tx.execute(
          sql`update leads set name = coalesce(name, ${action.name}),
                ghl_contact_id = coalesce(ghl_contact_id, ${link ? c.ghlId : null})
              where id = ${action.leadId}`,
        );
        state.leadsUpdated++;
        break;
      }
      case 'new_lead': {
        if (!(await ghlIdFree(tx, 'leads', c.ghlId))) {
          state.skipped++;
          break;
        }
        const opp = oppOf.get(c.ghlId);
        const name = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.email;
        const [made] = await rows<{ id: string }>(
          tx,
          sql`insert into leads (organization_id, name, phone_e164, source, stage, note, details, ghl_contact_id, ghl_stage)
              values (${ctx.orgId}, ${name}, ${c.phoneE164}, 'ghl', ${newLeadStage(opp)}, ${c.email},
                      ${JSON.stringify({ ghlContactId: c.ghlId, pipeline: opp?.pipeline ?? null, stage: opp?.stage ?? null })}::jsonb,
                      ${c.ghlId}, ${ghlPlaceOf(opp)})
              on conflict do nothing
              returning id`,
        );
        if (made) state.newLeads++;
        else state.skipped++;
        break;
      }
      default:
        state.skipped++;
    }
  }

  // Every linked lead follows its GHL pipeline stage when that stage moved in GHL since the last look, unless the
  // office moved it here since the last run and its move goes to GHL (below).
  const linked = await rows<{
    id: string;
    stage: LeadStage;
    ghlContactId: string;
    ghlStage: string | null;
    stageChangedAt: Date | string | null;
  }>(
    tx,
    sql`select id, stage, ghl_contact_id "ghlContactId", ghl_stage "ghlStage", stage_changed_at "stageChangedAt"
        from leads where ghl_contact_id is not null`,
  );
  const movedHere: typeof linked = [];
  for (const lead of linked) {
    if (movedHereSince(lead.stageChangedAt ? new Date(lead.stageChangedAt) : null, lastRunAt)) {
      movedHere.push(lead);
      if (push) continue;
    }
    const next = syncedLeadStage(lead, oppFor(lead.ghlContactId));
    if (next.stage === null && next.seen === lead.ghlStage) continue;
    await tx.execute(
      next.stage
        ? sql`update leads set stage = ${next.stage}, stage_changed_at = ${now.toISOString()}::timestamptz,
                lost_reason = null, ghl_stage = ${next.seen}
              where id = ${lead.id}`
        : sql`update leads set ghl_stage = ${next.seen} where id = ${lead.id}`,
    );
    if (next.stage) state.stages++;
  }

  if (push && map) await pushStages(tx, ctx, ghl.crm, map, movedHere, oppFor, now, state);

  await saveState(tx, conn.id, state, nextSyncCursor(since, contacts.map(contactChangedAt)));
  return state;
}
