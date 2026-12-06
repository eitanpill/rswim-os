/**
 * The import brain reads every row (stage ב׳ 1b, Pit's decision 2026-12-06: all rows, contacts as tokens). The rules
 * and the sheet reading place whole columns; what a single row says beyond them (a note "waiting for the sister's
 * form", a subscription in a free-text cell, "prefers Tuesdays", an age written in the name cell) is read by Claude
 * row by row. Here, the pure part: which sheets and rows go, in batches, with every phone, email and ID number
 * replaced by its token before anything leaves the code; and what comes back, checked against the business's places,
 * with the tokens turned back into what the owner wrote. The owner reviews every fact before saving; nothing here
 * writes anything.
 */
import type { ImportDestination } from '@rswim/contracts';
import {
  destinationsFor,
  elsewhereByRules,
  withElsewhere,
  type ContactTokens,
} from './catalog-policies';
import type { SmartSheet } from './smart-policies';

type Vertical = 'swim' | 'freediving';

/** Rows per call to Claude. */
export const ROW_BATCH = 40;
/** Rows read per upload; the rest are left to the rules (and the owner is told how many). */
export const ROW_LIMIT = 1500;
/** Facts kept per row, and the length of each. */
export const FACTS_PER_ROW = 8;
export const FACT_LENGTH = 200;

/** One fact a row told: where it belongs in the system and what it says, in the owner's words. */
export interface RowFact {
  place: ImportDestination;
  text: string;
  /** The column it came from, when one cell told it. */
  column?: number;
}

/** A column as Claude sees it: its header, and what it already is (a field of the kind, or a place), or ''. */
export interface RowColumn {
  index: number;
  header: string;
  role: string;
}

export interface RowBatch {
  sheetKey: string;
  sheetTitle: string;
  kind: string;
  columns: RowColumn[];
  /** Each row by its id (`<sheet key>:<row index>`) with its filled cells only, tokenised. */
  rows: { id: string; cells: Record<string, string> }[];
}

/** What Claude said about one row. */
export interface RowReadingIn {
  id: string;
  facts: { place: string; text: string; column?: number | null }[];
}

export const rowId = (sheetKey: string, index: number) => `${sheetKey}:${index}`;

/** Fields whose cells are free text that can say more than the field takes (a note, "שלישי 17:00 + פרטי"). */
export const FREE_TEXT_FIELDS: ReadonlySet<string> = new Set(['notes', 'group']);

/**
 * The sheets worth reading row by row: they hold people, and some filled column is no field of their kind or is free
 * text.
 */
export function sheetsForRowReading(sheets: readonly SmartSheet[]): SmartSheet[] {
  return sheets.filter(
    (s) =>
      s.kind !== 'skip' &&
      s.headers.some((_, i) => {
        const field = s.mapping[String(i)];
        if (field && !FREE_TEXT_FIELDS.has(field)) return false;
        return s.rows.some((r) => (r[i] ?? '').trim());
      }),
  );
}

/**
 * The batches for Claude, rows in sheet order up to `limit`, each cell tokenised by `tokens` (one instance for the
 * whole upload, so a phone is the same token in every sheet). `left` is how many rows did not fit.
 */
export function rowBatches(
  sheets: readonly SmartSheet[],
  tokens: ContactTokens,
  vertical: Vertical,
  limit = ROW_LIMIT,
  size = ROW_BATCH,
): { batches: RowBatch[]; left: number } {
  const batches: RowBatch[] = [];
  let taken = 0;
  let left = 0;
  for (const sheet of sheetsForRowReading(sheets)) {
    const places = withElsewhere(
      elsewhereByRules(sheet.headers, sheet.mapping, vertical),
      sheet.aiElsewhere,
      sheet.mapping,
      vertical,
    );
    const columns = sheet.headers.map((header, index) => ({
      index,
      header: tokens.cell(header),
      role: sheet.mapping[String(index)] || places[String(index)] || '',
    }));
    const title = [sheet.fileName, sheet.sheetName].filter(Boolean).join(' · ');
    let current: RowBatch | null = null;
    sheet.rows.forEach((row, i) => {
      if (taken >= limit) {
        left++;
        return;
      }
      const cells: Record<string, string> = {};
      row.forEach((c, col) => {
        if (c.trim()) cells[String(col)] = tokens.cell(c.trim());
      });
      if (Object.keys(cells).length === 0) return;
      if (!current || current.rows.length >= size) {
        current = { sheetKey: sheet.key, sheetTitle: title, kind: sheet.kind, columns, rows: [] };
        batches.push(current);
      }
      current.rows.push({ id: rowId(sheet.key, i), cells });
      taken++;
    });
  }
  return { batches, left };
}

const TOKEN = /\[(?:phone|email|id)#\d+\]/g;

/**
 * Claude's facts, kept only for rows that were sent and places this business has, with each token put back to what
 * the owner wrote (the owner sees her own data; only Claude never did). Empty and repeated facts go. By sheet key,
 * then row index.
 */
export function rowFactsFrom(
  readings: readonly RowReadingIn[],
  sent: readonly RowBatch[],
  tokens: ContactTokens,
  vertical: Vertical,
): Record<string, Record<string, RowFact[]>> {
  const known = new Set<string>(destinationsFor(vertical));
  const ids = new Map<string, number>();
  for (const b of sent) for (const r of b.rows) ids.set(r.id, b.columns.length);
  const out: Record<string, Record<string, RowFact[]>> = {};
  for (const reading of readings) {
    const width = ids.get(reading.id);
    if (width === undefined) continue;
    const [sheetKey, index] = reading.id.split(':') as [string, string];
    const facts: RowFact[] = [];
    const seen = new Set<string>();
    for (const f of reading.facts) {
      if (facts.length >= FACTS_PER_ROW) break;
      if (!known.has(f.place)) continue;
      const text = f.text
        .replace(TOKEN, (t) => tokens.value(t) ?? t)
        .trim()
        .slice(0, FACT_LENGTH);
      const key = `${f.place}:${text}`;
      if (!text || seen.has(key)) continue;
      seen.add(key);
      const column =
        typeof f.column === 'number' &&
        Number.isInteger(f.column) &&
        f.column >= 0 &&
        f.column < width
          ? f.column
          : undefined;
      facts.push({
        place: f.place as ImportDestination,
        text,
        ...(column !== undefined ? { column } : {}),
      });
    }
    if (facts.length === 0) continue;
    (out[sheetKey] ??= {})[index] = facts;
  }
  return out;
}

/** A sheet's facts by place, for the owner: how many rows told each, and the first few, with the row's number. */
export function factSummary(
  sheet: Pick<SmartSheet, 'rowNumbers'> & { rowFacts?: Record<string, RowFact[]> },
  examples = 3,
): { place: ImportDestination; rows: number; examples: { row: number; text: string }[] }[] {
  const byPlace = new Map<
    ImportDestination,
    { rows: Set<string>; examples: { row: number; text: string }[] }
  >();
  for (const [index, facts] of Object.entries(sheet.rowFacts ?? {})) {
    const row = sheet.rowNumbers?.[Number(index)] ?? Number(index) + 2;
    for (const f of facts) {
      const entry = byPlace.get(f.place) ?? { rows: new Set<string>(), examples: [] };
      byPlace.set(f.place, entry);
      entry.rows.add(index);
      if (entry.examples.length < examples) entry.examples.push({ row, text: f.text });
    }
  }
  return [...byPlace.entries()]
    .map(([place, e]) => ({ place, rows: e.rows.size, examples: e.examples }))
    .sort((a, b) => b.rows - a.rows);
}

/**
 * The sheets with what their rows told: each sheet that had rows sent gets its facts and how many of its rows were read
 * (`done` = the batches Claude answered). Sheets with nothing sent stay as they were.
 */
export function withRowFacts(
  sheets: readonly SmartSheet[],
  facts: Record<string, Record<string, RowFact[]>>,
  done: readonly RowBatch[],
): SmartSheet[] {
  const read = new Map<string, number>();
  for (const b of done) read.set(b.sheetKey, (read.get(b.sheetKey) ?? 0) + b.rows.length);
  return sheets.map((s) => {
    const n = read.get(s.key);
    if (n === undefined) return s;
    return { ...s, rowFacts: facts[s.key] ?? {}, rowsRead: n };
  });
}

/**
 * What a row's family (or person) keeps as a note when the import saves (stage ב׳ 2, first part): the sheet's notes
 * column, then each place column the system has no field for yet ("סוג מנוי: כרטיסייה 10"), then what Claude read in
 * the row that no such column already gave. Nothing the brain understood is lost on saving; the coming stages move
 * each piece from the note to its own place. Null when the row has nothing of that.
 */
export function rowNote(sheet: SmartSheet, index: number, vertical: Vertical): string | null {
  const row = sheet.rows[index] ?? [];
  const places = withElsewhere(
    elsewhereByRules(sheet.headers, sheet.mapping, vertical),
    sheet.aiElsewhere,
    sheet.mapping,
    vertical,
  );
  const lines: string[] = [];
  const told = new Set<number>();
  sheet.headers.forEach((header, col) => {
    const cell = (row[col] ?? '').trim();
    if (!cell) return;
    if (sheet.mapping[String(col)] === 'notes') {
      lines.push(cell);
      told.add(col);
    } else if (places[String(col)]) {
      lines.push(header.trim() ? `${header.trim()}: ${cell}` : cell);
      told.add(col);
    }
  });
  for (const f of sheet.rowFacts?.[String(index)] ?? []) {
    if (f.column !== undefined && told.has(f.column)) continue;
    if (!lines.includes(f.text)) lines.push(f.text);
  }
  return lines.length ? lines.join('\n') : null;
}

// ─── Stage ב׳ 2b: places that are filled on saving ───────────────────────────

const WEEKDAY =
  /(^|[\s,(/ו-])(?:יום\s*|ימי\s*|ב)?(ראשון|שני|שלישי|רביעי|חמישי|שישי)(?=$|[\s,)/.-])/g;
const WEEKDAY_OF: Record<string, number> = {
  ראשון: 0,
  שני: 1,
  שלישי: 2,
  רביעי: 3,
  חמישי: 4,
  שישי: 5,
};

/** The weekdays a Hebrew text names ("מעדיפים שני או ברביעי" → [1, 3]), in week order, each once. */
export function weekdaysIn(text: string): number[] {
  const days = new Set<number>();
  for (const m of text.matchAll(WEEKDAY)) days.add(WEEKDAY_OF[m[2] as string] as number);
  return [...days].sort((a, b) => a - b);
}

/** What puts a child on the waiting list when saving: the days asked for, and the words they came in. */
export interface RowWait {
  weekdays: number[];
  note: string;
}

const WAIT_PLACES: ReadonlySet<string> = new Set(['waitlist', 'preferredTime']);

/**
 * A row that waits for a place: a cell of a waiting-list or preferred-time column, or a fact Claude read of that kind.
 * Only rows with no group (the caller checks) go on the list; one entry per child, with every day named.
 */
export function rowWait(sheet: SmartSheet, index: number, vertical: Vertical): RowWait | null {
  const row = sheet.rows[index] ?? [];
  const places = withElsewhere(
    elsewhereByRules(sheet.headers, sheet.mapping, vertical),
    sheet.aiElsewhere,
    sheet.mapping,
    vertical,
  );
  const texts: string[] = [];
  for (const [col, place] of Object.entries(places)) {
    const cell = (row[Number(col)] ?? '').trim();
    if (cell && WAIT_PLACES.has(place)) texts.push(cell);
  }
  for (const f of sheet.rowFacts?.[String(index)] ?? [])
    if (WAIT_PLACES.has(f.place) && !texts.includes(f.text)) texts.push(f.text);
  if (texts.length === 0) return null;
  const note = texts.join(' · ').slice(0, 300);
  return { weekdays: weekdaysIn(note), note };
}

/**
 * The level a row tells when its sheet has no level column: the first swimming-background column's cell (it is read
 * against the school's levels like any level, and an unknown one stays a warning and in the note).
 */
export function rowLevel(sheet: SmartSheet, index: number, vertical: Vertical): string {
  const places = withElsewhere(
    elsewhereByRules(sheet.headers, sheet.mapping, vertical),
    sheet.aiElsewhere,
    sheet.mapping,
    vertical,
  );
  const col = Object.entries(places).find(([, p]) => p === 'swimBackground')?.[0];
  return col === undefined ? '' : (sheet.rows[index]?.[Number(col)] ?? '').trim();
}

/**
 * A child's age as a row tells it with no birth date (an age column's cell, or an age fact Claude read): "7", "7.5",
 * "בן 7", "7 וחצי". Ages from 1 to 99; anything else is null.
 */
export function rowAge(sheet: SmartSheet, index: number, vertical: Vertical): number | null {
  for (const t of placeTexts(sheet, index, vertical, 'age')) {
    const age = readAge(t);
    if (age !== null) return age;
  }
  return null;
}

/** The first number in the text as an age (a half from "וחצי" or ".5"), within 1–99. */
export function readAge(text: string): number | null {
  const m = /(\d{1,2})(?:[.,](\d))?/.exec(text);
  if (!m) return null;
  const half = m[2] !== undefined ? Number(m[2]) / 10 : /וחצי/.test(text) ? 0.5 : 0;
  const age = Number(m[1]) + half;
  return age >= 1 && age < 100 ? age : null;
}

/**
 * An approximate birth date from an age on `today` (YYYY-MM-DD): the middle of the year the child could have been
 * born in, on the first of its month. A child of 7 on 2026-12-06 was born between 2018-12-07 and 2019-12-06: 2019-06-01.
 */
export function dobFromAge(age: number, today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const months = y * 12 + (m - 1) - Math.round(age * 12) - 6;
  return `${Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}-01`;
}

/** Every text a row gives for one place: its place columns' cells, then the facts Claude read for it. */
function placeTexts(
  sheet: SmartSheet,
  index: number,
  vertical: Vertical,
  place: ImportDestination,
): string[] {
  const row = sheet.rows[index] ?? [];
  const places = withElsewhere(
    elsewhereByRules(sheet.headers, sheet.mapping, vertical),
    sheet.aiElsewhere,
    sheet.mapping,
    vertical,
  );
  const texts = Object.entries(places)
    .filter(([, p]) => p === place)
    .map(([col]) => (row[Number(col)] ?? '').trim())
    .filter(Boolean);
  for (const f of sheet.rowFacts?.[String(index)] ?? [])
    if (f.place === place && !texts.includes(f.text)) texts.push(f.text);
  return texts;
}

export interface RowPlan {
  /** The plan's words without the price ("שנתי", "פעמיים בשבוע"); null when the file gave only a price. */
  label: string | null;
  /** A price written with it or in its own column, in agorot. */
  amountAgorot: number | null;
}

const PRICE = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s*(?:₪|ש"ח|ש״ח|שח|nis|ils)?/i;

/**
 * The subscription a row tells (a price-plan column, or such a fact): its words, and a price (100 shekels or more, or 10 or more with ₪ or ש"ח)
 * written in it or in another price-plan cell. Null when the row tells none.
 */
export function rowPlan(sheet: SmartSheet, index: number, vertical: Vertical): RowPlan | null {
  const texts = placeTexts(sheet, index, vertical, 'pricePlan');
  if (texts.length === 0) return null;
  let label: string | null = null;
  let amountAgorot: number | null = null;
  for (const t of texts) {
    const m = PRICE.exec(t);
    const shekels = m ? Number((m[1] as string).replace(/,/g, '')) : 0;
    const marked = m !== null && /(₪|ש"ח|ש״ח|שח|nis|ils)\s*$/i.test(m[0]);
    if (m && (shekels >= 100 || (marked && shekels >= 10))) {
      amountAgorot ??= Math.round(Number(m[0].replace(/[^\d.]/g, '')) * 100);
      const rest = t.replace(m[0], '').replace(/\s+/g, ' ').trim();
      if (rest) label ??= rest;
    } else label ??= t;
  }
  return { label, amountAgorot };
}

const PAID_YES = /^(כן|v|✓|✔|x|שולם|שילם|שילמה|שילמו|paid|yes|true|1)$/i;

/** Whether the row marks this month or the registration as paid (a payment-status cell or fact that says yes). */
export function rowPaid(sheet: SmartSheet, index: number, vertical: Vertical): boolean {
  return placeTexts(sheet, index, vertical, 'paymentStatus').some((t) => PAID_YES.test(t.trim()));
}
