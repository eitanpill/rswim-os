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
<<<<<<< HEAD
import { openSetup, removeSetup, setupIssues, setupKnown } from './setup';
import { planSetup, type SetupPlan } from './setup-policies';
=======
>>>>>>> origin/main

const PROVIDER = 'files';

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

export interface SmartRun {
  id: string;
  status: string;
  fileName: string | null;
  sheets: SmartSheet[];
  /** Joinings the owner undid (`Merge.key`). */
  keepApart: string[];
<<<<<<< HEAD
  /** Groups the owner said not to open (`PlannedGroup.key`). */
  setupOff: string[];
=======
>>>>>>> origin/main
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
<<<<<<< HEAD
  source: { sheets?: SmartSheet[]; keepApart?: string[]; setupOff?: string[] } | null;
=======
  source: { sheets?: SmartSheet[]; keepApart?: string[] } | null;
>>>>>>> origin/main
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
    keepApart: r.source?.keepApart ?? [],
<<<<<<< HEAD
    setupOff: r.source?.setupOff ?? [],
=======
>>>>>>> origin/main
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
      if (k !== 'families') return [k, ctx];
      return [
        k,
        { ...ctx, families: await existingFamilies(tx), keepApart: new Set(run.keepApart) },
      ];
    }),
  );
  return Object.fromEntries(entries) as Parameters<typeof planSmart>[1];
}

<<<<<<< HEAD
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
  const setup = planSetup(texts, await setupKnown(tx), new Set(run.setupOff));
  if (setup.placement.size) {
    contexts.families = { ...families, groups: new Map([...families.groups, ...setup.placement]) };
    plan = planSmart(run.sheets, contexts);
  }
  return { plan, setup, today: families.today };
}

=======
>>>>>>> origin/main
/** The draft and its plan, as the review screen shows them (nothing is saved). */
export async function previewSmartImport(
  tx: Tx,
  id: string,
<<<<<<< HEAD
): Promise<{ run: SmartRun; plan: SmartPlan; setup: SetupPlan | null }> {
  const run = await getSmartImport(tx, id);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  const { plan, setup } = await planDraft(tx, run);
  return { run, plan, setup };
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
=======
): Promise<{ run: SmartRun; plan: SmartPlan }> {
  const run = await getSmartImport(tx, id);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  return { run, plan: planSmart(run.sheets, await contextsFor(tx, run)) };
>>>>>>> origin/main
}

// ─── Draft ──────────────────────────────────────────────────────────────────

/**
 * Keeps the read sheets as a draft. Too many sheets or rows for one import is refused; drafts nobody finished within a
 * week are dropped with their rows.
 */
export async function createSmartDraft(
  tx: Tx,
  ctx: ServiceContext,
  input: { fileNames: string[]; sheets: SmartSheet[] },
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
                ${JSON.stringify({ sheets: input.sheets })}::jsonb, ${ctx.userId})
        returning id`,
  );
  return (r as { id: string }).id;
}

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
    sql`update import_runs set source = ${JSON.stringify({ sheets, keepApart: [] })}::jsonb where id = ${run.id}`,
  );
}

export const KeepApartInput = z.object({
  importId: z.uuid(),
  key: z.string().regex(/^(name|p2):\d+$/),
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

/** The order kinds are saved in: the team first, so the people who come after can point at it. */
const SAVE_ORDER: readonly ImportKind[] = ['staff', 'families', 'divers'];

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
<<<<<<< HEAD
  const run = await getSmartImport(tx, input.importId);
  if (!run || run.status !== 'draft') throw new DomainError('common.errors.notFound');
  const { plan, setup, today } = await planDraft(tx, run);
=======
  const { run, plan } = await previewSmartImport(tx, input.importId);
>>>>>>> origin/main
  const started = Date.now();
  const total = plan.totals.families + plan.totals.divers + plan.totals.staff;
  if (total === 0) throw new DomainError('imports.errors.nothing');
  const created: ImportCreated = {};
  const report: SmartIssue[] = [...plan.issues];
  const stats: Record<string, number> = { ...plan.totals };
  for (const kind of SAVE_ORDER) {
    const p = plan.plans[kind];
<<<<<<< HEAD
    if (kind === 'families' && setup && p && p.records > 0) {
      // The team is in: read the group names again (an instructor from the same upload is known now) and open them.
      const known = await setupKnown(tx);
      const fresh = planSetup(
        setup.groups.map((g) => ({ text: g.text, children: g.children })),
        known,
        new Set(run.setupOff),
      );
      const opened = await openSetup(tx, ctx, fresh.groups, known, today);
      for (const fam of p.families) {
        for (const child of fam.children) {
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
=======
>>>>>>> origin/main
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
  // What each sheet was stays (the review screen of a saved import names them); the rows go.
  const kept = run.sheets.map(({ rows: _rows, ...s }) => ({
    ...s,
    rows: [],
    rowCount: _rows.length,
  }));
  await tx.execute(
    sql`update import_runs set status = 'succeeded', committed_at = now(), finished_at = now(),
               source = ${JSON.stringify({ sheets: kept })}::jsonb,
               stats = ${JSON.stringify(stats)}::jsonb, report = ${JSON.stringify(report)}::jsonb,
               created = ${JSON.stringify(created)}::jsonb
        where id = ${run.id}`,
  );
  return { importId: run.id, ...plan.totals };
}

/** Takes a saved smart import back within a day, keeping what was used since. */
<<<<<<< HEAD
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
=======
export async function undoSmartImport(tx: Tx, importId: string) {
  const run = await getSmartImport(tx, importId);
  if (!run) throw new DomainError('common.errors.notFound');
  if (!run.canUndo) throw new DomainError('imports.errors.undoClosed');
  const { removed, kept } = await removeCreated(tx, run.created);
>>>>>>> origin/main
  await tx.execute(
    sql`update import_runs set status = 'undone', undone_at = now(),
               stats = stats || ${JSON.stringify({ removed, kept })}::jsonb
        where id = ${run.id}`,
  );
  return { removed, kept };
}
