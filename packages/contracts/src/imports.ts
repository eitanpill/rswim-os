/**
 * Bringing a business's data in from a file (SaaS stage 5): what can be imported, the fields each kind of file fills,
 * and the column names that point at each field in the files schools and clubs keep (Hebrew and English). The owner
 * confirms or corrects the guess before anything is saved.
 */
import { z } from 'zod';

/**
 * families: a swim school's families and children; divers: a club's divers; staff: either kind's team; mandates: the
 * standing orders the families already have at the business's processor (smart import only, swim schools).
 */
export const IMPORT_KINDS = ['families', 'divers', 'staff', 'mandates'] as const;
export const ImportKind = z.enum(IMPORT_KINDS);
export type ImportKind = z.infer<typeof ImportKind>;

/** The kinds each kind of business imports. */
export const IMPORT_KINDS_BY_VERTICAL = {
  swim: ['families', 'staff'],
  freediving: ['divers', 'staff'],
} as const satisfies Record<string, readonly ImportKind[]>;

/** The kinds the smart import tells apart for each kind of business. */
export const SMART_KINDS_BY_VERTICAL = {
  swim: ['families', 'staff', 'mandates'],
  freediving: ['divers', 'staff'],
} as const satisfies Record<string, readonly ImportKind[]>;

export const IMPORT_STATUSES = ['draft', 'running', 'succeeded', 'failed', 'undone'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** How many rows of one file are read (its size limit is every upload's, `UPLOAD_MAX_BYTES`). */
export const IMPORT_MAX_ROWS = 3000;
/** An import can be taken back for this long after it was saved. */
export const IMPORT_UNDO_HOURS = 24;

/**
 * The smart import (the brain reads the old system): the owner uploads one or several files, or several sheets of
 * one workbook, and the system decides what each sheet holds. `skip` is a sheet with nothing to bring in.
 */
export const SMART_SHEET_KINDS = [...IMPORT_KINDS, 'skip'] as const;
export const SmartSheetKind = z.enum(SMART_SHEET_KINDS);
export type SmartSheetKind = z.infer<typeof SmartSheetKind>;
/** At most this many files in one upload, and sheets in one smart import. */
export const SMART_MAX_FILES = 10;
export const SMART_MAX_SHEETS = 30;
/** Rows of every sheet together in one smart import. */
export const SMART_MAX_ROWS = 6000;

/**
 * Another system the owner connects so the smart import reads it directly instead of a file (Arbox first). The
 * connection keeps the system's key sealed; the import only ever reads from it.
 */
export const IMPORT_CONNECTION_PROVIDERS = ['arbox'] as const;
export const ImportConnectionProvider = z.enum(IMPORT_CONNECTION_PROVIDERS);
export type ImportConnectionProvider = z.infer<typeof ImportConnectionProvider>;
export const IMPORT_CONNECTION_STATUSES = ['connected', 'failed', 'disconnected'] as const;
export type ImportConnectionStatus = (typeof IMPORT_CONNECTION_STATUSES)[number];
/** What the check found in the other system, shown to the owner before she imports. */
export interface ImportConnectionSummary {
  /** Places (Arbox: locations), by name. */
  locations: string[];
  clients: number;
  staff: number;
  plans: number;
  leads: number;
  /** A count reached its reading limit: there are at least this many. */
  capped?: boolean;
}
/**
 * Words in a sheet's name that tell what it holds, compared after `normalizeHeader` (a name that contains one counts).
 */
export const SHEET_NAME_HINTS: Record<ImportKind, readonly string[]> = {
  families: [
    'משפחות',
    'הורים',
    'ילדים',
    'תלמידים',
    'שחיינים',
    'לקוחות',
    'families',
    'students',
    'kids',
    'members',
  ],
  divers: ['צוללים', 'צוללנים', 'לקוחות', 'divers', 'members', 'customers'],
  staff: [
    'צוות',
    'מדריכים',
    'מדריכות',
    'עובדים',
    'מאמנים',
    'staff',
    'team',
    'instructors',
    'coaches',
    'employees',
  ],
  mandates: [
    'הוראות קבע',
    'הוראת קבע',
    'הוק',
    'חיובים חוזרים',
    'תשלומים חוזרים',
    'recurring',
    'direct debit',
    'standing orders',
    'subscriptions',
  ],
};

export const FAMILY_FIELDS = [
  'parentFullName',
  'parentFirstName',
  'parentLastName',
  'phone',
  'email',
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
  'notes',
] as const;

export const DIVER_FIELDS = [
  'fullName',
  'firstName',
  'lastName',
  'phone',
  'email',
  'dob',
  'gender',
  'certLevel',
  'certAgency',
  'certNumber',
  'city',
  'emergencyName',
  'emergencyPhone',
  'notes',
] as const;

export const STAFF_FIELDS = [
  'fullName',
  'firstName',
  'lastName',
  'phone',
  'email',
  'gender',
  'employmentType',
  'startDate',
  'notes',
] as const;

/**
 * A standing order the family already has at the processor (Grow's direct debits, say): the processor keeps charging
 * it, so the family is not asked to sign again. `reference` is the processor's number for it, when the file has one.
 */
export const MANDATE_FIELDS = [
  'fullName',
  'phone',
  'email',
  'amount',
  'chargeDay',
  'cardLast4',
  'reference',
  'status',
] as const;

export type FamilyField = (typeof FAMILY_FIELDS)[number];
export type DiverField = (typeof DIVER_FIELDS)[number];
export type StaffField = (typeof STAFF_FIELDS)[number];
export type MandateField = (typeof MANDATE_FIELDS)[number];
export type ImportField = FamilyField | DiverField | StaffField | MandateField;

export const IMPORT_FIELDS: Record<ImportKind, readonly ImportField[]> = {
  families: FAMILY_FIELDS,
  divers: DIVER_FIELDS,
  staff: STAFF_FIELDS,
  mandates: MANDATE_FIELDS,
};

/** Column index → field ('' = not imported). */
export const ImportMapping = z.record(z.string().regex(/^\d+$/), z.string());
export type ImportMapping = Record<string, ImportField | ''>;

/**
 * Column names that mean each field, compared after `normalizeHeader`. A header matches a field when it equals one of
 * these, or (for names of 3 letters or more) contains one; the longest match wins.
 */
export const HEADER_SYNONYMS: Record<
  ImportKind,
  Partial<Record<ImportField, readonly string[]>>
> = {
  families: {
    parentFullName: [
      'שם הורה',
      'שם ההורה',
      'הורה',
      'שם האם',
      'שם האמא',
      'שם אמא',
      'אמא',
      'שם האב',
      'שם אבא',
      'אבא',
      'איש קשר',
      'שם איש קשר',
      'parent',
      'parent name',
      'guardian',
      'contact',
      'contact name',
      'mother',
      'father',
    ],
    parentFirstName: [
      'שם פרטי הורה',
      'שם פרטי של ההורה',
      'parent first name',
      'guardian first name',
    ],
    parentLastName: [
      'שם משפחה',
      'משפחה',
      'שם משפחה הורה',
      'last name',
      'surname',
      'family name',
      'parent last name',
    ],
    phone: [
      'טלפון',
      'נייד',
      'פלאפון',
      'סלולרי',
      'טלפון הורה',
      'נייד הורה',
      'טלפון נייד',
      'מספר טלפון',
      'phone',
      'mobile',
      'cell',
      'phone number',
      'tel',
    ],
    email: ['אימייל', 'מייל', 'דואל', 'דוא"ל', 'דואר אלקטרוני', 'email', 'e-mail', 'mail'],
    parent2FullName: [
      'הורה 2',
      'הורה שני',
      'שם הורה 2',
      'שם הורה שני',
      'parent 2',
      'second parent',
    ],
    parent2Phone: [
      'טלפון הורה 2',
      'טלפון הורה שני',
      'נייד הורה 2',
      'טלפון 2',
      'נייד 2',
      'phone 2',
      'second phone',
    ],
    childFullName: [
      'שם הילד',
      'שם ילד',
      'שם הילדה',
      'ילד',
      'ילדה',
      'שם התלמיד',
      'שם תלמיד',
      'תלמיד',
      'שם השחיין',
      'שחיין',
      'שם המשתתף',
      'משתתף',
      'child',
      'child name',
      'student',
      'student name',
      'kid',
      'swimmer',
    ],
    childFirstName: [
      'שם פרטי',
      'שם פרטי ילד',
      'שם פרטי תלמיד',
      'first name',
      'child first name',
      'student first name',
    ],
    childLastName: ['שם משפחה ילד', 'שם משפחה תלמיד', 'child last name', 'student last name'],
    childDob: [
      'תאריך לידה',
      'ת. לידה',
      'ת לידה',
      'לידה',
      'יום הולדת',
      'date of birth',
      'birth date',
      'birthday',
      'dob',
    ],
    childGender: ['מין', 'מגדר', 'בן/בת', 'בן בת', 'gender', 'sex'],
    level: ['רמה', 'שלב', 'דרגה', 'level', 'stage'],
    group: ['קבוצה', 'שם קבוצה', 'חוג', 'כיתה', 'שיעור', 'group', 'class', 'course'],
    balance: [
      'יתרה',
      'חוב',
      'יתרת חוב',
      'יתרה לתשלום',
      'לתשלום',
      'balance',
      'debt',
      'owed',
      'amount due',
    ],
    notes: ['הערות', 'הערה', 'notes', 'note', 'comments', 'remarks'],
  },
  divers: {
    fullName: [
      'שם מלא',
      'שם',
      'שם הצולל',
      'שם לקוח',
      'לקוח',
      'צולל',
      'full name',
      'name',
      'diver',
      'customer',
    ],
    firstName: ['שם פרטי', 'first name', 'given name'],
    lastName: ['שם משפחה', 'משפחה', 'last name', 'surname', 'family name'],
    phone: [
      'טלפון',
      'נייד',
      'פלאפון',
      'סלולרי',
      'טלפון נייד',
      'מספר טלפון',
      'phone',
      'mobile',
      'cell',
      'tel',
    ],
    email: ['אימייל', 'מייל', 'דואל', 'דוא"ל', 'דואר אלקטרוני', 'email', 'e-mail', 'mail'],
    dob: [
      'תאריך לידה',
      'ת. לידה',
      'ת לידה',
      'לידה',
      'date of birth',
      'birth date',
      'birthday',
      'dob',
    ],
    gender: ['מין', 'מגדר', 'gender', 'sex'],
    certLevel: [
      'רמה',
      'דרגה',
      'רמת הסמכה',
      'הסמכה',
      'כוכבים',
      'level',
      'cert level',
      'certification',
      'stars',
    ],
    certAgency: ['ארגון', 'ארגון הסמכה', 'סוכנות', 'agency', 'organization', 'cert agency'],
    certNumber: [
      'מספר הסמכה',
      'מס הסמכה',
      'מספר תעודה',
      'תעודה',
      'cert number',
      'certificate',
      'certificate number',
    ],
    city: ['עיר', 'יישוב', 'מקום מגורים', 'city', 'town'],
    emergencyName: [
      'איש קשר לחירום',
      'קשר חירום',
      'חירום',
      'emergency contact',
      'emergency name',
      'emergency',
    ],
    emergencyPhone: ['טלפון חירום', 'טלפון לחירום', 'emergency phone'],
    notes: ['הערות', 'הערה', 'notes', 'note', 'comments', 'remarks'],
  },
  staff: {
    fullName: [
      'שם מלא',
      'שם',
      'שם העובד',
      'שם המדריך',
      'עובד',
      'מדריך',
      'מדריכה',
      'full name',
      'name',
      'employee',
      'instructor',
    ],
    firstName: ['שם פרטי', 'first name', 'given name'],
    lastName: ['שם משפחה', 'משפחה', 'last name', 'surname', 'family name'],
    phone: [
      'טלפון',
      'נייד',
      'פלאפון',
      'סלולרי',
      'טלפון נייד',
      'מספר טלפון',
      'phone',
      'mobile',
      'cell',
      'tel',
    ],
    email: ['אימייל', 'מייל', 'דואל', 'דוא"ל', 'דואר אלקטרוני', 'email', 'e-mail', 'mail'],
    gender: ['מין', 'מגדר', 'gender', 'sex'],
    employmentType: [
      'סוג העסקה',
      'העסקה',
      'שכיר/עצמאי',
      'שכיר עצמאי',
      'סטטוס העסקה',
      'employment',
      'employment type',
    ],
    startDate: ['תאריך התחלה', 'תחילת עבודה', 'התחיל', 'start date', 'started', 'hired'],
    notes: ['הערות', 'הערה', 'notes', 'note', 'comments', 'remarks'],
  },
  mandates: {
    fullName: [
      'שם מלא',
      'שם',
      'שם הלקוח',
      'שם לקוח',
      'לקוח',
      'שם המשלם',
      'משלם',
      'שם בעל הכרטיס',
      'בעל הכרטיס',
      'full name',
      'name',
      'customer',
      'payer',
      'card holder',
    ],
    phone: [
      'טלפון',
      'נייד',
      'פלאפון',
      'סלולרי',
      'טלפון נייד',
      'מספר טלפון',
      'phone',
      'mobile',
      'cell',
      'tel',
    ],
    email: ['אימייל', 'מייל', 'דואל', 'דוא"ל', 'דואר אלקטרוני', 'email', 'e-mail', 'mail'],
    amount: [
      'סכום',
      'סכום חיוב',
      'סכום חודשי',
      'סכום לחיוב',
      'סכום הוראה',
      'סכום עסקה',
      'amount',
      'sum',
      'monthly amount',
      'charge amount',
    ],
    chargeDay: [
      'יום חיוב',
      'יום בחודש',
      'יום החיוב',
      'תאריך חיוב',
      'charge day',
      'day of month',
      'billing day',
    ],
    cardLast4: [
      '4 ספרות',
      'ספרות אחרונות',
      '4 ספרות אחרונות',
      'מספר כרטיס',
      'כרטיס',
      'last 4',
      'last four',
      'card',
      'card number',
    ],
    reference: [
      'מספר הוראה',
      'מספר הוראת קבע',
      'מזהה הוראה',
      'מספר עסקה',
      'מזהה עסקה',
      'אסמכתא',
      'reference',
      'mandate id',
      'transaction id',
      'direct debit id',
    ],
    status: ['סטטוס', 'מצב', 'סטטוס הוראה', 'פעיל', 'status', 'state', 'active'],
  },
};

/**
 * A group the smart import opens from a name in the files starts with these; the owner changes them on the group's
 * screen (DECISIONS 2026-12-05). A new place gets one pool with `poolLanes` lanes and opening hours for each group.
 */
export const IMPORT_GROUP_DEFAULTS = { durationMin: 45, capacity: 8, poolLanes: 4 } as const;

/** Lowercase, no quotes, punctuation or extra spaces: "שם האמא:" and " שם  האמא" compare equal. */
export function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/["'`׳״]/g, '')
    .replace(/[^\p{L}\p{N}/ ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
