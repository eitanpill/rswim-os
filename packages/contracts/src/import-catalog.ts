/**
 * Everything the system holds that an import from the previous system can fill, in one list: the import brain reads
 * a sheet against it, so a column that is not a field of the sheet's kind (a subscription type, a "paid" tick, a
 * health declaration) is still known for what it is and where it belongs. `ready` places are filled by the import
 * today; `next` ones are understood and shown to the owner, and get filled in a later stage of the import brain (master
 * doc tab "ייבוא חכם עם המוח", stage ב׳). A module that adds a place adds it here.
 */
import type { ImportKind } from './imports';

export const IMPORT_DESTINATIONS = [
  'family',
  'child',
  'group',
  'venue',
  'staff',
  'diver',
  'mandate',
  'pricePlan',
  'paymentStatus',
  'consent',
  'age',
  'swimBackground',
  'preferredTime',
  'waitlist',
  'privateLesson',
  'registration',
  'equipment',
  'staffHours',
  'note',
] as const;
export type ImportDestination = (typeof IMPORT_DESTINATIONS)[number];

export interface DestinationInfo {
  /** Filled by the import today (`ready`), or understood and filled in a coming stage (`next`). */
  status: 'ready' | 'next';
  /** Which kind of business has it. */
  verticals: readonly ('swim' | 'freediving')[];
  /** The kind whose plan fills it, for a ready place. */
  kind?: ImportKind;
  /** For Claude: what the place is, in English. */
  about: string;
  /** Headers that tell the place by themselves (compared normalised, whole or contained). */
  headers: readonly string[];
}

const BOTH = ['swim', 'freediving'] as const;
const SWIM = ['swim'] as const;

export const IMPORT_CATALOG: Record<ImportDestination, DestinationInfo> = {
  family: {
    status: 'ready',
    verticals: SWIM,
    kind: 'families',
    about: 'a household: the paying parent, a second parent, phone, email, balance owed',
    headers: [],
  },
  child: {
    status: 'ready',
    verticals: SWIM,
    kind: 'families',
    about: 'a child who swims: name, birth date, gender, level, group',
    headers: [],
  },
  group: {
    status: 'ready',
    verticals: SWIM,
    kind: 'families',
    about: 'a weekly group: weekday, hour, pool, level, instructor; children are placed in it',
    headers: [],
  },
  venue: {
    status: 'ready',
    verticals: BOTH,
    about: 'a pool or dive site where lessons happen',
    headers: ['בריכה', 'מקום', 'מיקום', 'pool', 'venue', 'location'],
  },
  staff: {
    status: 'ready',
    verticals: BOTH,
    kind: 'staff',
    about: 'an instructor or office worker',
    headers: ['מדריך', 'מדריכה', 'מאמן', 'instructor', 'coach'],
  },
  diver: {
    status: 'ready',
    verticals: ['freediving'],
    kind: 'divers',
    about: 'a freediver of the club with certification',
    headers: [],
  },
  mandate: {
    status: 'ready',
    verticals: SWIM,
    kind: 'mandates',
    about:
      "a standing order the payment processor already charges each month (the processor's own export)",
    headers: [],
  },
  pricePlan: {
    status: 'next',
    verticals: BOTH,
    about:
      'the subscription or price plan a child or diver is on (yearly, monthly renewing, twice a week, private, with its price)',
    headers: [
      'סוג מנוי',
      'מנוי',
      'מסלול',
      'תוכנית',
      'אופן השיעורים',
      'subscription',
      'plan',
      'package',
    ],
  },
  paymentStatus: {
    status: 'next',
    verticals: BOTH,
    about: 'whether this month or the registration was paid (a tick, yes/no), not an amount',
    headers: ['שולם', 'סטטוס שולם', 'תשלום', 'שילם', 'paid', 'payment status'],
  },
  consent: {
    status: 'next',
    verticals: BOTH,
    about: 'a signed health declaration, regulations or photo consent the family already gave',
    headers: [
      'הצהרת בריאות',
      'תקנון',
      'אישור תקנון',
      'הסכמה',
      'health',
      'waiver',
      'consent',
      'terms',
    ],
  },
  age: {
    status: 'ready',
    verticals: SWIM,
    kind: 'families',
    about: "the child's age in years (no birth date): becomes an approximate birth year",
    headers: ['גיל', 'age'],
  },
  swimBackground: {
    status: 'ready',
    verticals: SWIM,
    kind: 'families',
    about:
      "the child's swimming experience in words (beginner, some background, advanced): suggests a level",
    headers: [
      'רקע בשחייה',
      'רקע בשחיה',
      'ידע בשחיה',
      'ידע בשחייה',
      'רקע',
      'ניסיון',
      'experience',
      'background',
    ],
  },
  preferredTime: {
    status: 'next',
    verticals: BOTH,
    about: 'the day or hour the family asked for, not yet a placement',
    headers: ['יום מועדף', 'שעה מועדפת', 'העדפה', 'preferred day', 'preferred time'],
  },
  waitlist: {
    status: 'ready',
    verticals: SWIM,
    kind: 'families',
    about: 'a child waiting for a place in a full group',
    headers: ['רשימת המתנה', 'המתנה', 'waitlist', 'waiting list'],
  },
  privateLesson: {
    status: 'next',
    verticals: BOTH,
    about: 'a private or pair lesson at a set time',
    headers: ['שיעור פרטי', 'פרטי', 'זוגי', 'private lesson'],
  },
  registration: {
    status: 'next',
    verticals: BOTH,
    about:
      'a sign-up form answer or inquiry not yet placed in a group (with a timestamp, approved or sent-message ticks)',
    headers: ['חותמת זמן', 'סטטוס מאושר', 'מאושר', 'נשלחה הודעה', 'timestamp', 'approved'],
  },
  equipment: {
    status: 'next',
    verticals: BOTH,
    about: 'gear sizes and rentals (fins, wetsuit)',
    headers: ['מידת סנפירים', 'מידה', 'סנפירים', 'חליפה', 'size', 'fins', 'wetsuit'],
  },
  staffHours: {
    status: 'next',
    verticals: BOTH,
    about: "an instructor's hours worked and pay (dates, start, end, total, sum)",
    headers: ['סה"כ שעות', 'התחלה', 'סיום', 'שעות עבודה', 'hours', 'start', 'end'],
  },
  note: {
    status: 'ready',
    verticals: BOTH,
    about: 'free text about the person: kept as a note',
    headers: ['הערות', 'הערה', 'notes', 'comments'],
  },
};
