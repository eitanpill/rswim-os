/** The import brain reading every row: which rows go, tokenised, in batches; and what comes back, checked. */
import { describe, expect, it } from 'vitest';
import { ContactTokens } from '../src/catalog-policies';
import {
  dobFromAge,
  readAge,
  rowAge,
  rowPaid,
  rowPlan,
  FACTS_PER_ROW,
  FACT_LENGTH,
  factSummary,
  rowBatches,
  rowFactsFrom,
  rowId,
  rowLevel,
  rowNote,
  rowWait,
  weekdaysIn,
  sheetsForRowReading,
  withRowFacts,
} from '../src/row-policies';
import type { SmartSheet } from '../src/smart-policies';

const sheet = (over: Partial<SmartSheet> = {}): SmartSheet => ({
  key: 's1',
  fileName: 'old.xlsx',
  sheetName: 'רשימה',
  headers: ['שם הילד', 'טלפון', 'סוג מנוי', 'הערות'],
  rows: [
    ['נועה כהן', '050-1234567', 'כרטיסייה', 'מחכה לטופס של האחות, טל 052-7654321'],
    ['', '', '', ''],
    ['יואב לוי', '0501234567', '', ''],
  ],
  kind: 'families',
  mapping: { 0: 'childFullName', 1: 'phone', 2: '', 3: '' },
  by: 'rules',
  why: null,
  matched: [],
  ...over,
});

describe('which sheets are read row by row', () => {
  it('takes sheets of people with a filled column that is no field', () => {
    const full = sheet({ mapping: { 0: 'childFullName', 1: 'phone', 2: 'level', 3: 'balance' } });
    const empty = sheet({ rows: [['נועה', '050', '', '']], key: 's2' });
    const skip = sheet({ kind: 'skip', key: 's3' });
    const short = sheet({ key: 's4', rows: [['נועה']] });
    const notes = sheet({
      key: 's5',
      mapping: { 0: 'childFullName', 1: 'phone', 2: 'level', 3: 'notes' },
    });
    expect(
      sheetsForRowReading([sheet(), full, empty, skip, short, notes]).map((s) => s.key),
    ).toEqual(['s1', 's5']);
  });
});

describe('the batches for Claude', () => {
  it('sends filled cells only, phones as tokens that match across rows and sheets, and roles', () => {
    const tokens = new ContactTokens();
    const other = sheet({
      key: 's2',
      sheetName: null,
      rows: [['דני', '+972501234567', 'חודשי', 'x']],
      aiElsewhere: { 3: 'note' },
    });
    const { batches, left } = rowBatches([sheet(), other], tokens, 'swim');
    expect(left).toBe(0);
    expect(batches).toHaveLength(2);
    const [a, b] = batches as [(typeof batches)[0], (typeof batches)[0]];
    expect(a.sheetTitle).toBe('old.xlsx · רשימה');
    expect(b.sheetTitle).toBe('old.xlsx');
    expect(a.columns.map((c) => c.role)).toEqual(['childFullName', 'phone', 'pricePlan', 'note']);
    expect(b.columns.map((c) => c.role)).toEqual(['childFullName', 'phone', 'pricePlan', 'note']);
    expect(a.rows).toEqual([
      {
        id: 's1:0',
        cells: {
          0: 'נועה כהן',
          1: '[phone#1]',
          2: 'כרטיסייה',
          3: 'מחכה לטופס של האחות, טל [phone#2]',
        },
      },
      { id: 's1:2', cells: { 0: 'יואב לוי', 1: '[phone#1]' } },
    ]);
    expect(b.rows[0]?.cells[1]).toBe('[phone#1]');
    expect(JSON.stringify(batches)).not.toMatch(/\d{7}/);
  });

  it('splits by size and stops at the limit, counting what was left', () => {
    const rows = Array.from({ length: 5 }, (_, i) => [`ילד ${i}`, '', 'x', '']);
    const headers = ['שם הילד', 'טלפון', 'משהו', 'הערות'];
    const { batches, left } = rowBatches(
      [sheet({ rows, headers }), sheet({ key: 's2', rows })],
      new ContactTokens(),
      'swim',
      7,
      2,
    );
    expect(batches.map((b) => b.rows.length)).toEqual([2, 2, 1, 2]);
    expect(batches.map((b) => b.sheetKey)).toEqual(['s1', 's1', 's1', 's2']);
    expect(left).toBe(3);
    expect(batches[0]?.columns[2]?.role).toBe('');
  });
});

describe('what Claude says back', () => {
  const tokens = new ContactTokens();
  const { batches } = rowBatches([sheet()], tokens, 'swim');

  it('keeps sent rows and known places, puts the tokens back, drops empty and repeated facts', () => {
    const facts = rowFactsFrom(
      [
        {
          id: 's1:0',
          facts: [
            { place: 'consent', text: 'מחכה לטופס הבריאות של האחות', column: 3 },
            { place: 'consent', text: 'מחכה לטופס הבריאות של האחות', column: 3 },
            { place: 'note', text: 'אמא בטלפון [phone#2] ', column: 99 },
            { place: 'note', text: 'טוקן לא ידוע [phone#9]', column: 1.5 },
            { place: 'diver', text: 'לא לעסק הזה' },
            { place: 'note', text: '   ', column: null },
            { place: 'pricePlan', text: 'x'.repeat(300), column: -1 },
          ],
        },
        { id: 's1:2', facts: [{ place: 'moon', text: 'x' }] },
        { id: 's9:0', facts: [{ place: 'note', text: 'x' }] },
      ],
      batches,
      tokens,
      'swim',
    );
    expect(facts).toEqual({
      s1: {
        0: [
          { place: 'consent', text: 'מחכה לטופס הבריאות של האחות', column: 3 },
          { place: 'note', text: 'אמא בטלפון 052-7654321' },
          { place: 'note', text: 'טוקן לא ידוע [phone#9]' },
          { place: 'pricePlan', text: 'x'.repeat(FACT_LENGTH) },
        ],
      },
    });
  });

  it('keeps at most a handful of facts per row', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ place: 'note', text: `f${i}` }));
    const facts = rowFactsFrom([{ id: rowId('s1', 0), facts: many }], batches, tokens, 'swim');
    expect(facts.s1?.['0']).toHaveLength(FACTS_PER_ROW);
  });
});

describe('the owner’s summary of a sheet', () => {
  it('counts rows by place, most first, with the first examples and the sheet’s row numbers', () => {
    const rowFacts = {
      0: [
        { place: 'note' as const, text: 'a' },
        { place: 'consent' as const, text: 'b' },
      ],
      1: [{ place: 'note' as const, text: 'c' }],
      2: [{ place: 'note' as const, text: 'd' }],
    };
    expect(factSummary({ rowFacts }, 2)).toEqual([
      {
        place: 'note',
        rows: 3,
        examples: [
          { row: 2, text: 'a' },
          { row: 3, text: 'c' },
        ],
      },
      { place: 'consent', rows: 1, examples: [{ row: 2, text: 'b' }] },
    ]);
    expect(factSummary({ rowFacts, rowNumbers: [5, 9, 12] })[0]?.examples[0]?.row).toBe(5);
    expect(factSummary({})).toEqual([]);
  });
});

describe('the sheets with their rows read', () => {
  it('adds facts and the rows read to sheets that had rows sent, and leaves the others', () => {
    const tokens = new ContactTokens();
    const a = sheet();
    const b = sheet({ key: 's2' });
    const c = sheet({ key: 's3' });
    const { batches } = rowBatches([a, b], tokens, 'swim');
    const facts = { s1: { 0: [{ place: 'note' as const, text: 'x' }] } };
    const out = withRowFacts([a, b, c], facts, batches);
    expect(out[0]).toMatchObject({ rowFacts: facts.s1, rowsRead: 2 });
    expect(out[1]).toMatchObject({ rowFacts: {}, rowsRead: 2 });
    expect(out[2]).toBe(c);
  });
});

describe('what a row keeps as a note on saving', () => {
  it('keeps the notes column, place columns by header, and facts no such column gave', () => {
    const s = sheet({
      headers: ['שם הילד', 'טלפון', 'סוג מנוי', 'הערות', 'משהו', ''],
      mapping: { 0: 'childFullName', 1: 'phone', 2: '', 3: 'notes', 4: '', 5: '' },
      aiElsewhere: { 5: 'age' },
      rows: [['נועה', '050', 'כרטיסייה', 'מחכה לטופס', 'בגדי ים', '6'], ['יואב'], []],
      rowFacts: {
        0: [
          { place: 'consent', text: 'מחכה לטופס הבריאות', column: 3 },
          { place: 'preferredTime', text: 'מעדיפים שלישי', column: 4 },
          { place: 'note', text: 'מחכה לטופס' },
          { place: 'privateLesson', text: 'רוצים גם פרטי' },
        ],
      },
    });
    expect(rowNote(s, 0, 'swim')).toBe(
      'סוג מנוי: כרטיסייה\nמחכה לטופס\n6\nמעדיפים שלישי\nרוצים גם פרטי',
    );
    expect(rowNote(s, 1, 'swim')).toBeNull();
    expect(rowNote(s, 5, 'swim')).toBeNull();
  });
});

describe('the places filled on saving', () => {
  it('reads weekdays out of Hebrew words', () => {
    expect(weekdaysIn('מעדיפים שני או ברביעי, ימי חמישי')).toEqual([1, 3, 4]);
    expect(weekdaysIn('יום ראשון/שלישי')).toEqual([0, 2]);
    expect(weekdaysIn('שישי-שישי')).toEqual([5]);
    expect(weekdaysIn('בבוקר')).toEqual([]);
  });

  const s = sheet({
    headers: ['שם הילד', 'טלפון', 'רשימת המתנה', 'רקע בשחייה', 'יום מועדף'],
    mapping: { 0: 'childFullName', 1: 'phone', 2: '', 3: '', 4: '' },
    rows: [
      ['נועה', '050', 'כן', 'מתקדמת', ''],
      ['יואב', '050', '', '', ''],
      ['דני', '050', '', '', ''],
    ],
    rowFacts: {
      0: [{ place: 'preferredTime', text: 'כן' }],
      2: [
        { place: 'preferredTime', text: 'מעדיפים שלישי' },
        { place: 'note', text: 'אחר' },
      ],
    },
  });

  it('puts a row on the waiting list from its column or from what Claude read', () => {
    expect(rowWait(s, 0, 'swim')).toEqual({ weekdays: [], note: 'כן' });
    expect(rowWait(s, 1, 'swim')).toBeNull();
    expect(rowWait(s, 2, 'swim')).toEqual({ weekdays: [2], note: 'מעדיפים שלישי' });
    expect(rowWait(sheet(), 7, 'swim')).toBeNull();
  });

  it('reads a level from the swimming background column', () => {
    expect(rowLevel(s, 0, 'swim')).toBe('מתקדמת');
    expect(rowLevel(s, 9, 'swim')).toBe('');
    expect(rowLevel(sheet(), 0, 'swim')).toBe('');
  });

  it('reads an age the way it is written and turns it into an approximate birth date', () => {
    expect(readAge('7')).toBe(7);
    expect(readAge('בן 7 וחצי')).toBe(7.5);
    expect(readAge('6.5')).toBe(6.5);
    expect(readAge('0')).toBeNull();
    expect(readAge('אין')).toBeNull();
    expect(dobFromAge(7, '2026-12-06')).toBe('2019-06-01');
    expect(dobFromAge(7.5, '2026-12-06')).toBe('2018-12-01');
    expect(dobFromAge(4, '2027-01-15')).toBe('2022-07-01');
    const a = sheet({
      headers: ['שם הילד', 'טלפון', 'גיל'],
      mapping: { 0: 'childFullName', 1: 'phone', 2: '' },
      rows: [
        ['נועה', '050', 'בת 8'],
        ['יואב', '050', 'לא ידוע'],
        ['דני', '050', ''],
      ],
      rowFacts: { 1: [{ place: 'age', text: 'בן 5' }], 2: [{ place: 'note', text: 'אחר' }] },
    });
    expect(rowAge(a, 0, 'swim')).toBe(8);
    expect(rowAge(a, 1, 'swim')).toBe(5);
    expect(rowAge(a, 2, 'swim')).toBeNull();
    expect(rowAge(a, 9, 'swim')).toBeNull();
  });

  it('reads a subscription with its price, and a paid tick', () => {
    const p = sheet({
      headers: ['שם הילד', 'טלפון', 'סוג מנוי', 'מחיר מנוי', 'שולם'],
      mapping: { 0: 'childFullName', 1: 'phone', 2: '', 3: '', 4: '' },
      rows: [
        ['נועה', '050', 'שנתי 2,400 ש"ח', '', 'כן'],
        ['יואב', '050', '2 פעמים בשבוע', '', 'לא'],
        ['דני', '050', '', '', ''],
        ['רון', '050', 'כרטיסייה 12 שיעורים', '', 'V'],
        ['גל', '050', 'חודשי 35 ₪', '', ''],
      ],
      rowFacts: {
        1: [{ place: 'pricePlan', text: '350.50' }],
        2: [{ place: 'paymentStatus', text: 'שולם' }],
      },
    });
    expect(rowPlan(p, 0, 'swim')).toEqual({ label: 'שנתי', amountAgorot: 240000 });
    expect(rowPlan(p, 1, 'swim')).toEqual({ label: '2 פעמים בשבוע', amountAgorot: 35050 });
    expect(rowPlan(p, 2, 'swim')).toBeNull();
    expect(rowPlan(p, 3, 'swim')).toEqual({ label: 'כרטיסייה 12 שיעורים', amountAgorot: null });
    expect(rowPlan(p, 4, 'swim')).toEqual({ label: 'חודשי', amountAgorot: 3500 });
    const onlyPrice = sheet({ ...p, rows: [['נועה', '050', '300', '400', '']] });
    expect(rowPlan(onlyPrice, 0, 'swim')).toEqual({ label: null, amountAgorot: 30000 });
    expect([0, 1, 2, 3, 4].map((i) => rowPaid(p, i, 'swim'))).toEqual([
      true,
      false,
      true,
      true,
      false,
    ]);
  });
});
