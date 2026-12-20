/**
 * The WhatsApp scan at setup, the pure part: what Claude read from the business's chats becomes one sheet of the smart
 * import (families), so the owner reviews it on the same screen as any file and saving opens the groups and seats the
 * children the usual way. Only children who attend today with a weekly slot (day and hour) become rows; the rest are
 * counted for the owner, never guessed.
 */
import type { ImportMapping } from '@rswim/contracts';
import type { SmartSheet } from './smart-policies';

export interface ScanChild {
  ref: number;
  firstName: string;
  lastName: string | null;
  parentName: string | null;
  status: 'enrolled' | 'lead' | 'past' | 'other';
  day: string | null;
  time: string | null;
  place: string | null;
  private: boolean;
}

/** What the scan knows of each chat besides its messages: the phone and the name the contact is saved under. */
export interface ScanChatMeta {
  phone: string | null;
  name: string;
}

/** A slot with no known place goes to this place, which the owner renames or moves on the review screen. */
export const UNKNOWN_PLACE = 'מקום לבירור';

export const ROSTER_HEADERS = ['שם הילד', 'שם משפחה', 'שם ההורה', 'טלפון', 'קבוצה'] as const;
const ROSTER_MAPPING: ImportMapping = {
  '0': 'childFirstName',
  '1': 'childLastName',
  '2': 'parentFullName',
  '3': 'phone',
  '4': 'group',
};

export interface RosterOfScan {
  /** One row per child, as `ROSTER_HEADERS`. */
  rows: string[][];
  /** Groups named, as "<day> <HH:MM> <place>". */
  groups: number;
  /** Children who attend but had no weekly slot in the chat (or a private lesson): not in the sheet. */
  noSlot: number;
  /** Children of chats without a phone: not in the sheet. */
  noPhone: number;
  leads: number;
  past: number;
}

const slotKey = (c: Pick<ScanChild, 'day' | 'time'>) => `${c.day} ${c.time}`;

/**
 * The roster from the scan. A child read in several chats (or twice in one) is one row, by phone and first name; a
 * slot's place is the child's own when the chat named it, else the place most children of that day and hour were
 * named with, else `UNKNOWN_PLACE`.
 */
export function rosterOfScan(
  children: readonly ScanChild[],
  chats: ReadonlyMap<number, ScanChatMeta>,
): RosterOfScan {
  const out: RosterOfScan = { rows: [], groups: 0, noSlot: 0, noPhone: 0, leads: 0, past: 0 };
  const placesOfSlot = new Map<string, Map<string, number>>();
  const seated: ScanChild[] = [];
  const seen = new Set<string>();
  for (const c of children) {
    if (c.status === 'lead') out.leads++;
    else if (c.status === 'past') out.past++;
    if (c.status !== 'enrolled') continue;
    if (c.private || !c.day || !c.time) {
      out.noSlot++;
      continue;
    }
    const phone = chats.get(c.ref)?.phone;
    if (!phone) {
      out.noPhone++;
      continue;
    }
    const key = `${phone}|${c.firstName.trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    seated.push(c);
    if (c.place) {
      const places = placesOfSlot.get(slotKey(c)) ?? new Map<string, number>();
      places.set(c.place, (places.get(c.place) ?? 0) + 1);
      placesOfSlot.set(slotKey(c), places);
    }
  }
  const usualPlace = (c: ScanChild) => {
    const places = [...(placesOfSlot.get(slotKey(c)) ?? new Map<string, number>())];
    places.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return places[0]?.[0] ?? UNKNOWN_PLACE;
  };
  const groups = new Set<string>();
  for (const c of seated) {
    const meta = chats.get(c.ref) as ScanChatMeta;
    const group = `${c.day} ${c.time} ${c.place ?? usualPlace(c)}`;
    groups.add(group);
    out.rows.push([
      c.firstName.trim(),
      c.lastName?.trim() ?? '',
      c.parentName?.trim() || meta.name.trim(),
      meta.phone as string,
      group,
    ]);
  }
  out.groups = groups.size;
  return out;
}

/** The roster as a sheet of the smart import, read by "Claude" with its columns already placed. */
export function rosterSheet(rows: string[][]): SmartSheet {
  return {
    key: 's1',
    fileName: 'WhatsApp',
    sheetName: null,
    headers: [...ROSTER_HEADERS],
    rows,
    kind: 'families',
    mapping: { ...ROSTER_MAPPING },
    by: 'ai',
    why: 'נקרא מהשיחות בווטסאפ: ילדים שלומדים היום, עם היום, השעה והמקום של השיעור',
    matched: [],
  };
}
