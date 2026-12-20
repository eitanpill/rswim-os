/**
 * Importing a file (SaaS stage 5), the pure part: which column is which field, how a cell is read (dates, money,
 * gender, levels), and what each row will become, with every problem found before anything is saved. Nothing here
 * touches the database: the services hand in what already exists (phones, levels, groups).
 */
import {
  HEADER_SYNONYMS,
  IMPORT_FIELDS,
  normalizeHeader,
  toE164IL,
  type EmploymentType,
  type ImportField,
  type ImportKind,
  type ImportMapping,
} from '@rswim/contracts';
import { planMandates, type PlannedMandate } from './mandate-policies';

// ─── Column mapping ─────────────────────────────────────────────────────────

/**
 * How strongly a header points at a field: 1000 for an exact synonym, else the length of the longest synonym of 3
 * letters or more that it contains, else 0.
 */
export function headerScore(kind: ImportKind, header: string, field: ImportField): number {
  const h = normalizeHeader(header);
  if (!h) return 0;
  let best = 0;
  for (const raw of HEADER_SYNONYMS[kind][field] ?? []) {
    const s = normalizeHeader(raw);
    if (s === h) return 1000;
    if (s.length >= 3 && h.includes(s)) best = Math.max(best, s.length);
  }
  return best;
}

/** The likeliest field for each column: the strongest matches first, each field and each column used once. */
export function guessMapping(kind: ImportKind, headers: readonly string[]): ImportMapping {
  const pairs: { col: number; field: ImportField; score: number }[] = [];
  headers.forEach((header, col) => {
    for (const field of IMPORT_FIELDS[kind]) {
      const score = headerScore(kind, header, field);
      if (score > 0) pairs.push({ col, field, score });
    }
  });
  pairs.sort((a, b) => b.score - a.score || a.col - b.col);
  const mapping: ImportMapping = Object.fromEntries(headers.map((_, i) => [String(i), '']));
  const used = new Set<ImportField>();
  const taken = new Set<number>();
  for (const p of pairs) {
    if (used.has(p.field) || taken.has(p.col)) continue;
    mapping[String(p.col)] = p.field;
    used.add(p.field);
    taken.add(p.col);
  }
  return mapping;
}

/** Keeps a mapping to known fields of the kind and to columns that exist, each field once (the first column wins). */
export function cleanMapping(
  kind: ImportKind,
  columns: number,
  raw: Record<string, string>,
): ImportMapping {
  const known = new Set<string>(IMPORT_FIELDS[kind]);
  const used = new Set<string>();
  const out: ImportMapping = {};
  for (let i = 0; i < columns; i++) {
    const f = raw[String(i)] ?? '';
    if (known.has(f) && !used.has(f)) {
      out[String(i)] = f as ImportField;
      used.add(f);
    } else {
      out[String(i)] = '';
    }
  }
  return out;
}

/** Fills only the columns the rules left empty with a suggestion (Claude's), never overriding a rule's match. */
export function mergeSuggestion(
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

// ─── Reading cells ──────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');

function isoDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * A date as Israelis write it (day first: 5/3/2018, 05.03.18), ISO (2018-03-05), or an Excel day number (43164).
 * Two-digit years up to 30 are 20xx, the rest 19xx. Anything else is null.
 */
export function parseDate(value: string): string | null {
  const v = value.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(v);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(v);
  if (m) {
    let y = Number(m[3]);
    if ((m[3] as string).length === 2) y += y <= 30 ? 2000 : 1900;
    return isoDate(y, Number(m[2]), Number(m[1]));
  }
  if (/^\d{4,5}$/.test(v)) {
    const serial = Number(v);
    // Excel's day 1 is 1900-01-01, counting the 1900 leap day that never was.
    if (serial < 367 || serial > 80000) return null;
    return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}

/** Shekels as written ("₪1,250.50", "-200", "(200)", "200-", "300 ש"ח") into agorot; blank is 0, junk is null. */
export function parseMoney(value: string): number | null {
  let v = value.replace(/[₪\s,]|ש"ח|ש״ח|nis|ils/gi, '');
  if (v === '') return 0;
  let sign = 1;
  if (/^\(.*\)$/.test(v)) {
    sign = -1;
    v = v.slice(1, -1);
  } else if (v.endsWith('-')) {
    sign = -1;
    v = v.slice(0, -1);
  }
  if (!/^-?\d+(\.\d{1,2})?$/.test(v)) return null;
  return sign * Math.round(Number(v) * 100);
}

const FEMALE = new Set(['נ', 'נקבה', 'בת', 'אישה', 'f', 'female', 'woman', 'girl']);
const MALE = new Set(['ז', 'זכר', 'בן', 'גבר', 'm', 'male', 'man', 'boy']);

/** female | male from the usual Hebrew and English words; null when blank or unclear. */
export function parseGender(value: string): 'female' | 'male' | null {
  const v = normalizeHeader(value);
  if (FEMALE.has(v)) return 'female';
  if (MALE.has(v)) return 'male';
  return null;
}

/** First word is the first name, the rest the last name ("דנה בר לב" → דנה / בר לב). */
export function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? '', last: parts.slice(1).join(' ') };
}

/** A freediving certification level 0..5 from "2", "AIDA 2", "כוכב 3", "Wave 1"; null when there is no such digit. */
export function parseDiveLevel(value: string): number | null {
  const m = /(?:^|\D)([0-5])(?:\D|$)/.exec(value.trim());
  return m ? Number(m[1]) : null;
}

/** Employment as written: שכיר → employee, עוסק מורשה → licensed, עצמאי / פטור → exempt; blank or unknown → employee. */
export function parseEmployment(value: string): EmploymentType {
  const v = normalizeHeader(value);
  if (v.includes('מורשה') || v.includes('licensed')) return 'freelancer_licensed';
  if (
    v.includes('פטור') ||
    v.includes('עצמאי') ||
    v.includes('freelance') ||
    v.includes('exempt')
  ) {
    return 'freelancer_exempt';
  }
  return 'employee';
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** An email address, lowercased; null when it is not one. */
export function readEmail(value: string): string | null {
  return EMAIL.test(value) ? value.toLowerCase() : null;
}

/** A date that is not later than `today` (a birth date in the future is a typo). */
function notAfter(date: string | null, today: string): string | null {
  return date && date <= today ? date : null;
}

// ─── Rows into records ──────────────────────────────────────────────────────

export type IssueCode =
  | 'missingName'
  | 'noContact'
  | 'badPhone'
  | 'badEmail'
  | 'badDate'
  | 'badGender'
  | 'badMoney'
  | 'badLevel'
  | 'unknownLevel'
  | 'unknownGroup'
  | 'exists'
  | 'duplicate'
  | 'parentNameMissing'
  | 'balanceSummed'
  /** The family is already in the system (same phone): its new children join it. */
  | 'linked'
  /** This child is already in that family. */
  | 'alreadyThere'
  /** A child already in the system is in another group in the sheet read again: moved there on saving. */
  | 'groupMoved'
  /** The move could not be made (the group is full or does not fit the child): the child stayed where it was. */
  | 'notMoved'
  /** A child already in the system is in other groups in the sheet read again, not one for one: the office looks. */
  | 'groupDiffers'
  /** A balance for a family already in the system is not recorded (the office checks it against what is there). */
  | 'balanceLinked'
  /** A row with no phone or email joined the family with the same parent name. */
  | 'mergedByName'
  /** Two families were one: one's second parent is the other's phone. */
  | 'mergedSecondParent'
  /** Two families had the same child (each parent with their own phone): one family, the second parent added. */
  | 'mergedByChild'
  /** Saved, but its group did not take the child (full, age, level): set by the service. */
  | 'notPlaced'
  | 'groupNotOpened'
  /** A standing order the processor no longer charges (cancelled, paused): not brought in. */
  | 'mandateEnded'
  | 'mandateNoPhone'
  /** No family has the standing order's phone, in the system or in this import. */
  | 'mandateNoFamily'
  /** A charge day that is not 1-28: the standing order comes in without it. */
  | 'badChargeDay'
  /** The same child as an earlier row of the family: its details fill in what the earlier row left blank. */
  | 'sameChild'
  /** The same child with another birth date (or level) on another row: the first stays, the other is shown. */
  | 'conflictDob'
  | 'conflictLevel'
  /** The same child in another group on another row: placed in both. */
  | 'secondGroup';

/** error: the row is left out; warning: the row comes in, without the value named. */
export interface Issue {
  /** 1-based, as in the file (the header is row 1, so data starts at 2). */
  row: number;
  code: IssueCode;
  severity: 'error' | 'warning';
  value?: string;
}

/** What already exists, read by the service. Keys are normalized (`normalizeHeader`) names. */
export interface ImportContext {
  phones: ReadonlySet<string>;
  levels: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
  today: string;
  /**
   * The smart import's linking (families only): families already in the system by each guardian's phone. With it, a
   * row whose phone is known joins that family instead of being refused, rows without a phone may join a family by
   * the parent's name, and two families are one when one's second parent is the other's phone.
   */
  families?: ReadonlyMap<string, ExistingFamily>;
  /** Merges the owner undid (`Merge.key`): those rows stay apart. */
  keepApart?: ReadonlySet<string>;
  /**
   * A sheet read again (stage ב׳ 4): a child already in the system whom the sheet places in one other group than the
   * one it is in moves there on saving (`PlannedFamily.moves`).
   */
  moves?: boolean;
  /** Standing orders only: the phones of the families the same import brings in. */
  newFamilyPhones?: ReadonlySet<string>;
}

export interface ExistingFamily {
  householdId: string;
  name: string;
  /** Its children's first names, normalized (`normalizeHeader`). */
  children: readonly string[];
  /** Each child's groups today, by normalized first name (for moves, see `ImportContext.moves`). */
  seats?: Readonly<Record<string, ChildSeats>>;
}

export interface ChildSeats {
  studentId: string;
  groups: readonly { id: string; name: string }[];
}

/** A child already in the system who moves from one group to another on saving (a sheet read again). */
export interface GroupMove {
  /** `move:<row>`: the owner can leave the child where it is (kept with the import's `keepApart`). */
  key: string;
  row: number;
  studentId: string;
  firstName: string;
  from: { groupId: string; groupName: string };
  to: { groupId: string; groupName: string };
  /** The owner said the child stays where it is. */
  off?: boolean;
}

/** A joining the plan made by itself, shown to the owner with its reason and a way to undo it. */
export interface Merge {
  /** Stable for the same file: `name:<row>`, `p2:<row>` or `child:<row>` (rows of the plan's table). */
  key: string;
  row: number;
  why: 'name' | 'secondParent' | 'child';
  /** The family it joined. */
  into: string;
}

export interface PlannedChild {
  row: number;
  firstName: string;
  lastName: string;
  dob: string | null;
  /** The birth date is approximate, from an age in the file (the smart import). */
  dobFromAge?: boolean;
  gender: 'female' | 'male' | null;
  levelId: string | null;
  groupId: string | null;
  groupName: string | null;
  /** The waiting list on saving (the smart import: no group, and days or a place asked for). */
  waitlist?: { weekdays: number[]; note: string };
  /** More rows that were the same child (same family, same first name); their details filled in what was missing. */
  moreRows?: number[];
  /** More groups the same child is in (another row placed it in another group: twice a week). */
  alsoGroups?: { groupId: string; groupName: string }[];
}

export interface PlannedFamily {
  /** Set when the rows join a family that is already in the system. */
  householdId?: string | null;
  rows: number[];
  displayName: string;
  parent: { firstName: string; lastName: string; phone: string | null; email: string | null };
  parent2: { firstName: string; lastName: string; phone: string | null } | null;
  children: PlannedChild[];
  balanceAgorot: number;
  notes: string | null;
  /** Children already in the family who move to another group (a sheet read again). */
  moves?: GroupMove[];
  /** Children already in the family, in no group today, whom the file places in a group (`GroupJoin`). */
  joins?: GroupJoin[];
}

/**
 * A child already in the system (brought in before, from GHL say) whom a first file places in a group, while it is in
 * no group today: it takes that seat on saving. A child already in another group is only reported (`groupDiffers`).
 */
export interface GroupJoin {
  row: number;
  studentId: string;
  firstName: string;
  groupId: string;
  groupName: string;
}

export interface PlannedPerson {
  row: number;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  dob: string | null;
  gender: 'female' | 'male' | null;
  certLevel: number;
  certAgency: string | null;
  certNumber: string | null;
  city: string | null;
  emergencyName: string | null;
  emergencyPhone: string | null;
  employmentType: EmploymentType;
  startDate: string | null;
  notes: string | null;
}

export interface ImportPlan {
  kind: ImportKind;
  families: PlannedFamily[];
  people: PlannedPerson[];
  /** Standing orders already at the processor (kind mandates). */
  mandates: PlannedMandate[];
  issues: Issue[];
  /** Data rows (blank ones are not counted), rows that will come in, rows left out. */
  rows: number;
  ready: number;
  skipped: number;
  /** Records to create: families, divers or team members; and children for families. */
  records: number;
  children: number;
  balanceAgorot: number;
  /** Families that join one already in the system, and joinings the plan made by itself (families only). */
  linked: number;
  merges: Merge[];
}

type Cells = Partial<Record<ImportField, string>>;

function cellsOf(row: readonly string[], mapping: ImportMapping): Cells {
  const out: Cells = {};
  for (const [col, field] of Object.entries(mapping)) {
    if (!field) continue;
    const v = (row[Number(col)] ?? '').trim();
    if (v) out[field] = v;
  }
  return out;
}

function nameOf(c: Cells, full: ImportField, first: ImportField, last: ImportField) {
  const split = splitName(c[full] ?? '');
  return { first: c[first] ?? split.first, last: c[last] ?? split.last };
}

/** Reads one optional cell; a value that does not parse is dropped with a warning. */
function readOptional<T>(
  raw: string | undefined,
  parse: (v: string) => T | null,
  issue: (code: IssueCode, value: string) => void,
  code: IssueCode,
): T | null {
  if (raw === undefined) return null;
  const v = parse(raw);
  if (v === null) issue(code, raw);
  return v;
}

/** A name's words, normalized and in order, so "כהן משה" and "משה כהן" are the same parent. */
export function nameKey(first: string, last: string): string {
  return normalizeHeader(`${first} ${last}`).split(' ').filter(Boolean).sort().join(' ');
}

type Family = PlannedFamily & {
  balances: number[];
  known: Set<string>;
  /** The family's children today and their groups (a family already in the system). */
  seats?: Readonly<Record<string, ChildSeats>>;
  /** The groups the sheet names for children already in it, by normalized first name. */
  sheetGroups?: Map<string, { row: number; name: string; groupId: string; groupName: string }[]>;
};

/**
 * Families file: one row per child (or per family), siblings found by the parent's phone, email or name. With the
 * smart import's linking (`ctx.families`) a known phone joins its family, and the plan joins rows and families that
 * are clearly one (see `ImportContext`), each joining listed in `merges` for the owner to undo.
 */
/**
 * The same child seen again (another row, or another family that turned out to be this one): what `other` knows fills
 * what `same` left blank. A different birth date or level keeps the first and is reported; another group is a second
 * seat (a child who swims twice a week).
 */
function absorbChild(
  same: PlannedChild,
  other: PlannedChild,
  warn: (code: IssueCode, value: string) => void,
  levelText: string,
): void {
  same.moreRows = [...(same.moreRows ?? []), other.row, ...(other.moreRows ?? [])];
  if (other.dob && same.dob && other.dob !== same.dob) warn('conflictDob', other.dob);
  else same.dob ??= other.dob;
  if (other.levelId && same.levelId && other.levelId !== same.levelId) {
    warn('conflictLevel', levelText);
  } else same.levelId ??= other.levelId;
  same.gender ??= other.gender;
  const seats = [
    ...(other.groupId ? [{ groupId: other.groupId, groupName: other.groupName as string }] : []),
    ...(other.alsoGroups ?? []),
  ];
  for (const seat of seats) {
    if (!same.groupId) {
      same.groupId = seat.groupId;
      same.groupName = seat.groupName;
    } else if (
      seat.groupId !== same.groupId &&
      !same.alsoGroups?.some((g) => g.groupId === seat.groupId)
    ) {
      warn('secondGroup', seat.groupName);
      same.alsoGroups = [...(same.alsoGroups ?? []), seat];
    }
  }
}

/**
 * The same child in two families: first and last name alike, and the same birth date or the same group (a name alone
 * is not enough: a school can have two children of that name).
 */
function sameChild(a: PlannedChild, b: PlannedChild): boolean {
  return (
    nameKey(a.firstName, a.lastName) === nameKey(b.firstName, b.lastName) &&
    ((a.dob !== null && a.dob === b.dob) || (a.groupId !== null && a.groupId === b.groupId))
  );
}

function planFamilies(
  rows: readonly (readonly string[])[],
  mapping: ImportMapping,
  ctx: ImportContext,
  issues: Issue[],
) {
  const link = ctx.families;
  const apart = ctx.keepApart ?? new Set<string>();
  const families: Family[] = [];
  const byKey = new Map<string, Family>();
  const merges: Merge[] = [];
  const byName: { n: number; c: Cells; key: string; child: { first: string; last: string } }[] = [];
  let dataRows = 0;
  let skipped = 0;
  const warnAt = (n: number) => (code: IssueCode, value: string) =>
    issues.push({ row: n, code, severity: 'warning', value });

  const addRow = (fam: Family, n: number, c: Cells, childName: { first: string; last: string }) => {
    const warn = warnAt(n);
    fam.rows.push(n);
    if (c.notes) fam.notes = fam.notes ? `${fam.notes}\n${c.notes}` : c.notes;
    const balance = readOptional(c.balance, parseMoney, warn, 'badMoney');
    if (balance && fam.householdId) warn('balanceLinked', c.balance as string);
    else if (balance) fam.balances.push(balance);
    if (!childName.first) return;
    const first = normalizeHeader(childName.first);
    if (fam.known.has(first)) {
      const group = c.group ? ctx.groups.get(normalizeHeader(c.group)) : undefined;
      // A first file that names a group the school does not have yet: open it for this child too (`joins`).
      if (c.group && !group && !ctx.moves) warn('unknownGroup', c.group);
      if (group) {
        fam.sheetGroups ??= new Map();
        const seen = fam.sheetGroups.get(first) ?? [];
        seen.push({ row: n, name: childName.first, groupId: group, groupName: c.group as string });
        fam.sheetGroups.set(first, seen);
      }
      return warn('alreadyThere', childName.first);
    }
    const dob = readOptional(c.childDob, (v) => notAfter(parseDate(v), ctx.today), warn, 'badDate');
    const level = c.level ? ctx.levels.get(normalizeHeader(c.level)) : undefined;
    if (c.level && !level) warn('unknownLevel', c.level);
    const group = c.group ? ctx.groups.get(normalizeHeader(c.group)) : undefined;
    if (c.group && !group) warn('unknownGroup', c.group);
    const gender = readOptional(c.childGender, parseGender, warn, 'badGender');
    const child: PlannedChild = {
      row: n,
      firstName: childName.first,
      lastName: childName.last || fam.parent.lastName,
      dob,
      gender,
      levelId: level ?? null,
      groupId: group ?? null,
      groupName: group ? (c.group as string) : null,
    };
    const same = fam.children.find((k) => normalizeHeader(k.firstName) === first);
    if (!same) return void fam.children.push(child);
    // One child, many rows (a roster, a sign-up form, a second group): each row adds what the others left blank.
    warn('sameChild', childName.first);
    absorbChild(same, child, warn, c.level as string);
  };

  // A family that joins another brings its children: the same child is one child.
  const takeChildren = (into: Family, from: Family) => {
    for (const child of from.children) {
      const first = normalizeHeader(child.firstName);
      const same = into.children.find((k) => normalizeHeader(k.firstName) === first);
      // Another level is named by the child: the other family's row has the level's own words.
      if (same) absorbChild(same, child, warnAt(child.row), child.firstName);
      else into.children.push(child);
    }
  };

  rows.forEach((row, i) => {
    const n = i + 2;
    const c = cellsOf(row, mapping);
    if (Object.keys(c).length === 0) return;
    dataRows++;
    const errors: IssueCode[] = [];
    const warn = warnAt(n);
    const parentName = nameOf(c, 'parentFullName', 'parentFirstName', 'parentLastName');
    const childName = nameOf(c, 'childFullName', 'childFirstName', 'childLastName');
    if (!parentName.first && !parentName.last && !childName.first) errors.push('missingName');
    const phone = c.phone ? toE164IL(c.phone) : null;
    const email = readOptional(c.email, readEmail, warn, 'badEmail');
    const parentKey =
      parentName.first && parentName.last ? nameKey(parentName.first, parentName.last) : '';
    if (c.phone && !phone) {
      // A wrong phone is only a warning when the family can still be reached by email.
      if (email) warn('badPhone', c.phone);
      else errors.push('badPhone');
    } else if (!phone && !email) {
      if (link && parentKey && errors.length === 0 && !apart.has(`name:${n}`)) {
        // Decided after every row is read: it may join the family with the same parent name.
        byName.push({ n, c, key: parentKey, child: childName });
        return;
      }
      errors.push('noContact');
    }
    const existing = phone && ctx.phones.has(phone) ? link?.get(phone) : undefined;
    if (phone && ctx.phones.has(phone) && !existing) errors.push('exists');
    if (errors.length) {
      skipped++;
      for (const code of errors) {
        issues.push({
          row: n,
          code,
          severity: 'error',
          value: code === 'badPhone' ? c.phone : undefined,
        });
      }
      return;
    }
    const key = existing ? `h:${existing.householdId}` : ((phone ?? email) as string);
    let fam = byKey.get(key);
    if (!fam) {
      if (existing) {
        warn('linked', existing.name);
      } else if (!parentName.first) {
        warn('parentNameMissing', childName.first);
      }
      const lastName = parentName.last || childName.last;
      const p2 = splitName(c.parent2FullName ?? '');
      const p2Phone = readOptional(c.parent2Phone, toE164IL, warn, 'badPhone');
      fam = {
        householdId: existing?.householdId ?? null,
        rows: [],
        displayName: existing?.name ?? (lastName || parentName.first),
        parent: { firstName: parentName.first, lastName, phone, email },
        parent2:
          !existing && (p2.first || p2Phone)
            ? { firstName: p2.first, lastName: p2.last || lastName, phone: p2Phone }
            : null,
        children: [],
        balanceAgorot: 0,
        balances: [],
        known: new Set(existing?.children ?? []),
        seats: existing?.seats,
        notes: null,
      };
      byKey.set(key, fam);
      families.push(fam);
    }
    addRow(fam, n, c, childName);
  });

  if (link) {
    // Two families are one when one's second parent is the other's phone (each parent listed on their own row).
    for (const fam of [...families]) {
      const other = fam.parent2?.phone ? byKey.get(fam.parent2.phone) : undefined;
      if (!other || other === fam || !families.includes(fam) || !families.includes(other)) continue;
      // Linked families list no second parent, so both are new; the one naming the second parent takes the other in.
      const [into, from] = [fam, other];
      const key = `p2:${from.rows[0]}`;
      if (apart.has(key)) continue;
      families.splice(families.indexOf(from), 1);
      into.rows.push(...from.rows);
      into.balances.push(...from.balances);
      const p2 = into.parent2 as NonNullable<Family['parent2']>;
      if (!p2.firstName) {
        into.parent2 = { ...p2, firstName: from.parent.firstName, lastName: from.parent.lastName };
      }
      if (from.notes) into.notes = into.notes ? `${into.notes}\n${from.notes}` : from.notes;
      takeChildren(into, from);
      const row = from.rows[0] as number;
      merges.push({ key, row, why: 'secondParent', into: into.displayName });
      issues.push({
        row,
        code: 'mergedSecondParent',
        severity: 'warning',
        value: into.displayName,
      });
    }
    // Rows without a phone or email join the one family with the same parent name, or are left out.
    for (const r of byName) {
      const matches = families.filter(
        (f) => !f.householdId && nameKey(f.parent.firstName, f.parent.lastName) === r.key,
      );
      const fam = matches.length === 1 ? matches[0] : undefined;
      if (!fam) {
        skipped++;
        issues.push({ row: r.n, code: 'noContact', severity: 'error' });
        continue;
      }
      merges.push({ key: `name:${r.n}`, row: r.n, why: 'name', into: fam.displayName });
      issues.push({ row: r.n, code: 'mergedByName', severity: 'warning', value: fam.displayName });
      addRow(fam, r.n, r.c, r.child);
    }
    // Two new families with the same child (its name, and its birth date or group) are one family whose
    // parents were each written with their own phone (a roster with the mother, a form with the father).
    for (const from of [...families]) {
      if (from.householdId) continue;
      const into = families.find(
        (f) =>
          !f.householdId &&
          families.indexOf(f) < families.indexOf(from) &&
          f.children.some((k) => from.children.some((o) => sameChild(k, o))) &&
          (!f.parent2 || f.parent2.phone === from.parent.phone),
      );
      const row = from.rows[0] as number;
      const key = `child:${row}`;
      if (!into || apart.has(key)) continue;
      families.splice(families.indexOf(from), 1);
      into.rows.push(...from.rows);
      into.balances.push(...from.balances);
      into.parent2 = {
        firstName: from.parent.firstName,
        lastName: from.parent.lastName,
        phone: from.parent.phone,
      };
      into.notes = [into.notes, from.notes].filter(Boolean).join('\n') || null;
      takeChildren(into, from);
      merges.push({ key, row, why: 'child', into: into.displayName });
      issues.push({ row, code: 'mergedByChild', severity: 'warning', value: into.displayName });
    }
  }

  for (const fam of families) {
    if (ctx.moves) planMoves(fam, apart, issues);
    else planJoins(fam, issues);
    const distinct = [...new Set(fam.balances)];
    fam.balanceAgorot = distinct.reduce((a, b) => a + b, 0);
    if (distinct.length > 1) {
      issues.push({ row: fam.rows[0] as number, code: 'balanceSummed', severity: 'warning' });
    }
    delete (fam as Partial<Family>).balances;
    delete (fam as Partial<Family>).known;
    delete (fam as Partial<Family>).seats;
    delete (fam as Partial<Family>).sheetGroups;
  }
  return { families: families as PlannedFamily[], dataRows, skipped, merges };
}

/**
 * A sheet read again: a child already in the family whom the sheet places in one group, while it is in one other
 * group today, moves there. Any other difference (two groups in the sheet, none today) is shown, not acted on.
 */
function planMoves(fam: Family, apart: ReadonlySet<string>, issues: Issue[]) {
  for (const [first, seen] of fam.sheetGroups ?? []) {
    const seat = fam.seats?.[first];
    if (!seat) continue;
    const sheet = [...new Map(seen.map((g) => [g.groupId, g])).values()];
    const now = seat.groups;
    if (sheet.length === now.length && sheet.every((g) => now.some((o) => o.id === g.groupId))) {
      continue;
    }
    const at = seen[0] as (typeof seen)[number];
    const [to] = sheet;
    const [from] = now;
    if (sheet.length !== 1 || now.length !== 1 || !to || !from) {
      issues.push({ row: at.row, code: 'groupDiffers', severity: 'warning', value: at.name });
      continue;
    }
    const key = `move:${at.row}`;
    const off = apart.has(key);
    (fam.moves ??= []).push({
      ...(off ? { off } : {}),
      key,
      row: at.row,
      studentId: seat.studentId,
      firstName: at.name,
      from: { groupId: from.id, groupName: from.name },
      to: { groupId: to.groupId, groupName: to.groupName },
    });
    if (!off) issues.push({ row: at.row, code: 'groupMoved', severity: 'warning', value: at.name });
  }
}

/** A first file: a child already in the family and in no group today joins the groups the file names for it. */
function planJoins(fam: Family, issues: Issue[]) {
  for (const [first, seen] of fam.sheetGroups ?? []) {
    const seat = fam.seats?.[first];
    if (!seat) continue;
    const sheet = [...new Map(seen.map((g) => [g.groupId, g])).values()];
    const now = seat.groups;
    if (sheet.every((g) => now.some((o) => o.id === g.groupId))) continue;
    if (now.length > 0) {
      const at = seen[0] as (typeof seen)[number];
      issues.push({ row: at.row, code: 'groupDiffers', severity: 'warning', value: at.name });
      continue;
    }
    for (const g of sheet) {
      (fam.joins ??= []).push({
        row: g.row,
        studentId: seat.studentId,
        firstName: g.name,
        groupId: g.groupId,
        groupName: g.groupName,
      });
    }
  }
}

/** Divers or staff: one row per person, matched on their own phone. */
function planPeople(
  kind: 'divers' | 'staff',
  rows: readonly (readonly string[])[],
  mapping: ImportMapping,
  ctx: ImportContext,
  issues: Issue[],
) {
  const people: PlannedPerson[] = [];
  const seen = new Set<string>();
  let dataRows = 0;
  let skipped = 0;
  rows.forEach((row, i) => {
    const n = i + 2;
    const c = cellsOf(row, mapping);
    if (Object.keys(c).length === 0) return;
    dataRows++;
    const warn = (code: IssueCode, value: string) =>
      issues.push({ row: n, code, severity: 'warning', value });
    const pastDate = (v: string) => notAfter(parseDate(v), ctx.today);
    const name = nameOf(c, 'fullName', 'firstName', 'lastName');
    const phone = readOptional(c.phone, toE164IL, warn, 'badPhone');
    const fail = (code: IssueCode) => {
      skipped++;
      issues.push({ row: n, code, severity: 'error' });
    };
    if (!name.first) return fail('missingName');
    if (phone && ctx.phones.has(phone)) return fail('exists');
    const dupKey = phone ?? `${name.first} ${name.last}`;
    if (seen.has(dupKey)) return fail('duplicate');
    seen.add(dupKey);
    const email = readOptional(c.email, readEmail, warn, 'badEmail');
    const dob = readOptional(kind === 'divers' ? c.dob : undefined, pastDate, warn, 'badDate');
    people.push({
      row: n,
      firstName: name.first,
      lastName: name.last,
      phone,
      email,
      dob,
      gender: readOptional(c.gender, parseGender, warn, 'badGender'),
      certLevel: readOptional(c.certLevel, parseDiveLevel, warn, 'badLevel') ?? 0,
      certAgency: c.certAgency ?? null,
      certNumber: c.certNumber ?? null,
      city: c.city ?? null,
      emergencyName: c.emergencyName ?? null,
      emergencyPhone: readOptional(c.emergencyPhone, toE164IL, warn, 'badPhone'),
      employmentType: parseEmployment(c.employmentType ?? ''),
      startDate: readOptional(c.startDate, parseDate, warn, 'badDate'),
      notes: c.notes ?? null,
    });
  });
  return { people, dataRows, skipped };
}

/** Everything the file will become, and every problem, before anything is saved. */
export function planImport(
  kind: ImportKind,
  rows: readonly (readonly string[])[],
  mapping: ImportMapping,
  ctx: ImportContext,
): ImportPlan {
  const issues: Issue[] = [];
  if (kind === 'families') {
    const { families, dataRows, skipped, merges } = planFamilies(rows, mapping, ctx, issues);
    return {
      kind,
      families,
      people: [],
      mandates: [],
      issues: issues.sort((a, b) => a.row - b.row),
      rows: dataRows,
      ready: dataRows - skipped,
      skipped,
      records: families.length,
      children: families.reduce((a, f) => a + f.children.length, 0),
      balanceAgorot: families.reduce((a, f) => a + f.balanceAgorot, 0),
      linked: families.filter((f) => f.householdId).length,
      merges,
    };
  }
  if (kind === 'mandates') {
    const { mandates, dataRows, skipped } = planMandates(rows, mapping, ctx, issues);
    return {
      kind,
      families: [],
      people: [],
      mandates,
      issues: issues.sort((a, b) => a.row - b.row),
      rows: dataRows,
      ready: dataRows - skipped,
      skipped,
      records: mandates.length,
      children: 0,
      balanceAgorot: 0,
      linked: mandates.filter((m) => m.householdId).length,
      merges: [],
    };
  }
  const { people, dataRows, skipped } = planPeople(kind, rows, mapping, ctx, issues);
  return {
    kind,
    families: [],
    people,
    mandates: [],
    issues: issues.sort((a, b) => a.row - b.row),
    rows: dataRows,
    ready: dataRows - skipped,
    skipped,
    records: people.length,
    children: 0,
    balanceAgorot: 0,
    linked: 0,
    merges: [],
  };
}

/**
 * The fields a file must map before it can be imported: a name, and for families a way to reach the parent; for
 * standing orders a phone and something about the charge.
 */
export function missingFields(kind: ImportKind, mapping: ImportMapping): ImportField[] {
  const has = new Set(Object.values(mapping));
  const any = (...f: ImportField[]) => f.some((x) => has.has(x));
  const missing: ImportField[] = [];
  if (kind === 'families') {
    if (!any('childFullName', 'childFirstName', 'parentFullName', 'parentFirstName')) {
      missing.push('childFullName');
    }
    if (!any('phone', 'email')) missing.push('phone');
  } else if (kind === 'mandates') {
    if (!any('phone')) missing.push('phone');
    // A list of names and phones is people, not standing orders: one column must be about the charge.
    if (!any('amount', 'chargeDay', 'cardLast4', 'reference')) missing.push('amount');
  } else if (!any('fullName', 'firstName')) {
    missing.push('fullName');
  }
  return missing;
}

/** Whether an import saved at `committedAt` can still be taken back at `now`. */
export function canUndo(committedAt: Date | null, now: Date, hours: number): boolean {
  return committedAt !== null && now.getTime() - committedAt.getTime() <= hours * 3_600_000;
}
