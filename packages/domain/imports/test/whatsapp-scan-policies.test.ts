/** The WhatsApp scan's roster: which children become rows, the place of each slot, and the sheet it makes. */
import { describe, expect, it } from 'vitest';
import {
  ROSTER_HEADERS,
  rosterOfScan,
  rosterSheet,
  UNKNOWN_PLACE,
  type ScanChatMeta,
  type ScanChild,
} from '../src/whatsapp-scan-policies';

const child = (over: Partial<ScanChild>): ScanChild => ({
  ref: 1,
  firstName: 'נועה',
  lastName: null,
  parentName: null,
  status: 'enrolled',
  day: 'ראשון',
  time: '16:20',
  place: null,
  private: false,
  ...over,
});

const chats = new Map<number, ScanChatMeta>([
  [1, { phone: '+972501111111', name: 'דנה כהן' }],
  [2, { phone: '+972502222222', name: ' משה לוי ' }],
  [3, { phone: null, name: 'בלי טלפון' }],
]);

describe('the WhatsApp scan’s roster', () => {
  it('seats the children who attend with a weekly slot, one row each, the slot’s usual place when none is said', () => {
    const r = rosterOfScan(
      [
        child({ ref: 1, firstName: ' נועה ', lastName: ' כהן ', place: 'אפרת' }),
        child({ ref: 1, firstName: 'נועה', place: 'הר חומה' }),
        child({ ref: 2, firstName: 'יואב', parentName: ' שרה לוי ' }),
        child({ ref: 2, firstName: 'תמר', day: 'שני', time: '17:00' }),
        child({ ref: 2, firstName: 'איתי', place: 'אפרת' }),
      ],
      chats,
    );
    expect(r.rows).toEqual([
      ['נועה', 'כהן', 'דנה כהן', '+972501111111', 'ראשון 16:20 אפרת'],
      ['יואב', '', 'שרה לוי', '+972502222222', 'ראשון 16:20 אפרת'],
      ['תמר', '', 'משה לוי', '+972502222222', `שני 17:00 ${UNKNOWN_PLACE}`],
      ['איתי', '', 'משה לוי', '+972502222222', 'ראשון 16:20 אפרת'],
    ]);
    expect(r.groups).toBe(2);
  });

  it('breaks a tie between places by name', () => {
    const r = rosterOfScan(
      [
        child({ ref: 1, firstName: 'א', place: 'ורט' }),
        child({ ref: 2, firstName: 'ב', place: 'אפרת' }),
        child({ ref: 2, firstName: 'ג' }),
      ],
      chats,
    );
    expect(r.rows.map((x) => x[4])).toEqual([
      'ראשון 16:20 ורט',
      'ראשון 16:20 אפרת',
      'ראשון 16:20 אפרת',
    ]);
  });

  it('counts, and leaves out, the rest: no slot, private, no phone, leads, past and unclear', () => {
    const r = rosterOfScan(
      [
        child({ day: null }),
        child({ time: null }),
        child({ private: true }),
        child({ ref: 3 }),
        child({ ref: 9 }),
        child({ status: 'lead' }),
        child({ status: 'past' }),
        child({ status: 'other' }),
      ],
      chats,
    );
    expect(r).toEqual({ rows: [], groups: 0, noSlot: 3, noPhone: 2, leads: 1, past: 1 });
  });

  it('makes one families sheet with its columns placed', () => {
    const sheet = rosterSheet([['נועה', '', 'דנה', '+972501111111', 'ראשון 16:20 אפרת']]);
    expect(sheet).toMatchObject({
      kind: 'families',
      by: 'ai',
      headers: [...ROSTER_HEADERS],
      mapping: {
        '0': 'childFirstName',
        '1': 'childLastName',
        '2': 'parentFullName',
        '3': 'phone',
        '4': 'group',
      },
    });
    expect(sheet.rows).toHaveLength(1);
  });
});
