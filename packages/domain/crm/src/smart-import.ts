/**
 * The smart import from a business's own GHL sub-account (feature A2). The owner asks for it; the worker reads the
 * contacts, the opportunities and the newest WhatsApp conversations, sorts every contact (rules, then Claude where the
 * rules only guess) and keeps the result as a draft. Nothing is saved until the owner has reviewed the sort, corrected
 * it and pressed "bring in": then families (or divers) are created or linked and leads go to the leads board, in one
 * transaction, and the whole import can be taken back within a day. Nothing is ever written to GHL here.
 *
 * A run lives in `import_runs` (provider 'ghl', kind 'smart'): `source` holds the options, `report` the reviewed items,
 * `stats` the counts, `created` what bringing it in made.
 */
import { z } from 'zod';
import {
  IMPORT_UNDO_HOURS,
  SMART_MAX_CONVERSATIONS,
  SMART_MESSAGES_PER_CONVERSATION,
  SmartClass,
} from '@rswim/contracts';
import { sql, type Tx } from '@rswim/db';
import { DomainError, emit, toDomainError, type ServiceContext } from '@rswim/domain-core';
import {
  allContacts,
  type ContactAiVerdict,
  type ContactForAi,
  type GhlBridgeClient,
  type GhlClient,
  type GhlContact,
} from '@rswim/integrations';
import { addImportedPersonalContacts, removeImportedPersonalContacts } from './personal';
import { syncHash } from './policies';
import {
  familyNotes,
  needsReading,
  planSmartImport,
  smartStats,
  withVerdict,
  type ExistingPerson,
  type SmartItem,
} from './smart-policies';

export const SMART_IMPORT_REQUESTED = 'crm.smart_import_requested';
/** Contacts per Claude call. */
const AI_BATCH = 20;

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toDomainError(e) ?? e;
  }
}

export interface SmartCreated {
  households?: string[];
  divers?: string[];
  leads?: string[];
  /** Guardians linked to their GHL contact by this import, with the contact. */
  linked?: { guardianId: string; ghlId: string }[];
}

export interface SmartRun {
  id: string;
  status: string;
  useAi: boolean;
  /** Who read the conversations: a Claude model, the rules-only stand-in, or nobody. */
  reader: string | null;
  items: SmartItem[];
  stats: Record<string, number>;
  created: SmartCreated;
  error: string | null;
  startedAt: Date;
  committedAt: Date | null;
  undoneAt: Date | null;
  canUndo: boolean;
}

interface RunRow {
  id: string;
  status: string;
  source: { useAi?: boolean; reader?: string | null } | null;
  report: unknown;
  stats: Record<string, number> | null;
  created: SmartCreated | null;
  error: string | null;
  startedAt: string | Date;
  committedAt: string | Date | null;
  undoneAt: string | Date | null;
  open: boolean;
}

const date = (v: string | Date | null) => (v === null ? null : new Date(v));

function toRun(r: RunRow): SmartRun {
  return {
    id: r.id,
    status: r.status,
    useAi: r.source?.useAi ?? false,
    reader: r.source?.reader ?? null,
    items: Array.isArray(r.report) ? (r.report as SmartItem[]) : [],
    stats: r.stats ?? {},
    created: r.created ?? {},
    error: r.error,
    startedAt: new Date(r.startedAt),
    committedAt: date(r.committedAt),
    undoneAt: date(r.undoneAt),
    canUndo: r.status === 'succeeded' && r.open,
  };
}

const RUN_COLUMNS = sql`id, status, source, report, stats, created, error, created_at "startedAt",
  committed_at "committedAt", undone_at "undoneAt",
  (committed_at is not null and committed_at > now() - make_interval(hours => ${IMPORT_UNDO_HOURS})) as open`;

// ─── Reads ──────────────────────────────────────────────────────────────────

/** The business's smart imports, newest first (without their items). */
export async function listSmartImports(tx: Tx, limit = 10): Promise<Omit<SmartRun, 'items'>[]> {
  const r = await rows<RunRow>(
    tx,
    sql`select ${RUN_COLUMNS} from import_runs where provider = 'ghl' and kind = 'smart'
        order by created_at desc limit ${limit}`,
  );
  return r.map((x) => {
    const { items: _items, ...run } = toRun({ ...x, report: [] });
    return run;
  });
}

export async function getSmartImport(tx: Tx, id: string): Promise<SmartRun | null> {
  const [r] = await rows<RunRow>(
    tx,
    sql`select ${RUN_COLUMNS} from import_runs where id = ${id} and provider = 'ghl' and kind = 'smart'`,
  );
  return r ? toRun(r) : null;
}

// ─── Asking ─────────────────────────────────────────────────────────────────

export const SmartImportInput = z.object({
  /** Claude reads the newest WhatsApp conversations to sort the contacts the rules cannot. */
  useAi: z.preprocess((v) => v === 'on' || v === 'true' || v === true, z.boolean()),
});

/** Asks the worker to read the sub-account; one at a time per business. Returns the run. */
export async function requestSmartImport(
  tx: Tx,
  ctx: ServiceContext,
  raw: z.input<typeof SmartImportInput>,
): Promise<string> {
  const { useAi } = SmartImportInput.parse(raw);
  const [busy] = await rows<{ id: string }>(
    tx,
    sql`select id from import_runs where provider = 'ghl' and kind = 'smart' and status = 'running'
          and created_at > now() - interval '1 hour' limit 1`,
  );
  if (busy) throw new DomainError('ghlImport.errors.running');
  const [run] = await rows<{ id: string }>(
    tx,
    sql`insert into import_runs (organization_id, provider, kind, status, source, created_by)
        values (${ctx.orgId}, 'ghl', 'smart', 'running', ${JSON.stringify({ useAi })}::jsonb, ${ctx.userId})
        returning id`,
  );
  const id = (run as { id: string }).id;
  await emit(tx, {
    organizationId: ctx.orgId,
    type: SMART_IMPORT_REQUESTED,
    payload: { importRunId: id },
    idempotencyKey: `${SMART_IMPORT_REQUESTED}:${id}`,
  });
  return id;
}

// ─── Reading (the worker) ───────────────────────────────────────────────────

async function vertical(tx: Tx): Promise<'swim' | 'freediving'> {
  const [r] = await rows<{ vertical: string }>(
    tx,
    sql`select vertical from organizations where id = app.current_org()`,
  );
  return r?.vertical === 'freediving' ? 'freediving' : 'swim';
}

/** Who is already on file: a swim school's guardians, a club's divers. */
async function people(tx: Tx, kind: 'swim' | 'freediving'): Promise<ExistingPerson[]> {
  return kind === 'swim'
    ? rows<ExistingPerson>(
        tx,
        sql`select id, phone_e164 "phoneE164", email, ghl_contact_id "ghlContactId" from guardians`,
      )
    : rows<ExistingPerson>(
        tx,
        sql`select id, phone_e164 "phoneE164", email, null "ghlContactId" from dive_divers`,
      );
}

export interface SmartReadDeps {
  crm: GhlClient;
  bridge: GhlBridgeClient;
  /** Claude (or its stand-in), already wrapped by the caller to count its tokens; null reads nothing. */
  classify:
    | ((input: {
        business: 'swim' | 'freediving';
        contacts: ContactForAi[];
      }) => Promise<ContactAiVerdict[]>)
    | null;
  reader: string | null;
}

/**
 * Reads the sub-account and keeps the sorted contacts as a draft for the owner. A run that is no longer running (taken
 * back, or read already) is left alone, so a retried event does nothing.
 */
export async function runSmartImport(
  tx: Tx,
  ctx: ServiceContext,
  deps: SmartReadDeps,
  runId: string,
): Promise<Record<string, number> | null> {
  const run = await getSmartImport(tx, runId);
  if (!run || run.status !== 'running') return null;
  const contacts: GhlContact[] = [];
  for await (const c of allContacts(deps.crm, {
    organizationId: ctx.orgId,
    idempotencyKey: 'read',
  }))
    contacts.push(c);
  const opps = await deps.bridge.opportunities();
  const conversations = await deps.bridge.whatsappConversations(SMART_MAX_CONVERSATIONS);
  const messages = new Map<string, { from: 'them' | 'us'; text: string }[]>();
  for (const conv of conversations) {
    if (messages.has(conv.contactId)) continue;
    const list = await deps.bridge.conversationMessages(conv.id, SMART_MESSAGES_PER_CONVERSATION);
    messages.set(
      conv.contactId,
      list
        .filter((m) => m.whatsapp && m.body.trim())
        .reverse()
        .map((m) => ({ from: m.direction === 'inbound' ? 'them' : 'us', text: m.body })),
    );
  }
  const kind = await vertical(tx);
  const { items, duplicates } = planSmartImport(
    contacts,
    opps,
    await people(tx, kind),
    new Map([...messages].map(([k, v]) => [k, v.length])),
  );

  let read = 0;
  const useAi = run.useAi && deps.classify !== null;
  if (useAi && deps.classify) {
    const toRead = items.map((item, ref) => ({ item, ref })).filter((x) => needsReading(x.item));
    for (let i = 0; i < toRead.length; i += AI_BATCH) {
      const batch = toRead.slice(i, i + AI_BATCH);
      const verdicts = await deps.classify({
        business: kind,
        contacts: batch.map(({ item, ref }) => ({
          ref,
          name: `${item.firstName} ${item.lastName}`.trim(),
          tags: item.tags,
          stage: item.stage,
          messages: messages.get(item.ghlId) ?? [],
        })),
      });
      for (const v of verdicts) {
        const item = items[v.ref];
        if (item) items[v.ref] = withVerdict(item, v);
      }
      read += batch.length;
    }
  }
  const stats = { ...smartStats(items), contacts: contacts.length, duplicates, read };
  await tx.execute(
    sql`update import_runs set status = 'draft', finished_at = now(),
               source = source || ${JSON.stringify({ reader: useAi ? deps.reader : null })}::jsonb,
               report = ${JSON.stringify(items)}::jsonb, stats = ${JSON.stringify(stats)}::jsonb
        where id = ${runId}`,
  );
  return stats;
}

/** Records why reading failed, where the owner sees it. */
export async function failSmartImport(tx: Tx, runId: string, error: string) {
  await tx.execute(
    sql`update import_runs set status = 'failed', error = ${error.slice(0, 500)}, finished_at = now()
        where id = ${runId} and status = 'running'`,
  );
}

// ─── The owner's corrections ────────────────────────────────────────────────

/** The owner's classes: `c_<ghlId>` fields, one per contact shown. */
export const SmartClassesInput = z
  .object({ importId: z.uuid() })
  .catchall(z.string())
  .transform(({ importId, ...rest }) => ({
    importId,
    classes: Object.fromEntries(
      Object.entries(rest)
        .filter(([k]) => k.startsWith('c_'))
        .map(([k, v]) => [k.slice(2), SmartClass.parse(v)]),
    ),
  }));

async function draftOf(tx: Tx, id: string): Promise<SmartRun> {
  const run = await getSmartImport(tx, id);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  return run;
}

/** Saves the owner's classes; a contact she moved keeps her choice from then on. */
export async function saveSmartClasses(tx: Tx, raw: z.input<typeof SmartClassesInput>) {
  const { importId, classes } = SmartClassesInput.parse(raw);
  const run = await draftOf(tx, importId);
  let changed = 0;
  const items = run.items.map((item) => {
    const next = classes[item.ghlId];
    if (!next || next === item.class) return item;
    changed++;
    return {
      ...item,
      class: next,
      reason: 'owner' as const,
      leadStage:
        next === 'past'
          ? ('lost' as const)
          : item.class === 'past'
            ? ('new' as const)
            : item.leadStage,
    };
  });
  const stats = { ...run.stats, ...smartStats(items) };
  await tx.execute(
    sql`update import_runs set report = ${JSON.stringify(items)}::jsonb, stats = ${JSON.stringify(stats)}::jsonb
        where id = ${importId}`,
  );
  return { changed };
}

/** Drops a draft nobody wants to bring in. */
export async function discardSmartImport(tx: Tx, id: string) {
  await draftOf(tx, id);
  await tx.execute(
    sql`update import_runs set status = 'failed', error = 'discarded', report = '[]'::jsonb where id = ${id}`,
  );
}

// ─── Bringing it in ─────────────────────────────────────────────────────────

const fullName = (i: SmartItem) => `${i.firstName} ${i.lastName}`.trim();

async function createFamily(tx: Tx, ctx: ServiceContext, item: SmartItem, from: string) {
  const [h] = await rows<{ id: string }>(
    tx,
    sql`insert into households (organization_id, display_name, notes)
        values (${ctx.orgId}, ${`משפחת ${item.lastName || item.firstName}`}, ${familyNotes(item, from)})
        returning id`,
  );
  const householdId = (h as { id: string }).id;
  const fields = {
    firstName: item.firstName || item.lastName,
    lastName: item.lastName || '-',
    phoneE164: item.phone,
    email: item.email,
  };
  await tx.execute(
    sql`insert into guardians (organization_id, household_id, first_name, last_name, phone_e164, email,
                               is_billing_contact, ghl_contact_id, ghl_synced_hash, ghl_synced_at)
        values (${ctx.orgId}, ${householdId}, ${fields.firstName}, ${fields.lastName}, ${fields.phoneE164},
                ${fields.email}, true, ${item.ghlId}, ${syncHash(fields)}, now())`,
  );
  for (const child of item.children)
    await tx.execute(
      sql`insert into students (organization_id, household_id, first_name, last_name)
          values (${ctx.orgId}, ${householdId}, ${child.name}, ${fields.lastName})`,
    );
  return householdId;
}

async function createDiver(tx: Tx, ctx: ServiceContext, item: SmartItem, from: string) {
  const [d] = await rows<{ id: string }>(
    tx,
    sql`insert into dive_divers (organization_id, first_name, last_name, phone_e164, email, cert_level, notes, source)
        values (${ctx.orgId}, ${item.firstName || item.lastName}, ${item.lastName || '-'}, ${item.phone},
                ${item.email}, 0, ${familyNotes({ children: [], interest: item.interest }, from)}, 'import')
        returning id`,
  );
  return (d as { id: string }).id;
}

/** A lead on the board, unless one with this phone is there already. Returns it, or null. */
async function createLead(tx: Tx, ctx: ServiceContext, item: SmartItem, pastNote: string) {
  const note = [item.class === 'past' ? pastNote : null, item.question, item.email]
    .filter(Boolean)
    .join('\n');
  const [l] = await rows<{ id: string }>(
    tx,
    sql`insert into leads (organization_id, name, phone_e164, source, stage, interest, note, details, ghl_contact_id)
        values (${ctx.orgId}, ${fullName(item) || item.email}, ${item.phone}, 'ghl', ${item.leadStage},
                ${item.interest}, ${note || null},
                ${JSON.stringify({
                  ghlContactId: item.ghlId,
                  children: item.children,
                  pipeline: item.pipeline,
                  stage: item.stage,
                })}::jsonb,
                -- The GHL contact, for the ongoing sync (feature A4), unless another lead carries it already.
                case when exists (select 1 from leads where ghl_contact_id = ${item.ghlId}) then null
                     else ${item.ghlId} end)
        on conflict (organization_id, phone_e164) where phone_e164 is not null do nothing
        returning id`,
  );
  return l?.id ?? null;
}

/**
 * Brings the reviewed draft in, all in the caller's transaction: customers on file are linked to their GHL contact (no
 * change is sent to GHL), new customers become families with the children the conversation named (a club's become
 * divers), leads and past customers go to the leads board with their stage, and "not relevant" stays out.
 */
export async function applySmartImport(
  tx: Tx,
  ctx: ServiceContext,
  importId: string,
  texts: { from: string; past: string },
) {
  const run = await draftOf(tx, importId);
  const kind = await vertical(tx);
  const created: Required<SmartCreated> = { households: [], divers: [], leads: [], linked: [] };
  let existingLeads = 0;
  await guarded(async () => {
    for (const item of run.items) {
      if (item.class === 'skip') continue;
      if (item.class === 'customer') {
        if (item.existingId) {
          if (kind !== 'swim') continue;
          const [g] = await rows<{
            id: string;
            firstName: string;
            lastName: string;
            phoneE164: string | null;
            email: string | null;
          }>(
            tx,
            sql`select id, first_name "firstName", last_name "lastName", phone_e164 "phoneE164", email
                from guardians where id = ${item.existingId} and ghl_contact_id is null`,
          );
          if (!g) continue;
          // The family's own details stay as they are here, and the hash says GHL already has them: nothing is sent.
          await tx.execute(
            sql`update guardians set ghl_contact_id = ${item.ghlId}, ghl_synced_at = now(),
                       ghl_synced_hash = ${syncHash(g)}
                where id = ${g.id}`,
          );
          created.linked.push({ guardianId: g.id, ghlId: item.ghlId });
        } else if (kind === 'swim')
          created.households.push(await createFamily(tx, ctx, item, texts.from));
        else created.divers.push(await createDiver(tx, ctx, item, texts.from));
        continue;
      }
      const lead = await createLead(tx, ctx, item, texts.past);
      if (lead) created.leads.push(lead);
      else existingLeads++;
    }
  });
  // The contacts sorted "not relevant" (a friend, a wrong number): no bot answers them when they write on WhatsApp.
  const personalAdded = await addImportedPersonalContacts(tx, ctx, importId, personalOf(run.items));
  const applied = {
    households: created.households.length,
    divers: created.divers.length,
    leads: created.leads.length,
    linked: created.linked.length,
    existingLeads,
    personal: personalAdded,
  };
  await tx.execute(
    sql`update import_runs set status = 'succeeded', committed_at = now(),
               stats = stats || ${JSON.stringify(applied)}::jsonb, created = ${JSON.stringify(created)}::jsonb
        where id = ${importId}`,
  );
  return applied;
}

/** The "not relevant" contacts of a smart import, as personal contacts (skipped ones with a phone, not on file). */
function personalOf(items: readonly SmartItem[]) {
  return items
    .filter((i) => i.class === 'skip' && i.phone && !i.existingId)
    .map((i) => ({
      phone: i.phone as string,
      name: `${i.firstName} ${i.lastName}`.trim() || null,
    }));
}

/**
 * For an import brought in before the personal list existed: its "not relevant" contacts join the list now. Adding
 * them twice changes nothing. Returns how many were added.
 */
export async function addSmartImportPersonal(tx: Tx, ctx: ServiceContext, importId: string) {
  const run = await getSmartImport(tx, importId);
  if (!run || run.status !== 'succeeded') throw new DomainError('common.errors.notFound');
  const added = await addImportedPersonalContacts(tx, ctx, importId, personalOf(run.items));
  await tx.execute(
    sql`update import_runs set stats = stats || jsonb_build_object('personal',
               coalesce((stats->>'personal')::int, 0) + ${added}::int)
        where id = ${importId}`,
  );
  return { added };
}

// ─── Taking it back ─────────────────────────────────────────────────────────

/**
 * Takes a brought-in import back within a day: families, divers and leads it made go (except what was used since: a
 * lesson, a payment, a booking, a lead that moved on), the guardians it linked are unlinked from GHL again, and the
 * personal contacts it added leave that list.
 */
export async function undoSmartImport(tx: Tx, importId: string) {
  const run = await getSmartImport(tx, importId);
  if (!run) throw new DomainError('common.errors.notFound');
  if (!run.canUndo) throw new DomainError('imports.errors.undoClosed');
  let removed = 0;
  let kept = 0;
  const tryDelete = async (q: ReturnType<typeof sql>) => {
    try {
      const done = await tx.transaction(async (sp) => (await sp.execute(q)).rowCount ?? 0);
      if (done > 0) removed++;
      else kept++;
    } catch (e) {
      if (!toDomainError(e)) throw e;
      kept++;
    }
  };
  for (const id of run.created.households ?? [])
    await tryDelete(
      sql`delete from households h where h.id = ${id}
            and not app.referenced_elsewhere('households'::regclass, h.id, '{guardians,students,messages}'::text[])
            and not exists (select 1 from students s where s.household_id = h.id
                  and app.referenced_elsewhere('students'::regclass, s.id, '{student_relations}'::text[]))
            and not exists (select 1 from guardians g where g.household_id = h.id
                  and app.referenced_elsewhere('guardians'::regclass, g.id, '{messages}'::text[]))`,
    );
  for (const id of run.created.divers ?? [])
    await tryDelete(
      sql`delete from dive_divers d where d.id = ${id}
            and not app.referenced_elsewhere('dive_divers'::regclass, d.id, '{}'::text[])`,
    );
  for (const id of run.created.leads ?? [])
    await tryDelete(
      sql`delete from leads where id = ${id} and household_id is null and diver_id is null
            and join_request_id is null`,
    );
  for (const l of run.created.linked ?? [])
    await tx.execute(
      sql`update guardians set ghl_contact_id = null, ghl_synced_hash = null
          where id = ${l.guardianId} and ghl_contact_id = ${l.ghlId}`,
    );
  await removeImportedPersonalContacts(tx, importId);
  await tx.execute(
    sql`update import_runs set status = 'undone', undone_at = now(),
               stats = stats || ${JSON.stringify({ removed, kept })}::jsonb
        where id = ${importId}`,
  );
  return { removed, kept };
}
