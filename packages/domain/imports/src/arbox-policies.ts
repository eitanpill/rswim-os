/**
 * Arbox's records as sheets for the smart import (docs/imports/ARBOX.md, stage 2): the business's clients become one
 * families sheet (a swim school) or divers sheet (a club), its team a staff sheet, and the rest of the smart import
 * (header rules, the brain, the review screen, groups opened from their names, undo) works on them as on any upload.
 *
 * Built from Arbox's published API (v3), not yet from a live business: the rules below say what each record becomes,
 * and the owner sees and corrects everything on the review screen before anything is saved.
 * - A client under 18 (by birthday, else by a course's age) is a child; children who share a phone are one family,
 *   and the adult with that phone (the one with no class of their own first) is the parent.
 * - A client whose age is unknown is a child when an adult or a child shares the phone, else a swimmer of their own.
 * - An adult with a regular class swims: a row of their own (themselves as the swimmer and the contact). Another adult
 *   with no class on a family's phone is named in the family's note.
 * - Each regular class ("קבועים") is one row: the group's text is "<day> <hour> <place>", which the import reads
 *   into a group to place the child in or to open; the class's name goes to the level and its coach to the note. A
 *   child with no regular class but a course ("חוגים") gets the course's name as its group.
 * - Plans (active memberships with their price) go to the plan column, and what the family owes to the balance on its
 *   first row; billing itself is not touched.
 * - The team is a staff sheet. Inactive clients and leads are not read here.
 */
import { toE164IL } from '@rswim/contracts';
import type { NamedTable } from './parse';

/** One Arbox record as Arbox sent it. */
export type ArboxRow = Record<string, unknown>;

/** What the import read from one Arbox business (`readArboxBusiness` in @rswim/integrations). */
export interface ArboxData {
  clients: ArboxRow[];
  staff: ArboxRow[];
  memberships: ArboxRow[];
  regulars: ArboxRow[];
  courses: ArboxRow[];
}

/** The name the import shows for what came from Arbox. */
export const ARBOX_FILE_NAME = 'Arbox';
/**
 * What a read of Arbox keeps as its source (`import_runs.source.link`), so the next read is compared with it like a
 * Google sheet read again. Not an address: the sheet's own "read again" never offers it.
 */
export const ARBOX_LINK = 'arbox:';

export const ARBOX_FAMILY_HEADERS = [
  'שם הורה',
  'טלפון',
  'אימייל',
  'שם ילד',
  'תאריך לידה',
  'מין',
  'קבוצה',
  'רמה',
  'יתרה',
  'סוג מנוי',
  'הערות',
] as const;
export const ARBOX_DIVER_HEADERS = [
  'שם מלא',
  'טלפון',
  'אימייל',
  'תאריך לידה',
  'מין',
  'סוג מנוי',
  'הערות',
] as const;
export const ARBOX_STAFF_HEADERS = ['שם מלא', 'טלפון', 'אימייל'] as const;

const text = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';

const fullName = (r: ArboxRow) =>
  text(r.full_name) || [text(r.first_name), text(r.last_name)].filter(Boolean).join(' ');

/** Arbox's days, by English or Hebrew name, or by number (0 or 7 = Sunday … 6 = Saturday; to be checked live). */
const DAYS: Record<string, string> = {
  sunday: 'ראשון',
  monday: 'שני',
  tuesday: 'שלישי',
  wednesday: 'רביעי',
  thursday: 'חמישי',
  friday: 'שישי',
  saturday: 'שבת',
};
const DAY_BY_NUMBER = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת', 'ראשון'];
const HEBREW_DAYS = new Set(Object.values(DAYS));

/** The Hebrew day of an Arbox `day_of_week`, or null when it is none of the known forms. */
export function arboxDay(value: unknown): string | null {
  const v = text(value)
    .toLowerCase()
    .replace(/^יום\s+/, '');
  if (!v) return null;
  if (/^\d$/.test(v)) return DAY_BY_NUMBER[Number(v)] ?? null;
  if (HEBREW_DAYS.has(v)) return v;
  return (
    DAYS[v] ?? Object.entries(DAYS).find(([en]) => en.startsWith(v) && v.length >= 3)?.[1] ?? null
  );
}

/** "16:00:00" → "16:00"; null when there is no hour in it. */
export function arboxHour(value: unknown): string | null {
  const m = /(\d{1,2}):(\d{2})/.exec(text(value));
  return m ? `${(m[1] as string).padStart(2, '0')}:${m[2] as string}` : null;
}

/** A birthday as Arbox writes it (YYYY-MM-DD, perhaps with a time, or DD/MM/YYYY) → YYYY-MM-DD, or null. */
export function arboxDate(value: unknown): string | null {
  const v = text(value);
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return v.startsWith('0000') ? null : `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(v);
  if (m) return `${m[3]}-${(m[2] as string).padStart(2, '0')}-${(m[1] as string).padStart(2, '0')}`;
  return null;
}

/** Whole years between a date and `today` (both YYYY-MM-DD). */
export function yearsOld(dob: string, today: string): number {
  const [y, m, d] = dob.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

const GENDER: Record<string, string> = { male: 'זכר', female: 'נקבה', m: 'זכר', f: 'נקבה' };
const gender = (v: unknown) => GENDER[text(v).toLowerCase()] ?? text(v);

/** A phone as one key, so "050-0000101", "+972500000101" and "972500000101" are the same family. */
function phoneKey(v: unknown): string | null {
  const raw = text(v);
  if (!raw) return null;
  const e164 = toE164IL(raw);
  if (e164) return e164;
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 7 ? digits : null;
}

const byUser = (rows: ArboxRow[]) => {
  const out = new Map<string, ArboxRow[]>();
  for (const r of rows) {
    const id = text(r.user_id);
    if (!id) continue;
    out.set(id, [...(out.get(id) ?? []), r]);
  }
  return out;
};

const money = (v: unknown): number => {
  const n = Number(text(v).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

interface Person {
  id: string;
  name: string;
  phone: string;
  email: string;
  dob: string | null;
  age: number | null;
  gender: string;
  /** "<day> <hour> <place>" per regular class, with the class's name and coach. */
  classes: { group: string; level: string; coach: string }[];
  course: string;
  plans: string[];
  debt: number;
}

function people(data: ArboxData, today: string): Person[] {
  const regulars = byUser(data.regulars);
  const courses = byUser(data.courses);
  const memberships = byUser(data.memberships);
  return data.clients
    .filter((c) => text(c.user_id) && fullName(c))
    .map((c) => {
      const id = text(c.user_id);
      const dob = arboxDate(c.birthday);
      const course = courses.get(id)?.[0];
      const courseAge = Number(text(course?.age));
      const age = dob
        ? yearsOld(dob, today)
        : text(course?.age) && Number.isFinite(courseAge)
          ? courseAge
          : null;
      const classes = (regulars.get(id) ?? []).map((r) => ({
        group: [arboxDay(r.day_of_week), arboxHour(r.start_time), text(r.location_name)]
          .filter(Boolean)
          .join(' '),
        level: text(r.class_name) || text(r.series_name),
        coach: text(r.staff_member),
      }));
      const plans = (memberships.get(id) ?? []).map((m) => {
        const name = text(m.membership_type_name);
        const price = text(m.price);
        return price && money(price) ? `${name} ₪${price}` : name;
      });
      const debt = (memberships.get(id) ?? []).reduce((a, m) => a + Math.max(0, money(m.debt)), 0);
      return {
        id,
        name: fullName(c),
        phone: text(c.phone),
        email: text(c.email),
        dob,
        age,
        gender: gender(c.gender),
        classes: classes.filter((k) => k.group),
        course: text(course?.course_name),
        plans: plans.filter(Boolean),
        debt,
      };
    });
}

type Row = Record<(typeof ARBOX_FAMILY_HEADERS)[number], string>;

/** The rows of one swimmer: one per regular class (the import makes them one child in each group), else one. */
function swimmerRows(p: Person, parent: Person, first: { debt: number } | null): Row[] {
  const base: Row = {
    'שם הורה': parent.name,
    טלפון: parent.phone || p.phone,
    אימייל: parent.email || p.email,
    'שם ילד': p.name,
    'תאריך לידה': p.dob ?? '',
    מין: p.gender,
    קבוצה: '',
    רמה: '',
    יתרה: '',
    'סוג מנוי': p.plans.join(', '),
    הערות: `Arbox ${p.id}`,
  };
  const slots = p.classes.length ? p.classes : [{ group: p.course, level: '', coach: '' }];
  return slots.map((k, i) => ({
    ...base,
    קבוצה: k.group,
    רמה: k.level,
    יתרה: i === 0 && first && first.debt ? String(first.debt) : '',
    הערות: [base['הערות'], k.coach ? `מדריך/ה ב-Arbox: ${k.coach}` : '']
      .filter(Boolean)
      .join(' · '),
  }));
}

/** A swim school's clients as one families sheet. */
export function arboxFamilyRows(data: ArboxData, today: string): string[][] {
  const all = people(data, today);
  const families = new Map<string, Person[]>();
  for (const p of all) {
    const key = phoneKey(p.phone) ?? `id:${p.id}`;
    families.set(key, [...(families.get(key) ?? []), p]);
  }
  const rows: Row[] = [];
  for (const members of families.values()) {
    const minors = members.filter((p) => p.age !== null && p.age < 18);
    const adults = members.filter((p) => p.age !== null && p.age >= 18);
    const unknown = members.filter((p) => p.age === null);
    const kids =
      adults.length + minors.length > 0 || unknown.length > 1 ? [...minors, ...unknown] : [];
    const parent = adults.find((a) => a.classes.length === 0) ?? adults[0] ?? null;
    const debt = { debt: members.reduce((a, p) => a + p.debt, 0) };
    let charged = false;
    const take = () => {
      if (charged) return null;
      charged = true;
      return debt;
    };
    const others: string[] = [];
    const start = rows.length;
    for (const kid of kids) rows.push(...swimmerRows(kid, parent ?? kid, take()));
    for (const adult of adults) {
      if (adult.classes.length || (!kids.length && adult === parent)) {
        rows.push(...swimmerRows(adult, adult, take()));
      } else if (adult !== parent) {
        others.push(adult.name);
      }
    }
    if (!kids.length && !adults.length) {
      for (const p of unknown) rows.push(...swimmerRows(p, p, take()));
    }
    const firstRow = rows[start];
    if (firstRow && others.length)
      firstRow['הערות'] += ` · עוד מבוגר/ת בטלפון הזה: ${others.join(', ')}`;
  }
  return rows.map((r) => ARBOX_FAMILY_HEADERS.map((h) => r[h]));
}

/** A club's clients as one divers sheet. */
export function arboxDiverRows(data: ArboxData, today: string): string[][] {
  return people(data, today).map((p) => [
    p.name,
    p.phone,
    p.email,
    p.dob ?? '',
    p.gender,
    p.plans.join(', '),
    `Arbox ${p.id}`,
  ]);
}

/** The team, by name (a staff member without one is left out). */
export function arboxStaffRows(data: ArboxData): string[][] {
  return data.staff
    .filter((s) => fullName(s))
    .map((s) => [fullName(s), text(s.phone), text(s.email)]);
}

/**
 * The sheets the smart import reads from Arbox: the clients (families or divers) and the team. An empty list is left
 * out, so a business with no team sends only its clients.
 */
export function arboxSheets(
  data: ArboxData,
  vertical: 'swim' | 'freediving',
  today: string,
): NamedTable[] {
  const clients =
    vertical === 'swim'
      ? {
          sheetName: 'לקוחות Arbox',
          headers: [...ARBOX_FAMILY_HEADERS],
          rows: arboxFamilyRows(data, today),
        }
      : {
          sheetName: 'צוללים Arbox',
          headers: [...ARBOX_DIVER_HEADERS],
          rows: arboxDiverRows(data, today),
        };
  const staff = {
    sheetName: 'צוות Arbox',
    headers: [...ARBOX_STAFF_HEADERS],
    rows: arboxStaffRows(data),
  };
  return [clients, staff]
    .filter((s) => s.rows.length > 0)
    .map((s) => ({ sheetName: s.sheetName, table: { headers: s.headers, rows: s.rows } }));
}
