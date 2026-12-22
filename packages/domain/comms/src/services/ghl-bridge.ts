/**
 * WhatsApp through the business's own GHL sub-account (the GHL bridge). The number stays in GHL, where the business
 * already has it; we never talk to Meta. The owner enters the sub-account's location id and a Private Integration
 * token (sealed with the org's data key, never shown again) and adds one workflow in GHL: "Customer replied" on
 * WhatsApp → a webhook to the connection's hook URL. The hook only tells us *which contact* wrote; the worker then reads
 * that conversation from GHL's API with the business's own token, so a forged call can at most make us read our own
 * data. People's messages go into the inbox (and to the bots) once by GHL's id; answers someone else wrote in GHL (a
 * person, or the old GHL bot) are kept on the log, and in live mode give that conversation to a person.
 *
 * shadow mode (the default) lets the bots read everything and write their answers as suggestions that a person sends
 * or drops on the conversations screen; nothing a bot writes goes out alone, and the brain's actions from WhatsApp
 * wait for the owner. live lets them answer.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  GhlBridgeConnectInput,
  GhlBridgeModeInput,
  GhlStageMapInput,
  GhlWhatsAppInput,
  LEAD_STAGES,
  toE164IL,
  type GhlBridgeMode,
} from '@rswim/contracts';
import { and, eq, gte, inArray, schema, sql, type Tx } from '@rswim/db';
import {
  decryptField,
  DomainError,
  emit,
  encryptField,
  orgDataKey,
  type ServiceContext,
} from '@rswim/domain-core';
import {
  chatCatchUp,
  isPersonalContact,
  parseStageMap,
  stageMapFrom,
  type GhlSyncState,
} from '@rswim/domain-crm';
import { senderOf } from '@rswim/domain-people';
import type { GhlBridgeClient, GhlSurvey } from '@rswim/integrations';
import {
  ghlFieldKey,
  GHL_TEMPLATE_FIELD,
  ghlPullPlan,
  ghlTemplateLinks,
  ghlTemplateName,
  templateVariables,
  type GhlPullPlan,
} from '../policies';
import { ensureCommsDefaults } from './templates';
import { followBridgeMode } from './bot-setup';
import { intakeInbound } from './inbox';

const { ghlConnections, chatHolds, inboundMessages, messages, messageTemplates } = schema;

export const GHL_BRIDGE_CHECK_REQUESTED = 'comms.ghl_bridge_check_requested';
export const GHL_BRIDGE_PULL_REQUESTED = 'comms.ghl_bridge_pull_requested';

const enc = (rowId: string) => ({ table: 'ghl_connections', column: 'enc_token', rowId });
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** The bridge as the owner and the office see it: never its token. */
export async function ghlBridge(tx: Tx) {
  const [row] = await tx
    .select({
      id: ghlConnections.id,
      status: ghlConnections.status,
      mode: ghlConnections.mode,
      locationId: ghlConnections.locationId,
      // Only the owner gets it back (null for the office), through app.ghl_hook_token().
      hookToken: sql<string | null>`app.ghl_hook_token()`,
      locationName: ghlConnections.locationName,
      checkedAt: ghlConnections.checkedAt,
      checkError: ghlConnections.checkError,
      lastInboundAt: ghlConnections.lastInboundAt,
      lastError: ghlConnections.lastError,
      foreignReplies: ghlConnections.foreignReplies,
      lastForeignAt: ghlConnections.lastForeignAt,
      whatsapp: ghlConnections.whatsapp,
      summary: ghlConnections.summary,
      templateLinks: ghlConnections.templateLinks,
      writeBack: ghlConnections.writeBack,
      sync: ghlConnections.sync,
      syncedAt: ghlConnections.syncedAt,
      syncState: ghlConnections.syncState,
      stageMap: ghlConnections.stageMap,
      stagePush: ghlConnections.stagePush,
      connectedAt: ghlConnections.connectedAt,
      updatedAt: ghlConnections.updatedAt,
    })
    .from(ghlConnections);
  return row
    ? {
        ...row,
        mode: row.mode as GhlBridgeMode,
        summary: row.summary as GhlSurvey | null,
        templateLinks: row.templateLinks as GhlTemplateLinks | null,
        syncState: row.syncState as GhlSyncState | null,
        stageMap: parseStageMap(row.stageMap),
      }
    : null;
}
export type GhlBridgeView = NonNullable<Awaited<ReturnType<typeof ghlBridge>>>;

/** The hook GHL's workflow calls: the connection and its secret token in the path. */
export const ghlBridgeHookPath = (b: { id: string; hookToken: string }) =>
  `/api/webhooks/ghl/bridge/${b.id}/${b.hookToken}`;

/**
 * The owner connects (or replaces) the sub-account: any business, on its own (the GHL connection). The token is
 * sealed; the hook token and the WhatsApp choice are kept when the connection already had them (GHL's workflow keeps
 * working), and a new connection serves contacts and pipelines only until the owner turns WhatsApp on. The worker then
 * checks the token and surveys the sub-account; only a passed check makes the location id the school's GHL location
 * for contacts and pipelines (`runGhlBridgeCheck`).
 */
export async function connectGhlBridge(tx: Tx, ctx: ServiceContext, raw: GhlBridgeConnectInput) {
  const input = GhlBridgeConnectInput.parse(raw);
  const dek = await orgDataKey(tx, ctx.orgId);
  if (!dek) throw new DomainError('ghlBridge.errors.noMasterKey');
  const [existing] = await tx
    .select({ id: ghlConnections.id, hookToken: sql<string | null>`app.ghl_hook_token()` })
    .from(ghlConnections)
    .where(eq(ghlConnections.organizationId, ctx.orgId));
  const rowId = existing?.id ?? randomUUID();
  const values = {
    status: 'connected',
    locationId: input.locationId,
    encToken: encryptField(dek, input.token, enc(rowId)),
    locationName: null,
    summary: null,
    checkedAt: null,
    checkError: null,
    lastError: null,
    connectedBy: ctx.userId,
  };
  if (existing) {
    const rows = await tx
      .update(ghlConnections)
      .set(values)
      .where(eq(ghlConnections.id, rowId))
      .returning({ id: ghlConnections.id });
    if (!rows.length) throw new DomainError('ghlBridge.errors.ownerOnly');
  } else {
    await tx.insert(ghlConnections).values({
      id: rowId,
      organizationId: ctx.orgId,
      mode: 'shadow',
      hookToken: randomBytes(24).toString('hex'),
      connectedAt: new Date(),
      ...values,
    });
  }
  await emitCheck(tx, ctx.orgId, rowId);
  return { id: rowId };
}

async function emitCheck(tx: Tx, orgId: string, connectionId: string) {
  await emit(tx, {
    organizationId: orgId,
    type: GHL_BRIDGE_CHECK_REQUESTED,
    payload: { connectionId },
    idempotencyKey: `${GHL_BRIDGE_CHECK_REQUESTED}:${connectionId}:${randomUUID()}`,
  });
}

/** The owner's connected bridge, updated, or a refusal: only the owner's update reaches the row (RLS). */
async function ownBridge(tx: Tx, set: Partial<typeof ghlConnections.$inferInsert>) {
  const [row] = await tx
    .update(ghlConnections)
    .set(set)
    .where(eq(ghlConnections.status, 'connected'))
    .returning({ id: ghlConnections.id });
  if (!row) throw new DomainError('ghlBridge.errors.notConnected');
  return row.id;
}

/** "Check the connection" again: the worker reads the sub-account with the token. */
export async function requestGhlBridgeCheck(tx: Tx, ctx: ServiceContext) {
  const id = await ownBridge(tx, { checkedAt: null, checkError: null });
  await emitCheck(tx, ctx.orgId, id);
}

/**
 * Shadow (bots suggest) or live (bots answer). Going live is refused until the token checked out; each switch starts
 * the count of someone else's answers again, so the owner sees whether the old GHL bot is still on.
 */
export async function setGhlBridgeMode(tx: Tx, raw: GhlBridgeModeInput) {
  const { mode } = GhlBridgeModeInput.parse(raw);
  const view = await ghlBridge(tx);
  if (!view || view.status !== 'connected') throw new DomainError('ghlBridge.errors.notConnected');
  if (!view.whatsapp) throw new DomainError('ghlBridge.errors.whatsappOff');
  if (mode === 'live' && (!view.checkedAt || view.checkError))
    throw new DomainError('ghlBridge.errors.checkFirst');
  await ownBridge(tx, { mode, foreignReplies: 0, lastForeignAt: null });
  await followBridgeMode(tx, mode);
}

/**
 * The owner runs the business's WhatsApp through GHL, or stops. Only for a number already connected to WhatsApp inside
 * GHL (GHL's official WhatsApp), which the owner confirms; it always starts in shadow mode, so the old GHL bot and ours
 * are compared before anyone switches. Off: nothing more is read from GHL's conversations and sending goes the
 * school's other route; contacts and pipelines keep working.
 */
export async function setGhlWhatsApp(tx: Tx, raw: GhlWhatsAppInput) {
  const { on } = GhlWhatsAppInput.parse(raw);
  const view = await ghlBridge(tx);
  if (!view || view.status !== 'connected') throw new DomainError('ghlBridge.errors.notConnected');
  if (on === '1' && (!view.checkedAt || view.checkError))
    throw new DomainError('ghlBridge.errors.checkFirst');
  await ownBridge(tx, {
    whatsapp: on === '1',
    mode: 'shadow',
    foreignReplies: 0,
    lastForeignAt: null,
  });
  if (on === '1') await followBridgeMode(tx, 'shadow');
}

/**
 * Whether changes made here to a family (name, phone, email) are written to the matching GHL contact. Off by default:
 * connecting, importing and working never touch the sub-account until the owner turns this on.
 */
export async function setGhlWriteBack(tx: Tx, raw: GhlWhatsAppInput) {
  const { on } = GhlWhatsAppInput.parse(raw);
  const view = await ghlBridge(tx);
  if (!view || view.status !== 'connected') throw new DomainError('ghlBridge.errors.notConnected');
  await ownBridge(tx, { writeBack: on === '1' });
}

/**
 * The ongoing sync (feature A4): every few minutes new GHL contacts become leads, contacts on file are updated, and
 * linked leads follow their GHL pipeline stage. Only after a passed check; turning it on starts from that moment (the
 * worker's first run notes it), and turning it off and on again starts afresh.
 */
export async function setGhlSync(tx: Tx, raw: GhlWhatsAppInput) {
  const { on } = GhlWhatsAppInput.parse(raw);
  const view = await ghlBridge(tx);
  if (!view || view.status !== 'connected') throw new DomainError('ghlBridge.errors.notConnected');
  if (on === '1' && (!view.checkedAt || view.checkError))
    throw new DomainError('ghlBridge.errors.checkFirst');
  await ownBridge(tx, { sync: on === '1', syncedAt: null, syncState: null });
}

/**
 * The owner maps our lead stages to one pipeline of her sub-account (A4b), from the pipelines the last check found
 * (every stage picked from the same pipeline).
 * Saving a new map does not move anything by itself; changing the pipeline turns the writing off until she turns it on.
 */
export async function setGhlStageMap(tx: Tx, raw: GhlStageMapInput) {
  const input = GhlStageMapInput.parse(raw);
  const view = await ghlBridge(tx);
  if (!view || view.status !== 'connected') throw new DomainError('ghlBridge.errors.notConnected');
  const picked = LEAD_STAGES.flatMap((stage) => {
    const v = input[stage];
    return v
      ? [{ stage, pipelineId: v.split('|')[0] as string, stageId: v.split('|')[1] as string }]
      : [];
  });
  const pipelineIds = new Set(picked.map((p) => p.pipelineId));
  if (pipelineIds.size === 0) throw new DomainError('ghlConnection.stageMapErrors.nothingMapped');
  if (pipelineIds.size > 1) throw new DomainError('ghlConnection.stageMapErrors.mixedPipelines');
  const made = stageMapFrom(view.summary?.pipelines ?? null, {
    pipelineId: picked[0]?.pipelineId as string,
    wonOnJoin: input.wonOnJoin,
    ...Object.fromEntries(picked.map((p) => [p.stage, p.stageId])),
  });
  if (!made.ok) throw new DomainError(`ghlConnection.stageMapErrors.${made.error}`);
  const samePipeline = view.stageMap?.pipelineId === made.map.pipelineId;
  await ownBridge(tx, {
    stageMap: made.map,
    ...(samePipeline ? {} : { stagePush: false }),
  });
}

/**
 * Leads that move here move their GHL opportunity too (A4b). Only with writing to GHL allowed, the sync on and a map;
 * the first run after turning it on moves the leads moved here since the run before.
 */
export async function setGhlStagePush(tx: Tx, raw: GhlWhatsAppInput) {
  const { on } = GhlWhatsAppInput.parse(raw);
  const view = await ghlBridge(tx);
  if (!view || view.status !== 'connected') throw new DomainError('ghlBridge.errors.notConnected');
  if (on === '1') {
    if (!view.writeBack) throw new DomainError('ghlConnection.stagePushErrors.writeBack');
    if (!view.sync) throw new DomainError('ghlConnection.stagePushErrors.sync');
    if (!view.stageMap) throw new DomainError('ghlConnection.stagePushErrors.map');
  }
  await ownBridge(tx, { stagePush: on === '1' });
}

/**
 * The WhatsApp catch-up: conversations where the person wrote since the last look are read like a message GHL's
 * workflow reported, so a workflow that skipped one (re-entry off, paused, edited) loses nothing; reading twice brings
 * nothing twice. Answers how many conversations it asked to read, or null when WhatsApp does not run through GHL.
 */
export async function runGhlChatCatchUp(
  tx: Tx,
  ctx: ServiceContext,
  bridge: LoadedGhlBridge,
  client: GhlBridgeClient,
  now: Date = new Date(),
): Promise<number | null> {
  if (!bridge.whatsapp) return null;
  const [row] = await tx
    .select({ checkedAt: ghlConnections.chatsCheckedAt })
    .from(ghlConnections)
    .where(eq(ghlConnections.id, bridge.connectionId));
  let convs: Awaited<ReturnType<GhlBridgeClient['whatsappConversations']>> = [];
  if (row?.checkedAt) {
    try {
      convs = await client.whatsappConversations(100);
    } catch (e) {
      await tx
        .update(ghlConnections)
        .set({ lastError: errorText(e) })
        .where(eq(ghlConnections.id, bridge.connectionId));
      return 0;
    }
  }
  const { pull, checkedAt } = chatCatchUp(convs, row?.checkedAt ?? null, now);
  for (const c of pull)
    await emit(tx, {
      organizationId: ctx.orgId,
      type: GHL_BRIDGE_PULL_REQUESTED,
      payload: { connectionId: bridge.connectionId, contactId: c.contactId },
      idempotencyKey: `ghl-catch-up:${bridge.connectionId}:${c.contactId}:${c.lastMessageAt?.getTime()}`,
    });
  await tx
    .update(ghlConnections)
    .set({ chatsCheckedAt: checkedAt })
    .where(eq(ghlConnections.id, bridge.connectionId));
  return pull.length;
}

/** Switches the connection off: nothing more is read from GHL; sending falls back to the school's other route. */
export async function disconnectGhlBridge(tx: Tx) {
  await ownBridge(tx, { status: 'disconnected', mode: 'shadow' });
}

/**
 * The bridge's mode while WhatsApp runs through it, or null (no bridge, or GHL serves contacts only). Bots and the
 * brain ask before acting.
 */
export async function ghlBridgeMode(tx: Tx): Promise<GhlBridgeMode | null> {
  const r = await tx.execute<{ mode: GhlBridgeMode }>(
    sql`select mode from ghl_connections where status = 'connected' and whatsapp limit 1`,
  );
  return r.rows[0]?.mode ?? null;
}

export interface LoadedGhlBridge {
  connectionId: string;
  locationId: string;
  token: string;
  mode: GhlBridgeMode;
  /** WhatsApp runs through this sub-account (else it serves contacts and pipelines only). */
  whatsapp: boolean;
  /** Changes made here go to the sub-account's contacts (the owner's choice; off by default). */
  writeBack: boolean;
  connectedAt: Date;
}

/** The tenant's connected bridge with its token, opened as its system role (the worker). */
export async function loadGhlBridge(tx: Tx, orgId: string): Promise<LoadedGhlBridge | null> {
  const r = await tx.execute<{
    id: string;
    location_id: string;
    mode: GhlBridgeMode;
    whatsapp: boolean;
    write_back: boolean;
    connected_at: Date | string;
    t: Buffer;
  }>(
    sql`select id, location_id, mode, whatsapp, write_back, connected_at, enc_token t from ghl_connections
        where organization_id = ${orgId} and status = 'connected'`,
  );
  const row = r.rows[0];
  if (!row) return null;
  const dek = await orgDataKey(tx, orgId);
  if (!dek) throw new DomainError('ghlBridge.errors.noMasterKey');
  return {
    connectionId: row.id,
    locationId: row.location_id,
    token: decryptField(dek, row.t, enc(row.id)),
    mode: row.mode,
    whatsapp: row.whatsapp,
    writeBack: row.write_back,
    connectedAt: new Date(row.connected_at),
  };
}

/**
 * The worker's check: GHL answers for the location with the token, or says why not. A passed check also surveys the
 * sub-account (contacts, pipelines, tags, WhatsApp conversations, permissions it lacks) for the owner to see.
 */
export async function runGhlBridgeCheck(
  tx: Tx,
  bridge: LoadedGhlBridge,
  client: GhlBridgeClient,
): Promise<'ok' | 'failed'> {
  try {
    const loc = await client.location();
    const summary = await client.survey();
    await tx
      .update(ghlConnections)
      .set({ locationName: loc.name || null, summary, checkedAt: new Date(), checkError: null })
      .where(eq(ghlConnections.id, bridge.connectionId));
    // GHL accepted the token for this location: from now on it is the school's GHL location.
    await tx.execute(
      sql`update org_settings s set integrations = jsonb_set(coalesce(s.integrations, '{}'::jsonb), '{ghl}',
            jsonb_build_object('locationId', ${bridge.locationId}::text,
                               'tagMap', coalesce(s.integrations -> 'ghl' -> 'tagMap', '{}'::jsonb)))
          from ghl_connections c
          where c.id = ${bridge.connectionId} and s.organization_id = c.organization_id`,
    );
    return 'ok';
  } catch (e) {
    await tx
      .update(ghlConnections)
      .set({ checkedAt: new Date(), checkError: errorText(e) })
      .where(eq(ghlConnections.id, bridge.connectionId));
    return 'failed';
  }
}

export interface GhlTemplateLinks {
  at: string;
  /** WhatsApp templates the sub-account has. */
  found: number;
  /** Messages tied to a template just now. */
  linked: number;
  /** Our fixed names of active messages that nothing ties to a template yet (the setup still has to paste them). */
  missing: string[];
  /** Contact fields added for template values. */
  fieldsAdded: number;
  error: string | null;
}

/**
 * Finds our WhatsApp templates in the business's GHL by their fixed names (`ghlTemplateName`) and ties each message
 * to its own, and makes sure the contact fields their values travel in exist (the setup picks them when pasting). A message the owner tied by hand
 * keeps its template. Kept on the connection (`template_links`) for our setup to see what is still missing.
 */
export async function linkGhlTemplates(
  tx: Tx,
  orgId: string,
  bridge: LoadedGhlBridge,
  client: GhlBridgeClient,
  now = new Date(),
): Promise<GhlTemplateLinks> {
  await ensureCommsDefaults(tx, orgId);
  const ours = await tx
    .select({
      id: messageTemplates.id,
      key: messageTemplates.key,
      locale: messageTemplates.locale,
      body: messageTemplates.body,
      active: messageTemplates.active,
      ghlTemplateId: messageTemplates.ghlTemplateId,
    })
    .from(messageTemplates);
  const out: GhlTemplateLinks = {
    at: now.toISOString(),
    found: 0,
    linked: 0,
    missing: [],
    fieldsAdded: 0,
    error: null,
  };
  try {
    const theirs = await client.whatsappTemplates();
    out.found = theirs.length;
    const links = ghlTemplateLinks(ours, theirs);
    for (const l of links) {
      await tx
        .update(messageTemplates)
        .set({ ghlTemplateId: l.ghlTemplateId })
        .where(eq(messageTemplates.id, l.id));
    }
    out.linked = links.length;
    const tied = new Set([
      ...ours.filter((t) => t.ghlTemplateId !== null).map((t) => t.id),
      ...links.map((l) => l.id),
    ]);
    // Free text is what a person or a bot writes inside a conversation: it never goes as a template.
    const active = ours.filter((t) => t.active && t.key !== 'free_text');
    // GHL's public API lists no WhatsApp templates (seen on a live sub-account 2026-12-19): with none listed we can't
    // tell what is missing, and sending goes through the setup's workflow by name anyway (`GhlMessagingProvider`).
    out.missing = (theirs.length ? active : [])
      .filter((t) => !tied.has(t.id))
      .map((t) => ghlTemplateName(t.key, t.locale === 'en' ? 'en' : 'he'))
      .sort();
    const fields = [
      ...new Set(
        // Every active message's, before its template is pasted: the setup picks them in GHL's template editor.
        [
          ...active
            .flatMap((t) => templateVariables(t.body).filter((v) => v !== 'school_name'))
            .map(ghlFieldKey),
          // The name of the template the setup's workflow sends.
          GHL_TEMPLATE_FIELD,
        ],
      ),
    ].sort();
    if (fields.length) out.fieldsAdded = await client.ensureContactFields(fields);
  } catch (e) {
    out.error = errorText(e);
  }
  await tx
    .update(ghlConnections)
    .set({ templateLinks: out })
    .where(eq(ghlConnections.id, bridge.connectionId));
  return out;
}

/** A send through GHL that GHL refused: kept on the bridge, so the owner sees why. */
export async function recordGhlBridgeError(tx: Tx, error: string | null) {
  await tx
    .update(ghlConnections)
    .set({ lastError: error ? error.slice(0, 500) : null })
    .where(eq(ghlConnections.status, 'connected'));
}

// ─── The worker's read ──────────────────────────────────────────────────────

export interface GhlPullResult {
  inbound: number;
  duplicates: number;
  foreign: number;
  foreignReplies: number;
  deferred: number;
  /** The contact has no phone GHL would tell us, or GHL refused. */
  skipped?: 'no_phone' | 'ghl_error' | 'personal';
}

/**
 * Reads one contact's conversation from GHL and applies the plan (`ghlPullPlan`): the person's new WhatsApp messages
 * into the inbox, someone else's answers onto the log (a reply in live mode gives the conversation to a person).
 */
export async function runGhlBridgePull(
  tx: Tx,
  ctx: ServiceContext,
  bridge: LoadedGhlBridge,
  client: GhlBridgeClient,
  contactId: string,
  now: Date = new Date(),
): Promise<GhlPullResult & { plan?: GhlPullPlan }> {
  const out: GhlPullResult = {
    inbound: 0,
    duplicates: 0,
    foreign: 0,
    foreignReplies: 0,
    deferred: 0,
  };
  let list;
  let rawPhone;
  try {
    [list, rawPhone] = await Promise.all([
      client.recentMessages(contactId, 20),
      client.contactPhone(contactId),
    ]);
  } catch (e) {
    await tx
      .update(ghlConnections)
      .set({ lastError: errorText(e) })
      .where(eq(ghlConnections.id, bridge.connectionId));
    return { ...out, skipped: 'ghl_error' };
  }
  const phone = rawPhone ? toE164IL(rawPhone) : null;
  if (!phone) return { ...out, skipped: 'no_phone' };
  // The owner's personal contact: neither the person's messages nor her answers to them are the business's.
  if (
    (await isPersonalContact(tx, phone)) &&
    (await senderOf(tx, { phoneE164: phone, ghlContactId: contactId })) === null
  )
    return { ...out, skipped: 'personal' };
  const ids = list.map((m) => m.id);
  const known = new Set<string>();
  if (ids.length) {
    const ins = await tx
      .select({ id: inboundMessages.externalId })
      .from(inboundMessages)
      .where(and(eq(inboundMessages.provider, 'ghl'), inArray(inboundMessages.externalId, ids)));
    const outs = await tx
      .select({ id: messages.providerMessageId })
      .from(messages)
      .where(inArray(messages.providerMessageId, ids));
    for (const r of [...ins, ...outs]) if (r.id) known.add(r.id);
  }
  const ours = await tx
    .select({ body: messages.body })
    .from(messages)
    .where(
      and(
        eq(messages.toPhoneE164, phone),
        inArray(messages.status, ['queued', 'sent']),
        gte(messages.createdAt, new Date(now.getTime() - 24 * 3600_000)),
        sql`${messages.sourceEventType} is distinct from 'ghl.foreign'`,
      ),
    );
  const plan = ghlPullPlan({
    messages: list,
    known,
    ourTexts: new Set(ours.map((m) => (m.body ?? '').trim()).filter(Boolean)),
    connectedAt: bridge.connectedAt,
    now,
  });
  out.deferred = plan.deferred;
  for (const m of plan.inbound) {
    const r = await intakeInbound(tx, ctx, {
      provider: 'ghl',
      externalId: m.id,
      phoneE164: phone,
      ghlContactId: contactId,
      body: m.body,
      receivedAt: m.at,
    });
    if (r.outcome === 'duplicate') out.duplicates++;
    else if (r.outcome === 'stored') out.inbound++;
  }
  if (plan.inbound.length)
    await tx
      .update(ghlConnections)
      .set({ lastInboundAt: plan.inbound.at(-1)?.at ?? now })
      .where(eq(ghlConnections.id, bridge.connectionId));
  for (const m of plan.foreign) {
    const [row] = await tx
      .insert(messages)
      .values({
        organizationId: ctx.orgId,
        toPhoneE164: phone,
        templateKey: 'free_text',
        body: m.body,
        status: 'sent',
        sentAt: m.at,
        notBefore: m.at,
        createdAt: m.at,
        providerMessageId: m.id,
        sourceEventType: 'ghl.foreign',
        idempotencyKey: `ghl.foreign:${m.id}`,
        explanation: {
          code: m.reply ? 'ghl_bridge.foreign_reply' : 'ghl_bridge.foreign',
          params: {},
        },
      })
      .onConflictDoNothing()
      .returning({ id: messages.id });
    if (!row) continue;
    out.foreign++;
    if (!m.reply) continue;
    out.foreignReplies++;
    await tx
      .update(ghlConnections)
      .set({
        foreignReplies: sql`${ghlConnections.foreignReplies} + 1`,
        lastForeignAt: m.at,
      })
      .where(eq(ghlConnections.id, bridge.connectionId));
    // Someone else is answering this person: in live mode the bots step back, so nobody hears two answers.
    if (bridge.mode === 'live')
      await tx
        .insert(chatHolds)
        .values({ organizationId: ctx.orgId, phoneE164: phone, takenBy: null })
        .onConflictDoNothing();
  }
  return { ...out, plan };
}
