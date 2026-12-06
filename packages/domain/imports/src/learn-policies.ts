/**
 * The import brain learns from the owner's corrections (stage ב׳ 5). A sheet she corrected and saved teaches two
 * things: what a sheet with those columns holds, and which field each of its headers is. The next upload is read the
 * same way before the rules' guess or Claude's can say otherwise, and the review screen says which columns were read
 * from what she taught.
 */
import {
  IMPORT_FIELDS,
  normalizeHeader,
  type ImportKind,
  type ImportMapping,
  type SmartSheetKind,
} from '@rswim/contracts';
import { correctSheet, type SmartSheet } from './smart-policies';

/** What a saved import kept of a sheet (its rows are dropped). */
export type TaughtSheet = Pick<SmartSheet, 'headers' | 'kind' | 'mapping' | 'by'>;

export interface Learned {
  /** What a sheet with these columns holds, by the columns' signature (`columnsKey`). */
  sheets: Map<string, SmartSheetKind>;
  /** Each kind's headers (normalized) and the field the owner gave them ('' = nothing the system keeps). */
  columns: Map<ImportKind, Map<string, string>>;
  /** What other schools taught alike (stage ב׳ 5b): only where this school taught nothing for the header. */
  shared?: Map<ImportKind, Map<string, string>>;
}

/** One header a school taught: shared with the platform (headers and field names only, never a row). */
export interface HeaderLesson {
  kind: ImportKind;
  header: string;
  field: string;
}

/** A header worth sharing: words only, short (a number, a date, an hour or a lone letter could be one school's). */
function shareable(header: string): boolean {
  return header.length >= 2 && header.length <= 60 && !/\d/.test(header);
}

/**
 * What a school's saved corrections can teach other schools: each header she gave a field, by kind, newest first
 * (the same header once per kind). Headers only: no row, no sheet or file name.
 */
export function lessonsFrom(sheets: readonly TaughtSheet[]): HeaderLesson[] {
  const seen = new Set<string>();
  const out: HeaderLesson[] = [];
  for (const s of sheets) {
    if (s.by !== 'owner' || s.kind === 'skip') continue;
    const known = new Set<string>(IMPORT_FIELDS[s.kind]);
    for (const [i, header] of s.headers.entries()) {
      const h = normalizeHeader(header);
      const field = s.mapping[String(i)] ?? '';
      const key = `${s.kind}|${h}`;
      if (!field || !known.has(field) || !shareable(h) || seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: s.kind, header: h, field });
    }
  }
  return out;
}

/** Adds what other schools taught alike (fields this kind does not have are left out). */
export function withShared(learned: Learned, lessons: readonly HeaderLesson[]): Learned {
  const shared = new Map<ImportKind, Map<string, string>>();
  for (const l of lessons) {
    if (!(IMPORT_FIELDS[l.kind] as readonly string[] | undefined)?.includes(l.field)) continue;
    const of = shared.get(l.kind) ?? new Map<string, string>();
    of.set(normalizeHeader(l.header), l.field);
    shared.set(l.kind, of);
  }
  return { ...learned, shared };
}

/** The same columns in any order: the sheet's signature. */
export function columnsKey(headers: readonly string[]): string {
  return [...new Set(headers.map(normalizeHeader).filter(Boolean))].sort().join('|');
}

/**
 * What the owner's saved corrections teach, newest first (a newer correction of the same header or the same columns
 * wins). Only the sheets she corrected count: what the rules or Claude read and she let stand teaches nothing new.
 */
export function learnFrom(sheets: readonly TaughtSheet[]): Learned {
  const learned: Learned = { sheets: new Map(), columns: new Map() };
  for (const s of sheets) {
    if (s.by !== 'owner') continue;
    const key = columnsKey(s.headers);
    if (key && !learned.sheets.has(key)) learned.sheets.set(key, s.kind);
    if (s.kind === 'skip') continue;
    const known = new Set<string>(IMPORT_FIELDS[s.kind]);
    const of = learned.columns.get(s.kind) ?? new Map<string, string>();
    s.headers.forEach((header, i) => {
      const h = normalizeHeader(header);
      const field = s.mapping[String(i)] ?? '';
      if (!h || of.has(h) || (field && !known.has(field))) return;
      of.set(h, field);
    });
    learned.columns.set(s.kind, of);
  }
  return learned;
}

/**
 * Reads a sheet the way the owner taught: the kind she gave the same columns (its columns guessed afresh for that
 * kind), then the field she gave each header for the kind (each field once: what she taught wins over a guess for the
 * same field), and where she taught nothing for a header, what other schools taught alike. `taught` says what came
 * from her (and `taught.others` what came from other schools); a sheet she taught nothing about is as it was.
 */
export function applyLearned(
  sheet: SmartSheet,
  learned: Learned,
  kinds: readonly ImportKind[],
): SmartSheet {
  const known = learned.sheets.get(columnsKey(sheet.headers));
  const kindTaught =
    known !== undefined && known !== sheet.kind && (known === 'skip' || kinds.includes(known));
  const base = kindTaught ? { ...correctSheet(sheet, known, null), by: sheet.by } : sheet;
  const columns = base.kind === 'skip' ? undefined : learned.columns.get(base.kind);
  const others = base.kind === 'skip' ? undefined : learned.shared?.get(base.kind);
  const set = new Map<number, string>();
  const fromOthers = new Set<number>();
  base.headers.forEach((header, i) => {
    const h = normalizeHeader(header);
    const own = columns?.get(h);
    const field = own ?? others?.get(h);
    if (field === undefined || field === (base.mapping[String(i)] ?? '')) return;
    set.set(i, field);
    if (own === undefined) fromOthers.add(i);
  });
  if (!kindTaught && set.size === 0) return sheet;
  const fields = new Set([...set.values()].filter(Boolean));
  const mapping: Record<string, string> = {};
  base.headers.forEach((_, i) => {
    const was = base.mapping[String(i)] ?? '';
    mapping[String(i)] = set.get(i) ?? (fields.has(was) ? '' : was);
  });
  return {
    ...base,
    mapping: mapping as ImportMapping,
    taught: {
      kind: kindTaught,
      headers: [...set.keys()].map((i) => base.headers[i] as string),
      ...(fromOthers.size ? { others: [...fromOthers].map((i) => base.headers[i] as string) } : {}),
    },
  };
}
