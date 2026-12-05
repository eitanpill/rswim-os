import { describe, expect, it } from 'vitest';
import {
  findHeaderRow,
  headerRowScore,
  isContact,
  readSectionRow,
  SECTION_GROUP_HEADER,
  shapeSheet,
} from '../src/layout-policies';

// Fake people only: the shape is taken from how schools keep their rosters, never their data.
const ROSTER = [
  ['', '', '', 'שיעורי שחייה 2026-2027'],
  ['שולם', 'שם הילד', 'שם ההורה', 'טלפון', 'גיל', 'מין', 'סוג מנוי', 'יום ראשון'],
  ['', '', '', '', '', '', 'קבוצת מתחילים - בנות', '16:20'],
  ['TRUE', 'נועה כהן', 'דנה כהן', 'dana@example.com', '0501111111', 'נקבה', 'מנוי שנתי', '1'],
  ['', '', '', '', '', '', '', '2'],
  ['FALSE', '', '', '', '', '', '', '3'],
  ['TRUE', 'מאיה לוי', 'רון לוי', 'ron@example.com', '0502222222', 'נ', 'מנוי שנתי', '4'],
  [],
  ['', '', '', '', '', '', 'סוג מנוי', 'יום שני'],
  ['', '', '', '', '', '', 'קבוצת מתקדמים', '17:00'],
  ['TRUE', 'יואב בר', 'שירה בר', 'shira@example.com', '503333333', 'זכר', 'מנוי שנתי', '1'],
  ['', '', '', '', '', '', 'שיעור פרטי'],
  ['TRUE', 'אורי בר', 'שירה בר', 'shira@example.com', '503333333', 'זכר', 'פרטי', 'יום חמישי'],
];

describe('isContact', () => {
  it('knows a phone or an email, with or without the leading 0', () => {
    expect(isContact('050-123-4567')).toBe(true);
    expect(isContact('501234567')).toBe(true);
    expect(isContact('a@b.co')).toBe(true);
    expect(isContact('')).toBe(false);
    expect(isContact('16:20')).toBe(false);
    expect(isContact('123456789')).toBe(false);
  });
});

describe('the header row', () => {
  it('scores exact field names over words inside longer headers', () => {
    expect(headerRowScore(['טלפון', '', 'שם הילד'])).toBe(2);
    expect(headerRowScore(['טלפון של ההורה'])).toBe(0.5);
    expect(headerRowScore(['שיעורי שחייה 2026-2027'])).toBe(0.5);
    expect(headerRowScore(['רשימה לשנת 2026'])).toBe(0);
  });
  it('skips a title above the header', () => {
    expect(findHeaderRow(ROSTER.slice(0, 4))).toBe(1);
  });
  it('is the first row when nothing reads like a header and it is not a person', () => {
    expect(
      findHeaderRow([
        ['א', 'ב'],
        ['ג', '0501111111'],
      ]),
    ).toBe(0);
  });
  it('is none when the first row is already a person', () => {
    expect(findHeaderRow([['נועה', 'דנה', '0501111111']])).toBeNull();
    expect(findHeaderRow([])).toBe(0);
  });
});

describe('section rows', () => {
  const headers = ['שם', 'טלפון', 'סוג מנוי', 'יום ראשון'];
  it('reads a name and an hour, or a new day, and skips cells that repeat the header', () => {
    expect(readSectionRow(['', '', 'קבוצת מתחילים', '16:20'], headers, false)).toEqual({
      day: null,
      time: '16:20',
      name: 'קבוצת מתחילים',
    });
    expect(readSectionRow(['', '', 'סוג מנוי', 'יום שני'], headers, false)).toEqual({
      day: 'יום שני',
      time: null,
      name: null,
    });
    expect(readSectionRow(['יום שלישי', '17.00', '18:00'], headers, false)).toEqual({
      day: 'יום שלישי',
      time: '17:00',
      name: null,
    });
  });
  it('takes a row of words for a section only once the sheet has sections', () => {
    expect(readSectionRow(['שיעור פרטי'], headers, false)).toBeNull();
    expect(readSectionRow(['שיעור פרטי'], headers, true)).toEqual({
      day: null,
      time: null,
      name: 'שיעור פרטי',
    });
    expect(readSectionRow(['3'], headers, true)).toBeNull();
  });
  it('is never a row with a person, more than three cells, or nothing', () => {
    expect(readSectionRow(['16:20', '0501111111'], headers, true)).toBeNull();
    expect(readSectionRow(['16:20', 'א', 'ב', 'ג'], headers, true)).toBeNull();
    expect(readSectionRow(['', ''], headers, true)).toBeNull();
  });
});

describe('shapeSheet', () => {
  it('reads a roster in sections into rows with their group and their row in the sheet', () => {
    const s = shapeSheet(ROSTER);
    expect(s).not.toBeNull();
    const shaped = s as NonNullable<typeof s>;
    expect(shaped.headerRow).toBe(2);
    expect(shaped.headers).toEqual([
      'שולם',
      'שם הילד',
      'שם ההורה',
      'טלפון',
      'גיל',
      'מין',
      'סוג מנוי',
      'יום ראשון',
      SECTION_GROUP_HEADER,
    ]);
    expect(shaped.rows.map((r) => [r[1], r[8]])).toEqual([
      ['נועה כהן', 'יום ראשון 16:20 קבוצת מתחילים - בנות'],
      ['מאיה לוי', 'יום ראשון 16:20 קבוצת מתחילים - בנות'],
      ['יואב בר', 'יום שני 17:00 קבוצת מתקדמים'],
      ['אורי בר', 'יום שני שיעור פרטי'],
    ]);
    expect(shaped.rowNumbers).toEqual([4, 7, 11, 13]);
    expect(shaped.sections).toBe(4);
  });
  it('reads a list with no header row as columns #1, #2, …', () => {
    const s = shapeSheet([
      ['נועה כהן', 'דנה כהן', 'dana@example.com', '0501111111', 'נ'],
      ['יואב בר', 'שירה בר', 'shira@example.com', '0503333333'],
    ]);
    expect(s?.headers).toEqual(['#1', '#2', '#3', '#4', '#5']);
    expect(s?.rows).toHaveLength(2);
    expect(s?.rows[1]).toEqual(['יואב בר', 'שירה בר', 'shira@example.com', '0503333333', '']);
    expect(s?.headerRow).toBeNull();
  });
  it('keeps a plain sheet as it was, with no group column', () => {
    const s = shapeSheet([
      ['שם', 'נייד', ''],
      ['דנה', '0501111111', ''],
    ]);
    expect(s?.headers).toEqual(['שם', 'נייד']);
    expect(s?.rows).toEqual([['דנה', '0501111111']]);
    expect(s?.rowNumbers).toEqual([2]);
  });
  it('leaves the group empty for rows above the first section, and reads cells a sheet skipped', () => {
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [, 'דנה', '0501111111'] as unknown as string[];
    const s = shapeSheet([
      ['', 'שם', 'נייד'],
      sparse,
      ['', 'קבוצה א', '16:20'],
      ['', 'רון', '0502222222'],
    ]);
    expect(s?.rows).toEqual([
      ['', 'דנה', '0501111111', ''],
      ['', 'רון', '0502222222', '16:20 קבוצה א'],
    ]);
  });
  it('gives nothing for an empty sheet or one of empty seats only', () => {
    expect(shapeSheet([[], ['', '']])).toBeNull();
    expect(
      shapeSheet([
        ['שם', 'טלפון'],
        ['', '1'],
        ['FALSE', '2'],
      ]),
    ).toBeNull();
    expect(
      shapeSheet([
        ['שם', 'טלפון'],
        ['', '0501111111'],
      ])?.rows,
    ).toEqual([['', '0501111111']]);
  });
});
