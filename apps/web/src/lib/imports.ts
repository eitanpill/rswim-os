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
  type NamedTable,
  type SmartSheet,
  type Table,
} from '@rswim/domain-imports';
import { aiAllowed, recordAiUsage } from '@rswim/domain-platform';
import {
  ClaudeColumnSuggester,
  ClaudeSheetReader,
  FakeSheetReader,
  trackUsage,
  type ColumnSuggester,
  type SheetReader,
} from '@rswim/integrations';
import { withSession } from './db';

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
  const kinds = SMART_KINDS_BY_VERTICAL[vertical];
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
      return { sheet, sure: rules.sure, table: s.table };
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
    return read.map((r) => decided.get(r.sheet.key) ?? r.sheet);
  } catch {
    // Claude unreachable or refusing: the rules' reading stands, and the owner corrects it on the next screen.
    return read.map((r) => r.sheet);
  } finally {
    if (usage.length > 0)
      await withSession((tx, ctx) => recordAiUsage(tx, ctx.orgId, 'import_sheets', usage));
  }
}
