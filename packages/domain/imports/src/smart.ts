/**
 * The smart import (the brain reads the old system): the owner uploads everything the previous system gave her, the
 * system tells what each sheet holds and which column is which (rules, then Claude for what they cannot tell, called
 * by the web app before this draft is made), she corrects what is wrong, and every sheet comes in together in one
 * transaction, undoable within a day like any import.
 *
 * A smart import lives in `import_runs` with provider 'files' and kind 'smart': `source.sheets` holds the sheets while
 * it is a draft (their rows are dropped once it is saved or abandoned), `created` what saving it made.
 */
import { z } from 'zod';
import {
  IMPORT_UNDO_HOURS,
  SMART_MAX_ROWS,
  SMART_MAX_SHEETS,
  SmartSheetKind,
  type ImportKind,
} from '@rswim/contracts';
import { sql, type Tx } from '@rswim/db';
import { DomainError, toDomainError, type ServiceContext } from '@rswim/domain-core';
import { canUndo } from './policies';
import {
  commitPlan,
  existingFamilies,
  importContext,
  removeCreated,
  type ImportCreated,
} from './services';
import {
  correctSheet,
  planSmart,
  refOf,
  type SmartIssue,
  type SmartPlan,
  type SmartSheet,
} from './smart-policies';
import { openSetup, removeSetup, setupIssues, setupKnown } from './setup';
import { planSetup, type SetupPlan } from './setup-policies';
import { syncChanges, type SyncChanges } from './sync-policies';
import {
  learnFrom,
  lessonsFrom,
  type HeaderLesson,
  type Learned,
  type TaughtSheet,
} from './learn-policies';

const PROVIDER = 'files';

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

export interface SmartRun {
  id: string;
  status: string;
  fileName: string | null;
  sheets: SmartSheet[];
  /** The shared Google sheet it read, kept so the owner can read the same sheet again (stage ב׳ 4). */
  link: string | null;
  /** A read again of the same sheet: the import whose read it repeats. */
  syncOf: string | null;
  /** Families already in that a saved import's rows joined (with `created.households`: what it read). */
  seen: string[];
  /** Joinings the owner undid (`Merge.key`). */
  keepApart: string[];
  /** Groups the owner said not to open (`PlannedGroup.key`). */
  setupOff: string[];
  /** Groups whose instructor, read from a first name, the owner said is someone else (`PlannedGroup.key`). */
  noStaff: string[];
  stats: Record<string, number>;
  report: SmartIssue[];
  created: ImportCreated;
  startedAt: Date;
  committedAt: Date | null;
  undoneAt: Date | null;
  canUndo: boolean;
}

interface SmartRow {
  id: string;
  status: string;
  fileName: string | null;
  source: {
    sheets?: SmartSheet[];
    link?: string;
    syncOf?: string;
    seen?: string[];
    keepApart?: string[];
    setupOff?: string[];
    noStaff?: string[];
  } | null;
  stats: Record<string, number>;
  report: SmartIssue[];
  created: ImportCreated;
  startedAt: string | Date;
  committedAt: string | Date | null;
  undoneAt: string | Date | null;
  now: string | Date;
}

const date = (v: string | Date | null) => (v === null ? null : new Date(v));

function toSmart(r: SmartRow): SmartRun {
  const committedAt = date(r.committedAt);
  return {
    id: r.id,
    status: r.status,
    fileName: r.fileName,
    sheets: r.source?.sheets ?? [],
    link: r.source?.link ?? null,
    syncOf: r.source?.syncOf ?? null,
    seen: r.source?.seen ?? [],
    keepApart: r.source?.keepApart ?? [],
    setupOff: r.source?.setupOff ?? [],
    noStaff: r.source?.noStaff ?? [],
    stats: r.stats ?? {},
    report: Array.isArray(r.report) ? r.report : [],
    created: r.created ?? {},
    startedAt: new Date(r.startedAt),
    committedAt,
    undoneAt: date(r.undoneAt),
    canUndo: r.status === 'succeeded' && canUndo(committedAt, new Date(r.now), IMPORT_UNDO_HOURS),
  };
}

const COLUMNS = sql`id, status, file_name "fileName", source, stats, report, created,
  created_at "startedAt", committed_at "committedAt", undone_at "undoneAt", now() as now`;

export async function getSmartImport(tx: Tx, id: string): Promise<SmartRun | null> {
  const [r] = await rows<SmartRow>(
    tx,
    sql`select ${COLUMNS} from import_runs where id = ${id} and provider = ${PROVIDER}`,
  );
  return r ? toSmart(r) : null;
}

/** The business's smart imports that were saved or taken back, newest first. */
export async function listSmartImports(tx: Tx, limit = 20): Promise<SmartRun[]> {
  const r = await rows<SmartRow>(
    tx,
    sql`select ${COLUMNS} from import_runs where provider = ${PROVIDER} and status <> 'draft'
        and status <> 'failed' order by created_at desc limit ${limit}`,
  );
  return r.map(toSmart);
}

/**
 * What the owner's corrections of earlier smart imports teach (stage ב׳ 5): the sheets she corrected and saved, or
 * saved and took back (her correction still stands), newest first.
 */
export async function learnedFromImports(tx: Tx): Promise<Learned> {
  const r = await rows<{ sheets: TaughtSheet[] | null }>(
    tx,
    sql`select source->'sheets' as sheets from import_runs
        where provider = ${PROVIDER} and kind = 'smart' and status in ('succeeded', 'undone')
        order by coalesce(committed_at, created_at) desc limit 30`,
  );
  return learnFrom(r.flatMap((x) => x.sheets ?? []));
}

/**
 * Shares what the owner's corrections of a saved smart import teach with other schools (stage ב׳ 5b): only the
 * headers she gave a field, through `app.teach_import_headers` in the platform's database (`tx` runs there as her).
 * Returns how many headers were taught.
 */
export async function teachSharedHeaders(tx: Tx, sheets: readonly TaughtSheet[]): Promise<number> {
  const lessons = lessonsFrom(sheets);
  if (lessons.length === 0) return 0;
  const [r] = await rows<{ n: number }>(
    tx,
    sql`select app.teach_import_headers(${JSON.stringify(lessons)}::jsonb) as n`,
  );
  return r?.n ?? 0;
}

/** What at least three schools taught alike (`tx` runs in the platform's database as a school's owner or admin). */
export async function sharedHeaders(tx: Tx): Promise<HeaderLesson[]> {
  return rows<HeaderLesson>(tx, sql`select kind, header, field from app.shared_import_headers()`);
}

/** The newest saved smart import that read a shared Google sheet: the sheet the owner can read again. */
export async function lastSheetImport(tx: Tx): Promise<SmartRun | null> {
  const [r] = await rows<SmartRow>(
    tx,
    sql`select ${COLUMNS} from import_runs where provider = ${PROVIDER} and status = 'succeeded'
        and source->>'link' like 'http%' order by committed_at desc limit 1`,
  );
  return r ? toSmart(r) : null;
}

/**
 * The newest saved smart import of one source (a sheet's link, or `ARBOX_LINK` for a read of Arbox): the one a new
 * read of the same source carries the owner's corrections from and is compared with.
 */
export async function lastLinkImport(tx: Tx, link: string): Promise<SmartRun | null> {
  const [r] = await rows<SmartRow>(
    tx,
    sql`select ${COLUMNS} from import_runs where provider = ${PROVIDER} and status = 'succeeded'
        and source->>'link' = ${link} order by committed_at desc limit 1`,
  );
  return r ? toSmart(r) : null;
}

/**
 * The families earlier saved reads of the same sheet brought in or joined, that are still in the system, by name.
 * A read that was taken back counts for nothing.
 */
export async function familiesFromLink(
  tx: Tx,
  link: string,
): Promise<{ id: string; name: string }[]> {
  return rows<{ id: string; name: string }>(
    tx,
    sql`select h.id, h.display_name as name from households h
        where h.id::text in (
          select jsonb_array_elements_text(coalesce(created->'households', '[]'::jsonb) || coalesce(source->'seen', '[]'::jsonb))
          from import_runs where provider = ${PROVIDER} and status = 'succeeded' and source->>'link' = ${link})
        order by h.display_name`,
  );
}

export interface SmartSync extends Omit<SyncChanges, 'gone'> {
  /** The earlier read it repeats, and when it was saved. */
  since: Date | null;
  /** Families the earlier reads had that the sheet no longer has (nothing is removed). */
  gone: { id: string; name: string }[];
}

/** What changed since the sheet was last read, for a draft that reads it again. */
async function syncOf(tx: Tx, run: SmartRun, plan: SmartPlan): Promise<SmartSync | null> {
  if (!run.syncOf || !run.link) return null;
  const earlier = await familiesFromLink(tx, run.link);
  const changes = syncChanges(
    plan.plans.families?.families ?? [],
    earlier.map((f) => f.id),
  );
  const names = new Map(earlier.map((f) => [f.id, f.name]));
  const [prev] = await rows<{ at: string | Date | null }>(
    tx,
    sql`select committed_at as at from import_runs where id = ${run.syncOf}`,
  );
  return {
    ...changes,
    since: date(prev?.at ?? null),
    gone: changes.gone.map((id) => ({ id, name: names.get(id) as string })),
  };
}

/**
 * The kinds a draft's sheets hold, and what each kind's rows are checked against. Families also get the families
 * already in the system, so a known phone joins its family (one brought in from GHL, say) instead of being refused.
 */
async function contextsFor(tx: Tx, run: SmartRun) {
  const kinds = [...new Set(run.sheets.map((s) => s.kind))].filter(
    (k): k is ImportKind => k !== 'skip',
  );
  const entries = await Promise.all(
    kinds.map(async (k) => {
      const ctx = await importContext(tx, k);
      if (k === 'mandates') return [k, { ...ctx, families: await existingFamilies(tx) }];
      if (k !== 'families') return [k, ctx];
      return [
        k,
        {
          ...ctx,
          // Each child's groups today: a sheet read again moves them, a first file seats those in none (`joins`).
          families: await existingFamilies(tx, true),
          keepApart: new Set(run.keepApart),
          moves: Boolean(run.syncOf),
        },
      ];
    }),
  );
  return Object.fromEntries(entries) as Parameters<typeof planSmart>[1];
}

/**
 * Plans the draft. Group names the school does not have are read into groups to open (stage 3): one the school has at
 * the same day and hour places its children; one to open places them as `new:<key>` until it is opened on saving.
 */
async function planDraft(tx: Tx, run: SmartRun) {
  const contexts = await contextsFor(tx, run);
  let plan = planSmart(run.sheets, contexts);
  const counts = new Map<string, number>();
  for (const i of plan.issues) {
    if (i.code === 'unknownGroup' && i.value) counts.set(i.value, (counts.get(i.value) ?? 0) + 1);
  }
  const families = contexts.families;
  if (!families || counts.size === 0) return { plan, setup: null, today: families?.today ?? '' };
  const texts = [...counts].map(([text, children]) => ({ text, children }));
  const setup = planSetup(texts, await setupKnown(tx), new Set(run.setupOff), new Set(run.noStaff));
  if (setup.placement.size) {
    contexts.families = { ...families, groups: new Map([...families.groups, ...setup.placement]) };
    plan = planSmart(run.sheets, contexts);
  }
  return { plan, setup, today: families.today };
}

/** The draft and its plan, as the review screen shows them (nothing is saved). */
export async function previewSmartImport(
  tx: Tx,
  id: string,
): Promise<{ run: SmartRun; plan: SmartPlan; setup: SetupPlan | null; sync: SmartSync | null }> {
  const run = await getSmartImport(tx, id);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  const { plan, setup } = await planDraft(tx, run);
  return { run, plan, setup, sync: await syncOf(tx, run, plan) };
}

export const SetupChoiceInput = z.object({
  importId: z.uuid(),
  key: z.string().regex(/^g:.+$/),
  /** 'off' leaves the group closed (its children come in without a group); 'on' opens it again. */
  choice: z.enum(['off', 'on']),
});
export type SetupChoiceInput = z.infer<typeof SetupChoiceInput>;

/** The owner turns one group the import would open off, or on again. */
export async function setupChoice(tx: Tx, input: SetupChoiceInput): Promise<void> {
  const run = await getSmartImport(tx, input.importId);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  const set = new Set(run.setupOff);
  if (input.choice === 'off') set.add(input.key);
  else set.delete(input.key);
  await tx.execute(
    sql`update import_runs set source = source || ${JSON.stringify({ setupOff: [...set] })}::jsonb
        where id = ${run.id}`,
  );
}

// ─── Draft ──────────────────────────────────────────────────────────────────

/**
 * Keeps the read sheets as a draft. Too many sheets or rows for one import is refused; drafts nobody finished within a
 * week are dropped with their rows.
 */
export async function createSmartDraft(
  tx: Tx,
  ctx: ServiceContext,
  input: {
    fileNames: string[];
    sheets: SmartSheet[];
    link?: string | null;
    syncOf?: string | null;
  },
): Promise<string> {
  if (input.sheets.length === 0) throw new DomainError('imports.errors.empty');
  if (input.sheets.length > SMART_MAX_SHEETS) {
    throw new DomainError('imports.errors.tooManySheets', { max: SMART_MAX_SHEETS });
  }
  const total = input.sheets.reduce((a, s) => a + s.rows.length, 0);
  if (total > SMART_MAX_ROWS) {
    throw new DomainError('imports.errors.tooManyRows', { max: SMART_MAX_ROWS });
  }
  await tx.execute(
    sql`update import_runs set status = 'failed', error = 'abandoned', source = null, finished_at = now()
        where provider = ${PROVIDER} and status = 'draft' and created_at < now() - interval '7 days'`,
  );
  const [r] = await rows<{ id: string }>(
    tx,
    sql`insert into import_runs (organization_id, provider, kind, status, file_name, source, created_by)
        values (${ctx.orgId}, ${PROVIDER}, 'smart', 'draft', ${input.fileNames.join(', ').slice(0, 200)},
                ${JSON.stringify(draftSource(input))}::jsonb, ${ctx.userId})
        returning id`,
  );
  return (r as { id: string }).id;
}

const draftSource = (input: {
  sheets: SmartSheet[];
  link?: string | null;
  syncOf?: string | null;
}) => ({
  sheets: input.sheets,
  ...(input.link ? { link: input.link } : {}),
  ...(input.link && input.syncOf ? { syncOf: input.syncOf } : {}),
});

export const SmartSheetInput = z
  .object({
    importId: z.uuid(),
    sheet: z.string().regex(/^s\d+$/),
    kind: SmartSheetKind,
    /** 'kind' when only the kind was changed (its columns are guessed afresh), 'columns' when the owner set them. */
    edit: z.enum(['kind', 'columns']).default('kind'),
  })
  .catchall(z.string())
  .transform(({ importId, sheet, kind, edit, ...rest }) => ({
    importId,
    sheet,
    kind,
    columns:
      edit === 'columns'
        ? Object.fromEntries(
            Object.entries(rest)
              .filter(([k]) => /^col_\d+$/.test(k))
              .map(([k, v]) => [k.slice(4), v]),
          )
        : null,
  }));
export type SmartSheetInput = z.output<typeof SmartSheetInput>;

/** The owner's correction of one sheet: what it holds, or which column is which. */
export async function saveSmartSheet(tx: Tx, input: SmartSheetInput): Promise<void> {
  const run = await getSmartImport(tx, input.importId);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  const sheets = run.sheets.map((s) =>
    s.key === input.sheet ? correctSheet(s, input.kind, input.columns) : s,
  );
  // The rows the owner's earlier "keep apart" choices named may now be other rows: they start over.
  await tx.execute(
    sql`update import_runs set source = source || ${JSON.stringify({ sheets, keepApart: [] })}::jsonb
        where id = ${run.id}`,
  );
}

export const KeepApartInput = z.object({
  importId: z.uuid(),
  key: z.string().regex(/^(name|p2|child|move):\d+$/),
  /** 'apart' undoes the joining; 'join' lets it stand again. */
  choice: z.enum(['apart', 'join']),
});
export type KeepApartInput = z.infer<typeof KeepApartInput>;

/** The owner undoes one of the plan's joinings (or lets it stand again). */
export async function keepApart(tx: Tx, input: KeepApartInput): Promise<void> {
  const run = await getSmartImport(tx, input.importId);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  const set = new Set(run.keepApart);
  if (input.choice === 'apart') set.add(input.key);
  else set.delete(input.key);
  await tx.execute(
    sql`update import_runs set source = source || ${JSON.stringify({ keepApart: [...set] })}::jsonb
        where id = ${run.id}`,
  );
}

/** Drops a draft and the rows it held. */
export async function discardSmartImport(tx: Tx, id: string): Promise<void> {
  await tx.execute(
    sql`update import_runs set status = 'failed', error = 'discarded', source = null, finished_at = now()
        where id = ${id} and provider = ${PROVIDER} and status = 'draft'`,
  );
}

// ─── Saving ─────────────────────────────────────────────────────────────────

export const SmartCommitInput = z.object({
  importId: z.uuid(),
  whatsappOptIn: z.preprocess((v) => v === 'on' || v === 'true' || v === true, z.boolean()),
});
export type SmartCommitInput = z.infer<typeof SmartCommitInput>;

/**
 * The order kinds are saved in: the team first, so the people who come after can point at it; standing orders last,
 * once their families are in.
 */
const SAVE_ORDER: readonly ImportKind[] = ['staff', 'families', 'divers', 'mandates'];

/**
 * Saves every sheet in one transaction (a plan limit or any failure saves nothing). The sheets' rows are then dropped;
 * what each sheet was, the counts and the problems found stay with the import.
 */
export async function commitSmartImport(
  tx: Tx,
  ctx: ServiceContext,
  input: SmartCommitInput,
  texts: { balanceDescription: string },
) {
  const run = await getSmartImport(tx, input.importId);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  const { plan, setup, today } = await planDraft(tx, run);
  const started = Date.now();
  const total =
    plan.totals.families + plan.totals.divers + plan.totals.staff + plan.totals.mandates;
  if (total === 0) throw new DomainError('imports.errors.nothing');
  const created: ImportCreated = {};
  const report: SmartIssue[] = [...plan.issues];
  const stats: Record<string, number> = { ...plan.totals };
  for (const kind of SAVE_ORDER) {
    const p = plan.plans[kind];
    if (kind === 'families' && setup && p && p.records > 0) {
      // The team is in: read the group names again (an instructor from the same upload is known now) and open them.
      const known = await setupKnown(tx);
      const fresh = planSetup(
        setup.groups.map((g) => ({ text: g.text, children: g.children })),
        known,
        new Set(run.setupOff),
        new Set(run.noStaff),
      );
      const opened = await openSetup(tx, ctx, fresh.groups, known, today);
      for (const fam of p.families) {
        for (const move of fam.moves ?? []) {
          if (!move.to.groupId.startsWith('new:')) continue;
          const id = opened.ids.get(move.to.groupId);
          if (id) move.to.groupId = id;
          else move.off = true;
        }
        fam.joins = fam.joins?.flatMap((j) => {
          if (!j.groupId.startsWith('new:')) return [j];
          const id = opened.ids.get(j.groupId);
          return id ? [{ ...j, groupId: id }] : [];
        });
        for (const child of fam.children) {
          child.alsoGroups = child.alsoGroups?.flatMap((g) => {
            if (!g.groupId.startsWith('new:')) return [g];
            const id = opened.ids.get(g.groupId);
            return id ? [{ ...g, groupId: id }] : [];
          });
          if (!child.groupId?.startsWith('new:')) continue;
          child.groupId = opened.ids.get(child.groupId) ?? null;
          if (!child.groupId) child.groupName = null;
        }
      }
      created.setupGroups = opened.groups;
      created.setupVenues = opened.venues;
      stats.groupsOpened = opened.groups.length;
      stats.venuesOpened = opened.venues.length;
      for (const i of setupIssues(opened.failed)) report.push({ ...i, sheet: '' });
    }
    if (!p || p.records === 0) continue;
    let r: Awaited<ReturnType<typeof commitPlan>>;
    try {
      r = await commitPlan(tx, ctx, p, {
        optIn: input.whatsappOptIn,
        runId: run.id,
        balanceDescription: texts.balanceDescription,
      });
    } catch (e) {
      throw toDomainError(e) ?? e;
    }
    Object.assign(created, r.created);
    const refs = plan.refs[kind] ?? [];
    for (const i of r.extra) {
      const at = refOf(refs, i.row);
      report.push({ ...i, sheet: at.sheet, row: at.row });
    }
    for (const [k, v] of Object.entries(r.stats)) stats[k] = (stats[k] ?? 0) + v;
  }
  stats.ms = Date.now() - started;
  // The families already in that the rows joined: with what it brought in, what this read of the sheet had.
  const seen = (plan.plans.families?.families ?? []).flatMap((f) =>
    f.householdId ? [f.householdId] : [],
  );
  // What each sheet was stays (the review screen of a saved import names them); the rows and what they told go.
  const kept = run.sheets.map(({ rows: _rows, rowFacts: _facts, ...s }) => ({
    ...s,
    rows: [],
    rowCount: _rows.length,
  }));
  await tx.execute(
    sql`update import_runs set status = 'succeeded', committed_at = now(), finished_at = now(),
               source = ${JSON.stringify({ ...draftSource({ sheets: kept, link: run.link, syncOf: run.syncOf }), seen })}::jsonb,
               stats = ${JSON.stringify(stats)}::jsonb, report = ${JSON.stringify(report)}::jsonb,
               created = ${JSON.stringify(created)}::jsonb
        where id = ${run.id}`,
  );
  return { importId: run.id, ...plan.totals };
}

/** Takes a saved smart import back within a day, keeping what was used since. */
export async function undoSmartImport(tx: Tx, ctx: ServiceContext, importId: string) {
  const run = await getSmartImport(tx, importId);
  if (!run) throw new DomainError('common.errors.notFound');
  if (!run.canUndo) throw new DomainError('imports.errors.undoClosed');
  const people = await removeCreated(tx, run.created);
  const opened = await removeSetup(tx, ctx, {
    groups: run.created.setupGroups,
    venues: run.created.setupVenues,
  });
  const removed = people.removed + opened.removed;
  const kept = people.kept + opened.kept;
  await tx.execute(
    sql`update import_runs set status = 'undone', undone_at = now(),
               stats = stats || ${JSON.stringify({ removed, kept })}::jsonb
        where id = ${run.id}`,
  );
  return { removed, kept };
}
