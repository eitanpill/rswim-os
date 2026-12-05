/**
 * The smart import's setup (stage 3): group names the old system wrote as text ("ג' 17:00 גבעת זאב מתקדמים", or a
 * sheet called "שלישי 17.00") are read into a day, an hour, a place, a level and an instructor. A group the school
 * already has is matched by day, hour and place even when its name differs; the rest become groups (and places) the
 * owner sees and approves before anything is opened. Pure: the caller loads what the school has.
 */
import { IMPORT_GROUP_DEFAULTS, normalizeHeader } from '@rswim/contracts';

export interface SetupKnown {
  venues: readonly { id: string; name: string }[];
  levels: readonly { id: string; name: string; programId: string }[];
  staff: readonly { id: string; name: string }[];
  groups: readonly {
    id: string;
    name: string;
    weekday: number;
    startsAt: string;
    venueId: string;
  }[];
}

export interface GroupReading {
  weekday: number | null;
  startsAt: string | null;
  /** An existing place, or the words left over that name a new one. */
  venueId: string | null;
  venueName: string | null;
  levelId: string | null;
  staffId: string | null;
  /** As the school calls them, for the review screen. */
  levelName: string | null;
  staffName: string | null;
  /** The instructor was read from a first name alone: the brain asks the owner (stage 4). */
  staffWord: string | null;
}

export type SetupMissing = 'day' | 'time' | 'place';

export interface PlannedGroup extends GroupReading {
  key: string;
  /** The text as the files wrote it (the first spelling met). */
  text: string;
  name: string;
  children: number;
  durationMin: number;
  /** An existing group the text turned out to be, and its name. */
  groupId: string | null;
  groupName: string | null;
  missing: SetupMissing[];
  /** The owner said not to open it. */
  off: boolean;
}

export interface SetupPlan {
  groups: PlannedGroup[];
  /** New places, by name, with how many new groups meet there. */
  venues: { name: string; groups: number }[];
  /** Normalized group text → the id children are placed in: an existing group, or `new:<key>` for one to open. */
  placement: Map<string, string>;
}

const DAY_WORDS: readonly (readonly [RegExp, number])[] = [
  [/(^|[\s,(])(?:יום\s*)?ראשון(?=$|[\s,)])/, 0],
  [/(^|[\s,(])(?:יום\s*)?שני(?=$|[\s,)])/, 1],
  [/(^|[\s,(])(?:יום\s*)?שלישי(?=$|[\s,)])/, 2],
  [/(^|[\s,(])(?:יום\s*)?רביעי(?=$|[\s,)])/, 3],
  [/(^|[\s,(])(?:יום\s*)?חמישי(?=$|[\s,)])/, 4],
  [/(^|[\s,(])(?:יום\s*)?שישי(?=$|[\s,)])/, 5],
  [/(^|[\s,(])(?:יום\s*)?שבת(?=$|[\s,)])/, 6],
];
const DAY_LETTERS = 'אבגדהוש';
// "ג'", "ג׳" or "יום ג": a lone letter needs the geresh or the word "יום" (ו alone is "and").
const DAY_LETTER = /(^|[\s,(])(?:יום\s*([אבגדהוש])['׳]?|([אבגדהוש])['׳])(?=$|[\s,)])/;
const TIME = /(^|[^\d])([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)/;

/** Words that join the parts of a group's name and name nothing themselves. */
const FILLER = new Set(['שעה', 'בשעה', 'עם', 'יום', 'ב', 'ה', '-', 'קבוצה', 'קבוצת']);

/** Words that describe who a group is for, not where it meets: never read as a new place's name. */
const AUDIENCE = new Set([
  'מתחילים',
  'מתחילות',
  'מתקדמים',
  'מתקדמות',
  'בינוניים',
  'בינוניות',
  'תינוקות',
  'פעוטות',
  'ילדים',
  'ילדות',
  'נוער',
  'מבוגרים',
  'בוגרים',
  'בנים',
  'בנות',
  'שלב',
  'רמה',
  'נבחרת',
  'אימון',
  'הורה',
  'וילד',
  'פרטי',
  'שיפור',
  'סגנון',
  'גילאי',
  'גיל',
  'של',
  'זוגי',
  'לזוג',
  'שיעור',
  'שחייה',
  'שחיה',
  'חתירה',
  'קורס',
  'לימוד',
  'למבוגרים',
  'נשים',
  'גברים',
  'בוגרות',
  'beginners',
  'advanced',
  'kids',
  'adults',
]);

const contains = (haystack: string, needle: string) =>
  needle !== '' && ` ${haystack} `.includes(` ${needle} `);

/** The longest known name inside the text, and the text without it. */
function takeName<T extends { id: string; name: string }>(
  words: string,
  list: readonly T[],
): [T | null, string] {
  let best: T | null = null;
  let bestName = '';
  for (const item of list) {
    const n = normalizeHeader(item.name);
    if (contains(words, n) && n.length > bestName.length) [best, bestName] = [item, n];
  }
  if (!best) return [null, words];
  return [best, ` ${words} `.replace(` ${bestName} `, ' ').trim()];
}

/** Reads one group's text. */
export function readGroupText(text: string, known: SetupKnown): GroupReading {
  let rest = text;
  let weekday: number | null = null;
  const word = DAY_WORDS.find(([re]) => re.test(rest));
  if (word) {
    weekday = word[1];
    rest = rest.replace(word[0], '$1 ');
  } else {
    const m = DAY_LETTER.exec(rest);
    if (m) {
      weekday = DAY_LETTERS.indexOf((m[2] ?? m[3]) as string);
      rest = rest.replace(DAY_LETTER, '$1 ');
    }
  }
  let startsAt: string | null = null;
  const t = TIME.exec(rest);
  if (t) {
    startsAt = `${(t[2] as string).padStart(2, '0')}:${t[3] as string}`;
    rest = rest.replace(TIME, '$1 ');
  }
  let words = normalizeHeader(rest)
    .split(' ')
    .filter((w) => !FILLER.has(w))
    .join(' ');
  const [level, w1] = takeName(words, known.levels);
  words = w1;
  const [staff, w2] = takeName(words, known.staff);
  words = w2;
  // A first name alone is enough when it is one instructor's.
  let staffId = staff?.id ?? null;
  let staffName = staff?.name ?? null;
  let staffWord: string | null = null;
  if (!staffId) {
    const firsts = known.staff.filter((s) => {
      const first = normalizeHeader(s.name).split(' ')[0] as string;
      return contains(words, first);
    });
    if (firsts.length === 1) {
      const only = firsts[0] as { id: string; name: string };
      staffId = only.id;
      staffName = only.name;
      staffWord = normalizeHeader(only.name).split(' ')[0] as string;
      words = ` ${words} `.replace(` ${staffWord} `, ' ').trim();
    }
  }
  const [venue, w3] = takeName(words, known.venues);
  words = w3
    .split(' ')
    .filter((w) => !AUDIENCE.has(w) && !/^\d+$/.test(w))
    .join(' ');
  return {
    weekday,
    startsAt,
    venueId: venue?.id ?? null,
    venueName: venue ? venue.name : words || null,
    levelId: level?.id ?? null,
    staffId,
    levelName: level?.name ?? null,
    staffName,
    staffWord,
  };
}

/** The key the owner's choices are kept under. */
export const groupKey = (text: string) => `g:${normalizeHeader(text)}`;

/**
 * Plans the groups behind the texts children were listed under. With one place only, a text that names none meets
 * there; a group the school has at the same day, hour (and place, when named) is that group. `noStaff` holds the
 * groups whose instructor, read from a first name, the owner said is someone else (they open without one).
 */
export function planSetup(
  texts: readonly { text: string; children: number }[],
  known: SetupKnown,
  off: ReadonlySet<string> = new Set(),
  noStaff: ReadonlySet<string> = new Set(),
): SetupPlan {
  const byKey = new Map<string, PlannedGroup>();
  for (const { text, children } of texts) {
    const key = groupKey(text);
    const seen = byKey.get(key);
    if (seen) {
      seen.children += children;
      continue;
    }
    const read = readGroupText(text, known);
    const r = noStaff.has(key)
      ? { ...read, staffId: null, staffName: null, staffWord: null }
      : read;
    const onlyVenue = known.venues.length === 1 ? (known.venues[0] as { id: string }) : null;
    const venueId = r.venueId ?? (r.venueName ? null : (onlyVenue?.id ?? null));
    const same = known.groups.filter(
      (g) =>
        g.weekday === r.weekday &&
        g.startsAt.slice(0, 5) === r.startsAt &&
        (venueId === null || g.venueId === venueId),
    );
    const missing: SetupMissing[] = [];
    if (r.weekday === null) missing.push('day');
    if (r.startsAt === null) missing.push('time');
    if (!venueId && !r.venueName) missing.push('place');
    byKey.set(key, {
      ...r,
      venueId,
      venueName: venueId
        ? (known.venues.find((v) => v.id === venueId) as { name: string }).name
        : r.venueName,
      key,
      text,
      name: text.trim(),
      children,
      durationMin: IMPORT_GROUP_DEFAULTS.durationMin,
      groupId: same.length === 1 ? (same[0] as { id: string }).id : null,
      groupName: same.length === 1 ? (same[0] as { name: string }).name : null,
      missing: same.length === 1 ? [] : missing,
      off: off.has(key),
    });
  }
  const groups = [...byKey.values()];
  const placement = new Map<string, string>();
  const venues = new Map<string, number>();
  for (const g of groups) {
    const norm = normalizeHeader(g.text);
    if (g.groupId) placement.set(norm, g.groupId);
    else if (g.missing.length === 0 && !g.off) {
      placement.set(norm, `new:${g.key}`);
      if (!g.venueId) {
        const name = g.venueName as string;
        venues.set(name, (venues.get(name) ?? 0) + 1);
      }
    }
  }
  return {
    groups,
    venues: [...venues].map(([name, n]) => ({ name, groups: n })),
    placement,
  };
}

/** A sheet named like a group ("שלישי 17.00") is the group of every row in it that names none. */
export function sheetGroupText(sheetName: string | null): string | null {
  if (!sheetName) return null;
  const r = readGroupText(sheetName, { venues: [], levels: [], staff: [], groups: [] });
  return r.weekday !== null || r.startsAt !== null ? sheetName : null;
}
