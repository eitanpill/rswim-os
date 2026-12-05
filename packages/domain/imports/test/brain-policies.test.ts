import { describe, expect, it } from 'vitest';
import {
  followups,
  IMPORT_MAX_QUESTIONS,
  IMPORT_NEEDS_NAMES,
  importQuestions,
  needsFrom,
} from '../src/brain-policies';
import type { PlannedGroup } from '../src/setup-policies';

const SHEETS = [
  { key: 's1', fileName: 'הורים.xlsx', sheetName: 'גיליון1' },
  { key: 's2', fileName: 'קבוצות.csv', sheetName: null },
];

const group = (over: Partial<PlannedGroup>): PlannedGroup => ({
  key: "g:ג' 17:00 אורי",
  text: "ג' 17:00 אורי",
  name: "ג' 17:00 אורי",
  children: 3,
  durationMin: 45,
  weekday: 2,
  startsAt: '17:00',
  venueId: 'v1',
  venueName: 'גבעת זאב',
  levelId: null,
  levelName: null,
  staffId: 'st1',
  staffName: 'אורי לוי',
  staffWord: 'אורי',
  groupId: null,
  groupName: null,
  missing: [],
  off: false,
  ...over,
});

describe('importQuestions', () => {
  it('asks about joins by name and instructors read from a first name', () => {
    const qs = importQuestions(
      {
        merges: [
          { key: 'name:4', row: 4, sheet: 's1', why: 'name', into: 'כהן' },
          { key: 'p2:5', row: 5, sheet: 's2', why: 'secondParent', into: 'לוי' },
          { key: 'name:9', row: 9, sheet: 's2', why: 'name', into: 'מזרחי' },
        ],
      },
      { groups: [group({})] },
      SHEETS,
      new Set(),
    );
    expect(qs).toEqual([
      {
        about: 'join',
        key: 'name:4',
        summary: {
          code: 'copilot.summary.importJoin',
          params: { into: 'כהן', sheet: 'גיליון1', row: 4 },
        },
      },
      {
        about: 'join',
        key: 'name:9',
        summary: {
          code: 'copilot.summary.importJoin',
          params: { into: 'מזרחי', sheet: 'קבוצות.csv', row: 9 },
        },
      },
      {
        about: 'staff',
        key: "g:ג' 17:00 אורי",
        summary: {
          code: 'copilot.summary.importStaff',
          params: { group: "ג' 17:00 אורי", word: 'אורי', staff: 'אורי לוי' },
        },
      },
    ]);
  });

  it('skips what the owner already undid, groups that are not opened, and sure readings', () => {
    const qs = importQuestions(
      { merges: [{ key: 'name:4', row: 4, sheet: 'gone', why: 'name', into: 'כהן' }] },
      {
        groups: [
          group({ groupId: 'g1' }),
          group({ off: true }),
          group({ missing: ['time'] }),
          group({ staffWord: null }),
          group({ staffName: null }),
        ],
      },
      SHEETS,
      new Set(['name:4']),
    );
    expect(qs).toEqual([]);
    // A sheet that is gone has no title.
    expect(
      importQuestions(
        { merges: [{ key: 'name:4', row: 4, sheet: 'gone', why: 'name', into: 'כהן' }] },
        null,
        SHEETS,
        new Set(),
      )[0]?.summary.params.sheet,
    ).toBe('');
  });

  it('asks at most the cap', () => {
    const merges = Array.from({ length: IMPORT_MAX_QUESTIONS + 3 }, (_, i) => ({
      key: `name:${i + 2}`,
      row: i + 2,
      sheet: 's1',
      why: 'name' as const,
      into: 'כהן',
    }));
    expect(importQuestions({ merges }, null, SHEETS, new Set())).toHaveLength(IMPORT_MAX_QUESTIONS);
  });
});

describe('needsFrom', () => {
  it('counts every line and names the first few', () => {
    const many = Array.from({ length: IMPORT_NEEDS_NAMES + 2 }, (_, i) => `ילד ${i}`);
    expect(needsFrom({ noPhone: ['כהן'], noGroup: many, idleStaff: [] })).toEqual({
      noPhone: { count: 1, names: ['כהן'] },
      noGroup: { count: many.length, names: many.slice(0, IMPORT_NEEDS_NAMES) },
      idleStaff: { count: 0, names: [] },
    });
  });
});

describe('followups', () => {
  it('proposes the app link to families with a phone and standing orders where the processor takes them', () => {
    expect(followups({ withPhone: 4, unsigned: 3, standingOrders: true })).toEqual([
      { what: 'invite', count: 4 },
      { what: 'mandate', count: 3 },
    ]);
    expect(followups({ withPhone: 4, unsigned: 3, standingOrders: false })).toEqual([
      { what: 'invite', count: 4 },
    ]);
    expect(followups({ withPhone: 0, unsigned: 0, standingOrders: true })).toEqual([]);
  });
});
