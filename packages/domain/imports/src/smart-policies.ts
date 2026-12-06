/**
 * The smart import, the pure part: the owner uploads whatever the previous system gave her (several files, a workbook
 * with many sheets), and the system tells what each sheet holds and which column is which, by rules first and by
 * Claude for what the rules cannot tell. Every sheet of a kind then becomes one plan, so a family that appears in two
 * sheets (two children in two groups' lists) is one family. Nothing here touches the database.
 */
import { sheetGroupText } from './setup-policies';
import { isContact } from './layout-policies';
import {
  dobFromAge,
  rowAge,
  rowLevel,
  rowNote,
  rowPaid,
  rowPlan,
  rowWait,
  type RowFact,
  type RowPlan,
  type RowWait,
} from './row-policies';
import {
  IMPORT_FIELDS,
  SHEET_NAME_HINTS,
  normalizeHeader,
  type ImportField,
  type ImportKind,
  type ImportMapping,
  type SmartSheetKind,
} from '@rswim/contracts';
import {
  cleanMapping,
  guessMapping,
  headerScore,
  missingFields,
  parseGender,
  readEmail,
  planImport,
  type ImportContext,
  type ImportPlan,
  type Issue,
  type Merge,
} from './policies';

/** One sheet of the upload as the owner reviews it. */
export interface SmartSheet {
  /** Stable within the import: s1, s2, … */
  key: string;
  fileName: string;
  /** The worksheet's name; null for a CSV file or a Google sheet. */
  sheetName: string | null;
  headers: string[];
  rows: string[][];
  /** Each row's number in the sheet, when it is not simply the row after the header (see `shapeSheet`). */
  rowNumbers?: number[];
  /** How many rows it had, kept once the rows are dropped (after saving). */
  rowCount?: number;
  kind: SmartSheetKind;
  mapping: ImportMapping;
  /** Who decided the kind: the header rules, Claude, or the owner on the review screen. */
  by: 'rules' | 'ai' | 'owner';
  /** Claude's sentence for the owner, when it read the sheet. */
  why: string | null;
  /** Claude's places in the system for columns that are no field of the kind (see `withElsewhere`). */
  aiElsewhere?: Record<string, string>;
  /** What single rows told beyond the columns (Claude reading every row, contacts as tokens), by row index. */
  rowFacts?: Record<string, RowFact[]>;
  /** How many of its rows Claude read (the rest were past the upload's limit or its time); unset when none went. */
  rowsRead?: number;
  /** The headers that told the rules what the sheet is. */
  matched: string[];
  /** What was read the way the owner corrected an earlier import (stage ב׳ 5): the kind, and these headers. */
  taught?: { kind: boolean; headers: string[]; others?: string[] };
}

/** Fields that only a kind has: finding them says more than a name or a phone column, which every kind has. */
const TELLING: Record<ImportKind, readonly ImportField[]> = {
  families: [
    'parentFullName',
    'parentFirstName',
    'parent2FullName',
    'parent2Phone',
    'childFullName',
    'childFirstName',
    'childLastName',
    'childDob',
    'childGender',
    'level',
    'group',
    'balance',
  ],
  divers: ['certLevel', 'certAgency', 'certNumber', 'emergencyName', 'emergencyPhone', 'city'],
  staff: ['employmentType', 'startDate'],
  mandates: ['amount', 'chargeDay', 'cardLast4', 'reference'],
};

export interface SheetFit {
  kind: ImportKind;
  score: number;
  mapping: ImportMapping;
  /** It has every column the kind needs (a name, and for families a phone or an email). */
  valid: boolean;
  matched: string[];
}

/** How well a sheet fits one kind: its headers' matches (exact ones count more), telling fields, and its name. */
export function sheetFit(
  kind: ImportKind,
  headers: readonly string[],
  sheetName: string | null,
  rows: readonly (readonly string[])[] = [],
): SheetFit {
  const mapping = fitToContent(kind, headers, rows, guessMapping(kind, headers));
  let score = 0;
  const matched: string[] = [];
  for (const [col, field] of Object.entries(mapping)) {
    if (!field) continue;
    const header = headers[Number(col)] as string;
    const exact = headerScore(kind, header, field);
    score += exact >= 1000 ? 2 : exact > 0 ? 1 : 0;
    if (TELLING[kind].includes(field)) score += 2;
    matched.push(header);
  }
  const name = normalizeHeader(sheetName ?? '');
  if (name && SHEET_NAME_HINTS[kind].some((h) => name.includes(normalizeHeader(h)))) score += 4;
  return { kind, score, mapping, valid: missingFields(kind, mapping).length === 0, matched };
}

// ─── What the cells say, where the headers do not ───────────────────────────

/** The share of a column's filled cells (of the first 50 rows) that pass a test; 0 for an empty column. */
export function columnShare(
  rows: readonly (readonly string[])[],
  col: number,
  test: (cell: string) => boolean,
): number {
  const cells = rows
    .slice(0, 50)
    .map((r) => r[col] ?? '')
    .filter(Boolean);
  return cells.length === 0 ? 0 : cells.filter(test).length / cells.length;
}

const isPhone = (c: string) => isContact(c) && !readEmail(c);
const isEmail = (c: string) => readEmail(c) !== null;
const isGender = (c: string) => parseGender(c) !== null;
/** A person's name: words only, one to four of them. */
const isName = (c: string) => /^[\p{L}'׳"״ .-]+$/u.test(c) && c.trim().split(/\s+/).length <= 4;

/** Headers that are a name and say no more: in a sheet that names the parent elsewhere, the child's. */
const BARE_NAME = new Set(['שם', 'שם מלא', 'שם פרטי ומשפחה', 'name', 'full name']);

/**
 * Corrects a mapping by what the columns hold, for a sheet whose headers are shifted, missing or absent: a phone, email
 * or gender field on a column that does not hold them moves to the column that does; a families sheet that names the
 * parent takes a bare "שם מלא" for the child; and a families sheet with no header row reads its first name columns as
 * the child's, then the parent's (the order of the usual sign-up form).
 */
export function fitToContent(
  kind: ImportKind,
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  mapping: ImportMapping,
): ImportMapping {
  if (rows.length === 0) return mapping;
  const out = { ...mapping };
  const fields = IMPORT_FIELDS[kind] as readonly string[];
  const colOf = (f: string) => Object.keys(out).find((c) => out[c] === f);
  const free = (c: number) => !out[String(c)];
  const fit = (field: ImportField, test: (cell: string) => boolean) => {
    if (!fields.includes(field)) return;
    const shares = headers.map((_, i) => columnShare(rows, i, test));
    const at = colOf(field);
    if (at !== undefined && (shares[Number(at)] as number) >= 0.3) return;
    const better = shares.findIndex((v, i) => v >= 0.6 && free(i));
    if (better < 0) return;
    if (at !== undefined) out[at] = '';
    out[String(better)] = field;
  };
  // Twice: a phone header over the emails frees that column for the email only once the phone has moved.
  for (let pass = 0; pass < 2; pass++) {
    fit('phone', isPhone);
    fit('email', isEmail);
    fit('childGender', isGender);
  }
  if (kind !== 'families') return out;
  const named = (...f: string[]) => f.some((x) => colOf(x) !== undefined);
  if (named('parentFullName', 'parentFirstName') && !named('childFullName', 'childFirstName')) {
    const bare = headers.findIndex((h, i) => free(i) && BARE_NAME.has(normalizeHeader(h)));
    if (bare >= 0) out[String(bare)] = 'childFullName';
  }
  if (!named('parentFullName', 'parentFirstName', 'childFullName', 'childFirstName')) {
    const names = headers
      .map((_, i) => i)
      // Only columns with no header: a header the rules did not take ("שם מלא" in a team list) is not a family's.
      .filter((i) => free(i) && /^#\d+$/.test(headers[i] as string))
      .filter((i) => columnShare(rows, i, isName) >= 0.8);
    const [child, parent] = names;
    if (parent !== undefined) {
      out[String(child)] = 'childFullName';
      out[String(parent)] = 'parentFullName';
    } else if (child !== undefined) {
      out[String(child)] = 'parentFullName';
    }
  }
  return out;
}

/** The rules' reading of a sheet: the best-fitting kind, and whether it is clear enough to stand without Claude. */
export function readSheetByRules(
  kinds: readonly ImportKind[],
  headers: readonly string[],
  sheetName: string | null,
  rows: readonly (readonly string[])[] = [],
): { kind: SmartSheetKind; mapping: ImportMapping; sure: boolean; matched: string[] } {
  const fits = kinds
    .map((k) => sheetFit(k, headers, sheetName, rows))
    .filter((f) => f.valid)
    .sort((a, b) => b.score - a.score);
  const [best, second] = fits;
  if (!best) {
    return {
      kind: 'skip',
      mapping: Object.fromEntries(headers.map((_, i) => [String(i), ''])),
      sure: false,
      matched: [],
    };
  }
  return {
    kind: best.kind,
    mapping: best.mapping,
    sure: !second || best.score - second.score >= 3,
    matched: best.matched,
  };
}

/** What Claude said about one sheet (see `SheetReader` in @rswim/integrations). */
export interface SheetVerdict {
  kind: string;
  columns: Record<string, string>;
  why: string;
  elsewhere?: Record<string, string>;
}

/**
 * Puts Claude's reading on a sheet. Where the rules were sure, the kind stays and Claude only fills the columns they
 * left empty; where they were not, Claude's kind wins and the rules' exact matches for that kind still come first.
 * A kind the business does not have is ignored.
 */
export function withVerdict(
  sheet: SmartSheet,
  sure: boolean,
  verdict: SheetVerdict | undefined,
  kinds: readonly ImportKind[],
): SmartSheet {
  if (!verdict) return sheet;
  const offered = verdict.kind === 'skip' || (kinds as readonly string[]).includes(verdict.kind);
  if (!offered) return sheet;
  const why = verdict.why.trim() || null;
  const places = verdict.elsewhere ?? {};
  const read = Object.keys(places).length
    ? { ...sheet, why, aiElsewhere: places }
    : { ...sheet, why };
  if (sure) {
    if (sheet.kind === 'skip' || verdict.kind !== sheet.kind) return read;
    return { ...read, mapping: fillEmpty(sheet.kind, sheet.mapping, verdict.columns) };
  }
  const kind = verdict.kind as SmartSheetKind;
  if (kind === 'skip') return { ...read, kind, by: 'ai', matched: [] };
  const base = fitToContent(kind, sheet.headers, sheet.rows, guessMapping(kind, sheet.headers));
  return {
    ...read,
    kind,
    by: 'ai',
    mapping: fillEmpty(kind, base, verdict.columns),
  };
}

function fillEmpty(
  kind: ImportKind,
  base: ImportMapping,
  suggestion: Record<string, string>,
): ImportMapping {
  const known = new Set<string>(IMPORT_FIELDS[kind]);
  const out = { ...base };
  const used = new Set(Object.values(out).filter(Boolean));
  for (const [col, field] of Object.entries(suggestion)) {
    if (!(col in out) || out[col] || !known.has(field) || used.has(field as ImportField)) continue;
    out[col] = field as ImportField;
    used.add(field as ImportField);
  }
  return out;
}

/** The owner's correction of one sheet: another kind (its columns guessed afresh) or her own columns. */
export function correctSheet(
  sheet: SmartSheet,
  kind: SmartSheetKind,
  columns: Record<string, string> | null,
): SmartSheet {
  const width = sheet.headers.length;
  // What the owner says now is hers: nothing on it was taught any more.
  const { taught: _taught, ...own } = sheet;
  if (kind === 'skip') {
    return { ...own, kind, by: 'owner', mapping: cleanEmpty(width) };
  }
  const mapping =
    kind !== sheet.kind
      ? fitToContent(kind, sheet.headers, sheet.rows, guessMapping(kind, sheet.headers))
      : columns === null
        ? sheet.mapping
        : cleanMapping(kind, width, columns);
  return { ...own, kind, by: 'owner', mapping };
}

const cleanEmpty = (width: number): ImportMapping =>
  Object.fromEntries(Array.from({ length: width }, (_, i) => [String(i), '']));

// ─── One plan for every sheet of a kind ─────────────────────────────────────

/** Where a row of the combined table came from. */
export interface SheetRef {
  sheet: string;
  /** 1-based row in its sheet (the header is row 1). */
  row: number;
}

export interface SmartIssue extends Issue {
  sheet: string;
}

/** A joining the plan made, located in its sheet (`key` stays the plan's, for the owner's "keep apart"). */
export interface SmartMerge extends Merge {
  sheet: string;
}

/**
 * Every usable sheet of a kind as one table with the kind's fields as columns, in sheet order, and where each row came
 * from. A sheet that lacks a column the kind needs is left out (its own problem is reported by `planSmart`).
 */
export function combineSheets(
  kind: ImportKind,
  sheets: readonly SmartSheet[],
): {
  rows: string[][];
  mapping: ImportMapping;
  refs: SheetRef[];
  waits: (RowWait | null)[];
  ages: (number | null)[];
  plans: (RowPlan | null)[];
  paid: boolean[];
} {
  const fields = IMPORT_FIELDS[kind];
  const mapping: ImportMapping = Object.fromEntries(fields.map((f, i) => [String(i), f]));
  const rows: string[][] = [];
  const refs: SheetRef[] = [];
  const waits: (RowWait | null)[] = [];
  const ages: (number | null)[] = [];
  const plans: (RowPlan | null)[] = [];
  const paid: boolean[] = [];
  const vertical = sheets.some((s) => s.kind === 'divers') ? 'freediving' : 'swim';
  for (const sheet of sheets) {
    if (sheet.kind !== kind || missingFields(kind, sheet.mapping).length) continue;
    const colOf = new Map<ImportField, number>();
    for (const [col, field] of Object.entries(sheet.mapping))
      if (field) colOf.set(field, Number(col));
    // A families sheet named like a group ("שלישי 17.00") with no group column: its name is every row's group.
    const named =
      kind === 'families' && !colOf.has('group')
        ? sheetGroupText(sheet.sheetName ?? sheet.fileName.replace(/\.[^.]+$/, ''))
        : null;
    sheet.rows.forEach((r, i) => {
      rows.push(
        fields.map((f) => {
          // The note keeps what the system has no place for yet: the notes column, place columns, the row's facts.
          if (f === 'notes') return rowNote(sheet, i, vertical) ?? '';
          const col = colOf.get(f);
          if (col === undefined) {
            if (f === 'group' && named) return named;
            return f === 'level' ? rowLevel(sheet, i, vertical) : '';
          }
          return r[col] ?? '';
        }),
      );
      refs.push({ sheet: sheet.key, row: sheet.rowNumbers?.[i] ?? i + 2 });
      // A child with no group who asked for days or a place goes on the waiting list on saving.
      const group = colOf.has('group') ? (r[colOf.get('group') as number] ?? '').trim() : named;
      waits.push(kind === 'families' && !group ? rowWait(sheet, i, vertical) : null);
      // An age with no birth date becomes an approximate birth date on saving (the note keeps the age as written).
      ages.push(kind === 'families' ? rowAge(sheet, i, vertical) : null);
      // The subscription and the "paid" tick are shown to the owner and kept in the note; billing is not touched.
      plans.push(rowPlan(sheet, i, vertical));
      paid.push(rowPaid(sheet, i, vertical));
    });
  }
  return { rows, mapping, refs, waits, ages, plans, paid };
}

/** A combined row number (as the plan reports it, data from 2) back to its sheet and row. */
export function refOf(refs: readonly SheetRef[], row: number): SheetRef {
  return refs[row - 2] ?? { sheet: '', row };
}

export interface SmartSheetSummary {
  key: string;
  kind: SmartSheetKind;
  rows: number;
  /** Columns the kind needs and the sheet lacks: the sheet is left out until the owner picks them. */
  missing: ImportField[];
}

export interface SubscriptionSummary {
  /** The plan's words as most rows wrote them; null for a price written with no words. */
  label: string | null;
  children: number;
  amountAgorot: number | null;
}

/** The subscriptions of a families plan: one line per plan name (case and spaces aside), most children first. */
export function subscriptionsOf(
  families: readonly { children: readonly { row: number; moreRows?: number[] }[] }[],
  plans: readonly (RowPlan | null)[],
): SubscriptionSummary[] {
  const by = new Map<string, { labels: string[]; amounts: number[]; children: number }>();
  for (const fam of families)
    for (const child of fam.children) {
      const p = [child.row, ...(child.moreRows ?? [])].map((r) => plans[r - 2]).find(Boolean);
      if (!p) continue;
      const key = (p.label ?? '').toLowerCase().replace(/\s+/g, ' ');
      const entry = by.get(key) ?? { labels: [], amounts: [], children: 0 };
      if (p.label) entry.labels.push(p.label);
      if (p.amountAgorot !== null) entry.amounts.push(p.amountAgorot);
      entry.children += 1;
      by.set(key, entry);
    }
  return [...by.values()]
    .map((e) => ({
      label: mostCommon(e.labels),
      children: e.children,
      amountAgorot: mostCommon(e.amounts),
    }))
    .sort((a, b) => b.children - a.children);
}

function mostCommon<T>(values: readonly T[]): T | null {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: T | null = null;
  let n = 0;
  for (const [v, c] of counts)
    if (c > n) {
      best = v;
      n = c;
    }
  return best;
}

export interface SmartPlan {
  plans: Partial<Record<ImportKind, ImportPlan>>;
  refs: Partial<Record<ImportKind, SheetRef[]>>;
  issues: SmartIssue[];
  merges: SmartMerge[];
  sheets: SmartSheetSummary[];
  /** The subscriptions the files name, with how many children and the price most of them were written with. */
  subscriptions: SubscriptionSummary[];
  totals: {
    families: number;
    /** Of the families, those that join one already in the system. */
    linked: number;
    children: number;
    /** Children who go on the waiting list (no group, days or a place asked for). */
    waitlist: number;
    /** Children whose birth date is approximate, from an age in the file. */
    ageDob: number;
    /** Families the files mark as paid (this month or the registration); a mark only, no money is recorded. */
    paid: number;
    divers: number;
    staff: number;
    /** Standing orders at the processor that join families (their families sign nothing new). */
    mandates: number;
    balanceAgorot: number;
    /** Rows of the sheets that come in, and of those, rows left out for a problem. */
    rows: number;
    skippedRows: number;
    /** Sheets with nothing to bring in, or left out for a missing column. */
    skippedSheets: number;
  };
}

/** The phones of the families a plan brings in (either parent's): a standing order with one joins that family. */
export function familyPhones(plan: ImportPlan | undefined): Set<string> {
  const out = new Set<string>();
  for (const f of plan?.families ?? []) {
    if (f.parent.phone) out.add(f.parent.phone);
    if (f.parent2?.phone) out.add(f.parent2.phone);
  }
  return out;
}

/** Everything the upload will become, sheet by sheet and in total, before anything is saved. */
export function planSmart(
  sheets: readonly SmartSheet[],
  contexts: Partial<Record<ImportKind, ImportContext>>,
): SmartPlan {
  const plans: SmartPlan['plans'] = {};
  const refs: SmartPlan['refs'] = {};
  const issues: SmartIssue[] = [];
  const merges: SmartMerge[] = [];
  let subscriptions: SubscriptionSummary[] = [];
  let paid = 0;
  const summaries: SmartSheetSummary[] = sheets.map((s) => ({
    key: s.key,
    kind: s.kind,
    rows: s.rows.length,
    missing: s.kind === 'skip' ? [] : missingFields(s.kind, s.mapping),
  }));
  // Standing orders last: they join the families the other sheets bring in.
  const kinds = [...new Set(sheets.map((s) => s.kind))]
    .filter((k): k is ImportKind => k !== 'skip')
    .sort((a, b) => Number(a === 'mandates') - Number(b === 'mandates'));
  for (const kind of kinds) {
    const base = contexts[kind];
    if (!base) continue;
    const combined = combineSheets(kind, sheets);
    if (combined.rows.length === 0) continue;
    const ctx =
      kind === 'mandates' ? { ...base, newFamilyPhones: familyPhones(plans.families) } : base;
    const plan = planImport(kind, combined.rows, combined.mapping, ctx);
    for (const fam of plan.families)
      for (const child of fam.children) {
        // A child on several rows takes the first wait and the first age any of them tells.
        const rows = [child.row, ...(child.moreRows ?? [])];
        const wait = rows.map((r) => combined.waits[r - 2]).find(Boolean);
        if (wait && !child.groupId) child.waitlist = wait;
        const age = rows.map((r) => combined.ages[r - 2]).find((a) => a != null);
        if (age != null && !child.dob) {
          child.dob = dobFromAge(age, ctx.today);
          child.dobFromAge = true;
        }
      }
    plans[kind] = plan;
    refs[kind] = combined.refs;
    if (kind === 'families') {
      subscriptions = subscriptionsOf(plan.families, combined.plans);
      paid = plan.families.filter((f) => f.rows.some((r) => combined.paid[r - 2])).length;
    }
    for (const i of plan.issues) {
      const at = refOf(combined.refs, i.row);
      issues.push({ ...i, sheet: at.sheet, row: at.row });
    }
    for (const m of plan.merges) {
      const at = refOf(combined.refs, m.row);
      merges.push({ ...m, sheet: at.sheet, row: at.row });
    }
  }
  const order = new Map(sheets.map((s, i) => [s.key, i]));
  issues.sort(
    (a, b) => (order.get(a.sheet) as number) - (order.get(b.sheet) as number) || a.row - b.row,
  );
  const used = summaries.filter((s) => s.kind !== 'skip' && s.missing.length === 0);
  const skippedRows = Object.values(plans).reduce((a, p) => a + p.skipped, 0);
  return {
    plans,
    refs,
    issues,
    merges,
    sheets: summaries,
    subscriptions,
    totals: {
      families: plans.families?.records ?? 0,
      linked: plans.families?.linked ?? 0,
      children: plans.families?.children ?? 0,
      waitlist: (plans.families?.families ?? []).reduce(
        (a, f) => a + f.children.filter((c) => c.waitlist).length,
        0,
      ),
      ageDob: (plans.families?.families ?? []).reduce(
        (a, f) => a + f.children.filter((c) => c.dobFromAge).length,
        0,
      ),
      paid,
      divers: plans.divers?.records ?? 0,
      staff: plans.staff?.records ?? 0,
      mandates: plans.mandates?.records ?? 0,
      balanceAgorot: plans.families?.balanceAgorot ?? 0,
      rows: Object.values(plans).reduce((a, p) => a + p.rows, 0),
      skippedRows,
      skippedSheets: summaries.length - used.length,
    },
  };
}
