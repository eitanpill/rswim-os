/**
 * The shape of a sheet as people really keep it, for the smart import: a title above the header row, a list with no
 * header row at all (a copy of form answers), and a roster laid out in sections, where a row like "קבוצת מתחילים |
 * 16:20" or "סוג מנוי | יום שני" opens the children listed under it and the numbered empty seats between them. Here
 * the raw rows become one table: the header row found by its words, section rows read into a group column for the
 * rows under them, empty seats left out, and each row's number in the sheet kept for the owner. Nothing here touches
 * the database.
 */
import { IMPORT_FIELDS, IMPORT_KINDS, toE164IL } from '@rswim/contracts';
import { headerScore, readEmail } from './policies';
import { readGroupText } from './setup-policies';

export interface ShapedSheet {
  headers: string[];
  rows: string[][];
  /** Each row's number in the sheet (from 1), for issues the owner looks up there. */
  rowNumbers: number[];
  /** The row the headers came from (from 1); null when the sheet has none and the columns are #1, #2, … */
  headerRow: number | null;
  /** How many section rows were read into the group column. */
  sections: number;
}

/** The header of the column the sections fill (an exact synonym of the families' group field). */
export const SECTION_GROUP_HEADER = 'קבוצה';

/** Rows above the data where a header row may stand (a title, a date, a blank line above it). */
const HEADER_SCAN_ROWS = 10;

const NO_KNOWN = { venues: [], levels: [], staff: [], groups: [] } as const;

/** A cell holding a phone or an email: such a row is a person, never a header or a section. */
export function isContact(cell: string): boolean {
  if (!cell) return false;
  if (readEmail(cell)) return true;
  return /^[\d\s()+-]{9,}$/.test(cell) && toE164IL(cell) !== null;
}

/** True, false and the like are a tick box, not words. */
const TICK = /^(true|false|v|x|✓|✔)$/i;

/** A cell with words in it (a name, a remark), not only digits, a time or a tick. */
function hasWords(cell: string): boolean {
  return /\p{L}/u.test(cell) && !TICK.test(cell);
}

/** How much a row reads like a header: an exact field name counts 1, a field name inside a longer header ½. */
export function headerRowScore(row: readonly string[]): number {
  let score = 0;
  for (const cell of row) {
    if (!cell) continue;
    let best = 0;
    for (const kind of IMPORT_KINDS) {
      for (const field of IMPORT_FIELDS[kind])
        best = Math.max(best, headerScore(kind, cell, field));
    }
    score += best >= 1000 ? 1 : best > 0 ? 0.5 : 0;
  }
  return score;
}

/**
 * The header row among the first rows: the one that reads most like a header (a title above it is skipped), else the
 * first row unless it is already a person (then the sheet has no header row: null).
 */
export function findHeaderRow(rows: readonly (readonly string[])[]): number | null {
  let best = -1;
  let bestScore = 0;
  rows.slice(0, HEADER_SCAN_ROWS).forEach((row, i) => {
    if (row.some(isContact)) return;
    const score = headerRowScore(row);
    if (score > bestScore) [best, bestScore] = [i, score];
  });
  if (bestScore >= 1.5) return best;
  return (rows[0] ?? []).some(isContact) ? null : 0;
}

/** What a section row says: a day, an hour and a name, each when it is there. */
interface SectionRead {
  day: string | null;
  time: string | null;
  name: string | null;
}

/**
 * A row that opens a section, or null when the row is data: no phone or email, at most three cells, and a day or an
 * hour in one of them; once a sheet has sections, a row of one or two cells of words opens one too ("שיעור פרטי").
 * Cells that repeat the header ("סוג מנוי") say nothing.
 */
export function readSectionRow(
  row: readonly string[],
  headers: readonly string[],
  inSections: boolean,
): SectionRead | null {
  const filled = row.map((c, i) => [c, i] as const).filter(([c]) => c);
  if (filled.length === 0 || filled.length > 3 || filled.some(([c]) => isContact(c))) return null;
  const read: SectionRead = { day: null, time: null, name: null };
  const names: string[] = [];
  for (const [cell, i] of filled) {
    if (cell === headers[i]) continue;
    const r = readGroupText(cell, NO_KNOWN);
    const onlyTime = r.startsAt !== null && !hasWords(cell);
    if (r.weekday !== null && !read.day && !r.venueName) read.day = cell;
    else if (onlyTime && !read.time) read.time = r.startsAt;
    else if (hasWords(cell)) names.push(cell);
  }
  read.name = names.join(' ') || null;
  const timed = read.day !== null || read.time !== null;
  if (!timed && !(inSections && filled.length <= 2 && read.name)) return null;
  return read;
}

/**
 * Raw rows into the smart import's table (see the file's comment). Fully empty rows and rows with neither words nor a
 * phone or email (an empty numbered seat, a row of ticks) are left out. Returns null when nothing is left.
 */
export function shapeSheet(raw: readonly (readonly string[])[]): ShapedSheet | null {
  const all = raw.map((r, i) => ({ cells: Array.from(r, (c) => (c ?? '').trim()), n: i + 1 }));
  const rows = all.filter((r) => r.cells.some(Boolean));
  if (rows.length === 0) return null;
  const at = findHeaderRow(rows.map((r) => r.cells));
  const header = at === null ? null : (rows[at] as (typeof rows)[number]);
  const body = at === null ? rows : rows.slice(at + 1);

  // A day in the header ("יום ראשון" over the seats' column) is the day of the first sections.
  let day: string | null = null;
  for (const cell of header?.cells ?? []) {
    if (cell && readGroupText(cell, NO_KNOWN).weekday !== null) {
      day = cell;
      break;
    }
  }
  let time: string | null = null;
  let name: string | null = null;
  let sections = 0;
  const kept: { cells: string[]; n: number; group: string | null }[] = [];
  const headerCells = header?.cells ?? [];
  for (const r of body) {
    const section = readSectionRow(r.cells, headerCells, sections > 0);
    if (section) {
      sections++;
      if (section.day && !section.time && !section.name) {
        // A new day ("סוג מנוי | יום שני") starts its own sections.
        [day, time, name] = [section.day, null, null];
      } else {
        day = section.day ?? day;
        [time, name] = [section.time, section.name];
      }
      continue;
    }
    // An empty seat (a number, a tick) is no one; a phone with no name is someone the owner should see.
    if (!r.cells.some((c) => hasWords(c) || isContact(c))) continue;
    const group = time || name ? [day, time, name].filter(Boolean).join(' ') : null;
    kept.push({ cells: r.cells, n: r.n, group });
  }
  if (kept.length === 0) return null;

  const grouped = kept.some((r) => r.group);
  const width = Math.max(
    ...[headerCells, ...kept.map((r) => r.cells)].map((c) => {
      let w = c.length;
      while (w > 0 && !c[w - 1]) w--;
      return w;
    }),
  );
  const headers = Array.from({ length: width }, (_, i) => headerCells[i] || `#${i + 1}`);
  if (grouped) headers.push(SECTION_GROUP_HEADER);
  return {
    headers,
    rows: kept.map((r) => {
      const cells = Array.from({ length: width }, (_, i) => r.cells[i] ?? '');
      return grouped ? [...cells, r.group ?? ''] : cells;
    }),
    rowNumbers: kept.map((r) => r.n),
    headerRow: header ? header.n : null,
    sections,
  };
}
