import 'server-only';
import {
  IMPORT_CATALOG,
  IMPORT_FIELDS,
  SMART_KINDS_BY_VERTICAL,
  type ClaudeUsage,
  type ImportKind,
  type ImportMapping,
} from '@rswim/contracts';
import {
  guessMapping,
  mergeSuggestion,
  readSheetByRules,
  withVerdict,
  destinationsFor,
  rowBatches,
  rowFactsFrom,
  withRowFacts,
  ContactTokens,
  applyLearned,
  learnedFromImports,
  sharedHeaders,
  withShared,
  type RowBatch,
  type RowReadingIn,
  type NamedTable,
  type SmartSheet,
  type Table,
} from '@rswim/domain-imports';
import { aiAllowed, recordAiUsage } from '@rswim/domain-platform';
import {
  ClaudeColumnSuggester,
  ClaudeRowReader,
  ClaudeSheetReader,
  FakeRowReader,
  FakeSheetReader,
  trackUsage,
  type ColumnSuggester,
  type RowReader,
  type SheetReader,
} from '@rswim/integrations';
import { withControlPlane, withSession } from './db';

/** Claude for the columns the header rules could not place, with ANTHROPIC_API_KEY; otherwise the rules alone. */
export function columnSuggester(): ColumnSuggester | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? new ClaudeColumnSuggester({ apiKey }) : null;
}

/**
 * The rules' guess at each column, with Claude's suggestion for the columns left empty. Claude sees each such column's
 * header and two sample values with their digits masked. A failure there, or the month's AI allowance used up, only
 * means the owner maps those by hand. What the call cost is recorded against the allowance.
 */
export async function suggestMapping(kind: ImportKind, table: Table): Promise<ImportMapping> {
  const base = guessMapping(kind, table.headers);
  const suggester = columnSuggester();
  const open = table.headers
    .map((header, index) => ({
      index,
      header,
      samples: table.rows
        .map((r) => r[index] ?? '')
        .filter(Boolean)
        .slice(0, 2),
    }))
    .filter((c) => !base[String(c.index)] && c.samples.length > 0);
  if (!suggester || open.length === 0) return base;
  if (!(await withSession((tx) => aiAllowed(tx)))) return base;
  const usage: ClaudeUsage[] = [];
  try {
    const suggestion = await trackUsage(usage, () =>
      suggester.suggest({ kind, fields: IMPORT_FIELDS[kind], columns: open }),
    );
    return mergeSuggestion(kind, base, suggestion);
  } catch {
    // Claude unreachable or refusing: the owner maps those columns by hand on the next screen.
    return base;
  } finally {
    if (usage.length > 0)
      await withSession((tx, ctx) => recordAiUsage(tx, ctx.orgId, 'import_columns', usage));
  }
}

// ─── The smart import ───────────────────────────────────────────────────────

/** Claude reads the upload with ANTHROPIC_API_KEY; RSWIM_IMPORT_AI_FAKE=1 uses the rules-only stand-in. */
export function sheetReader(): SheetReader | null {
  if (process.env.RSWIM_IMPORT_AI_FAKE === '1') return new FakeSheetReader();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? new ClaudeSheetReader({ apiKey }) : null;
}

const samplesOf = (table: Table, index: number) =>
  table.rows
    .map((r) => r[index] ?? '')
    .filter(Boolean)
    .slice(0, 2);

/**
 * Reads every sheet of an upload: the header rules first, then one Claude call for the sheets the rules could not
 * tell and the columns they left empty. Claude sees file and sheet names, headers and two digit-masked samples per
 * column. Without Claude (no key, the month's allowance used up, a failure) the rules' reading stands and the owner
 * corrects it on the review screen. What the call cost is recorded against the allowance.
 */
export async function readSmartUpload(
  vertical: 'swim' | 'freediving',
  files: { fileName: string; sheets: NamedTable[] }[],
): Promise<SmartSheet[]> {
  return readRows(vertical, await readSheets(vertical, files));
}

async function readSheets(
  vertical: 'swim' | 'freediving',
  files: { fileName: string; sheets: NamedTable[] }[],
): Promise<SmartSheet[]> {
  const kinds = SMART_KINDS_BY_VERTICAL[vertical];
  // What the owner taught by correcting earlier imports comes first (stage ב׳ 5), then what other schools taught
  // alike (stage ב׳ 5b, kept in the platform's database; without it the school's own lessons stand).
  const own = await withSession((tx) => learnedFromImports(tx));
  const learned = withShared(
    own,
    await withControlPlane((tx) => sharedHeaders(tx)).catch(() => []),
  );
  const teach = (sheet: SmartSheet) => applyLearned(sheet, learned, kinds);
  let n = 0;
  const read = files.flatMap((f) =>
    f.sheets.map((s) => {
      const rules = readSheetByRules(kinds, s.table.headers, s.sheetName, s.table.rows);
      const sheet: SmartSheet = {
        key: `s${++n}`,
        fileName: f.fileName,
        sheetName: s.sheetName,
        headers: s.table.headers,
        rows: s.table.rows,
        ...(s.rowNumbers ? { rowNumbers: s.rowNumbers } : {}),
        kind: rules.kind,
        mapping: rules.mapping,
        by: 'rules',
        why: null,
        matched: rules.matched,
      };
      const taught = teach(sheet);
      return { sheet: taught, sure: rules.sure || Boolean(taught.taught?.kind), table: s.table };
    }),
  );
  const open = read.filter((r) => !r.sure || Object.values(r.sheet.mapping).some((f) => !f));
  const reader = sheetReader();
  if (!reader || open.length === 0) return read.map((r) => r.sheet);
  if (!(await withSession((tx) => aiAllowed(tx)))) return read.map((r) => r.sheet);
  const usage: ClaudeUsage[] = [];
  try {
    const verdicts = await trackUsage(usage, () =>
      reader.read({
        business: vertical === 'freediving' ? 'freediving club' : 'swim school',
        kinds: Object.fromEntries(kinds.map((k) => [k, IMPORT_FIELDS[k]])),
        places: Object.fromEntries(
          destinationsFor(vertical).map((d) => [d, IMPORT_CATALOG[d].about]),
        ),
        sheets: open.map((r, i) => ({
          index: i,
          fileName: r.sheet.fileName,
          sheetName: r.sheet.sheetName,
          rowCount: r.table.rows.length,
          columns: r.table.headers
            .map((header, index) => ({ index, header, samples: samplesOf(r.table, index) }))
            .filter((c) => c.samples.length > 0),
        })),
      }),
    );
    const byIndex = new Map(verdicts.map((v) => [v.index, v]));
    const decided = new Map(
      open.map((r, i) => [r.sheet.key, withVerdict(r.sheet, r.sure, byIndex.get(i), kinds)]),
    );
    // Claude fills what was left open; what the owner taught still wins over it.
    return read.map((r) => {
      const d = decided.get(r.sheet.key);
      return d ? keepTaught(teach(d), r.sheet) : r.sheet;
    });
  } catch {
    // Claude unreachable or refusing: the rules' reading stands, and the owner corrects it on the next screen.
    return read.map((r) => r.sheet);
  } finally {
    if (usage.length > 0)
      await withSession((tx, ctx) => recordAiUsage(tx, ctx.orgId, 'import_sheets', usage));
  }
}

/** A sheet read again after Claude keeps every header it was taught before. */
function keepTaught(sheet: SmartSheet, before: SmartSheet): SmartSheet {
  if (!before.taught) return sheet;
  const headers = [...new Set([...before.taught.headers, ...(sheet.taught?.headers ?? [])])];
  return { ...sheet, taught: { kind: before.taught.kind || Boolean(sheet.taught?.kind), headers } };
}

// ─── Every row (the import brain, stage ב׳ 1b) ──────────────────────────────

/** Claude reads the rows with ANTHROPIC_API_KEY; RSWIM_IMPORT_AI_FAKE=1 uses the stand-in. */
export function rowReader(): RowReader | null {
  if (process.env.RSWIM_IMPORT_AI_FAKE === '1') return new FakeRowReader();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? new ClaudeRowReader({ apiKey }) : null;
}

/** Calls at once, and how long the upload waits for rows before it shows the owner what was read. */
const ROW_CALLS_AT_ONCE = 6;
const ROW_TIME_MS = 40_000;

/**
 * Claude reads every row of the sheets that hold people and have columns no field takes (Pit's decision 2026-12-06):
 * phones, emails and ID numbers are tokens before anything is sent (`ContactTokens`, one per upload), and the facts
 * come back with the owner's own values. The batches run a few at a time until the time is up; what was not read is
 * shown as such. Without Claude, past the month's allowance or on a failure, the sheets stay as the columns read them.
 */
async function readRows(
  vertical: 'swim' | 'freediving',
  sheets: SmartSheet[],
): Promise<SmartSheet[]> {
  const reader = rowReader();
  if (!reader) return sheets;
  const tokens = new ContactTokens();
  const { batches } = rowBatches(sheets, tokens, vertical);
  if (batches.length === 0) return sheets;
  if (!(await withSession((tx) => aiAllowed(tx)))) return sheets;
  const places = Object.fromEntries(
    destinationsFor(vertical).map((d) => [d, IMPORT_CATALOG[d].about]),
  );
  const business = vertical === 'freediving' ? 'freediving club' : 'swim school';
  const usage: ClaudeUsage[] = [];
  const done: RowBatch[] = [];
  const readings: RowReadingIn[] = [];
  const until = Date.now() + ROW_TIME_MS;
  let next = 0;
  const work = async () => {
    while (next < batches.length && Date.now() < until) {
      const batch = batches[next++] as RowBatch;
      try {
        const got = await trackUsage(usage, () => reader.read({ business, places, batch }));
        readings.push(...got);
        done.push(batch);
      } catch {
        // This batch stays unread; the owner sees how many rows were read.
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: ROW_CALLS_AT_ONCE }, work));
    return withRowFacts(sheets, rowFactsFrom(readings, done, tokens, vertical), done);
  } finally {
    if (usage.length > 0)
      await withSession((tx, ctx) => recordAiUsage(tx, ctx.orgId, 'import_sheets', usage));
  }
}
