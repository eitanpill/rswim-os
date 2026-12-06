/** The import brain learns from the owner's corrections (stage ב׳ 5). Invented headers only. */
import { describe, expect, it } from 'vitest';
import {
  applyLearned,
  columnsKey,
  learnFrom,
  lessonsFrom,
  withShared,
  type SmartSheet,
  type TaughtSheet,
} from '../src';

const taught = (over: Partial<TaughtSheet>): TaughtSheet => ({
  headers: ['שם הילד', 'נייד', 'מספר חבר'],
  kind: 'families',
  mapping: { 0: 'childFullName', 1: 'phone', 2: '' },
  by: 'owner',
  ...over,
});

const sheet = (over: Partial<SmartSheet>): SmartSheet => ({
  key: 's1',
  fileName: 'x.xlsx',
  sheetName: null,
  headers: ['שם הילד', 'נייד', 'מספר חבר'],
  rows: [['רוני גל', '0507100001', '17']],
  kind: 'families',
  mapping: { 0: 'childFullName', 1: '', 2: 'notes' },
  by: 'rules',
  why: null,
  matched: [],
  ...over,
});

describe('learnFrom', () => {
  it('learns the kind of the same columns and each header’s field from the sheets the owner corrected, newest first', () => {
    const l = learnFrom([
      taught({}),
      // Older: the same columns once said nothing, and a header with another field.
      taught({ kind: 'skip', mapping: {} }),
      taught({ headers: ['נייד', 'שם', ''], mapping: { 0: 'email', 1: 'childFullName', 2: '' } }),
      // Not corrected: teaches nothing.
      taught({ headers: ['טלפון'], by: 'rules', mapping: { 0: 'phone' } }),
      // A field the kind does not have is not learned; a sheet with no headers has no signature.
      taught({ headers: ['קוד'], mapping: { 0: 'certLevel' } }),
      taught({ headers: [''], kind: 'staff', mapping: { 0: '' } }),
      // A column the saved mapping does not name is nothing.
      taught({ headers: ['הערה'], mapping: {} }),
    ]);
    expect(l.sheets.get(columnsKey(['מספר חבר', 'נייד', 'שם הילד']))).toBe('families');
    expect(l.sheets.has('')).toBe(false);
    expect(Object.fromEntries(l.columns.get('families') ?? [])).toEqual({
      'שם הילד': 'childFullName',
      נייד: 'phone',
      'מספר חבר': '',
      שם: 'childFullName',
      הערה: '',
    });
    expect(l.columns.get('staff')?.size).toBe(0);
  });
});

describe('applyLearned', () => {
  const kinds = ['families', 'staff'] as const;

  it('reads the columns as the owner taught, each field once, and says which', () => {
    const out = applyLearned(
      sheet({ mapping: { 0: 'childFullName', 1: '', 2: 'phone' } }),
      learnFrom([taught({})]),
      kinds,
    );
    expect(out.mapping).toEqual({ 0: 'childFullName', 1: 'phone', 2: '' });
    expect(out.taught).toEqual({ kind: false, headers: ['נייד', 'מספר חבר'] });
    expect(out.by).toBe('rules');
  });

  it('gives the same columns the kind she gave them, its columns guessed afresh, or nothing to import', () => {
    const asStaff = applyLearned(
      sheet({ headers: ['שם', 'טלפון'], rows: [['דנה לוי', '0507100002']] }),
      learnFrom([
        taught({ headers: ['טלפון', 'שם'], kind: 'staff', mapping: { 0: 'phone', 1: 'fullName' } }),
      ]),
      kinds,
    );
    expect(asStaff).toMatchObject({ kind: 'staff', by: 'rules', taught: { kind: true } });
    expect(asStaff.mapping).toEqual({ 0: 'fullName', 1: 'phone' });
    const skipped = applyLearned(
      sheet({}),
      learnFrom([taught({ kind: 'skip', mapping: {} })]),
      kinds,
    );
    expect(skipped).toMatchObject({ kind: 'skip', taught: { kind: true, headers: [] } });
  });

  it('leaves a sheet she taught nothing new about, or a kind the business does not have', () => {
    const s = sheet({ mapping: { 0: 'childFullName', 1: 'phone', 2: '' } });
    expect(applyLearned(s, learnFrom([taught({})]), kinds)).toBe(s);
    expect(applyLearned(s, learnFrom([]), kinds)).toBe(s);
    const divers = learnFrom([
      taught({ kind: 'divers', mapping: { 0: 'fullName', 1: 'phone', 2: '' } }),
    ]);
    expect(applyLearned(s, divers, kinds)).toBe(s);
    const skip = sheet({ kind: 'skip', mapping: { 0: '', 1: '', 2: '' } });
    expect(applyLearned(skip, learnFrom([taught({ kind: 'skip', mapping: {} })]), kinds)).toBe(
      skip,
    );
  });
});

describe('applyLearned on a sheet whose mapping leaves a column out', () => {
  it('reads that column as nothing unless she taught it', () => {
    const out = applyLearned(
      sheet({
        headers: ['שם הילד', 'נייד', 'עיר', 'טלפון נוסף'],
        mapping: { 0: 'childFullName', 3: 'phone' },
      }),
      learnFrom([taught({})]),
      ['families'],
    );
    // What she taught wins the field: the other column guessed as the phone is nothing now.
    expect(out.mapping).toEqual({ 0: 'childFullName', 1: 'phone', 2: '', 3: '' });
  });
});

describe('lessons shared with other schools (stage ב׳ 5b)', () => {
  it('shares only the headers the owner gave a field, words only, newest first, once per kind', () => {
    expect(
      lessonsFrom([
        taught({}),
        // Older: the same header with another field; a number, an hour and a lone letter are not shared.
        taught({
          headers: ['נייד', 'שלישי 17.00', 'א'],
          mapping: { 0: 'email', 1: 'notes', 2: 'notes' },
        }),
        // Not corrected, or a skipped sheet, or a field the kind does not have: nothing.
        taught({ headers: ['טלפון'], by: 'rules', mapping: { 0: 'phone' } }),
        taught({ kind: 'skip', mapping: { 0: 'phone' } }),
        taught({ headers: ['קוד'], mapping: { 0: 'certLevel' } }),
        taught({ headers: ['הערה'], mapping: {} }),
        taught({ headers: ['טלפון'], kind: 'staff', mapping: { 0: 'phone' } }),
      ]),
    ).toEqual([
      { kind: 'families', header: 'שם הילד', field: 'childFullName' },
      { kind: 'families', header: 'נייד', field: 'phone' },
      { kind: 'staff', header: 'טלפון', field: 'phone' },
    ]);
  });

  it('reads a header the way other schools taught it only where the school taught nothing for it', () => {
    const own = learnFrom([taught({ headers: ['נייד'], mapping: { 0: 'phone' } })]);
    const learned = withShared(own, [
      { kind: 'families', header: 'נייד', field: 'email' },
      { kind: 'families', header: 'מספר חבר', field: 'group' },
      // A field the kind does not have, and a kind the platform no longer knows, are left out.
      { kind: 'families', header: 'קוד', field: 'certLevel' },
      { kind: 'gone' as 'families', header: 'x', field: 'phone' },
    ]);
    const s = applyLearned(sheet({}), learned, ['families']);
    expect(s.mapping).toEqual({ 0: 'childFullName', 1: 'phone', 2: 'group' });
    expect(s.taught).toEqual({ kind: false, headers: ['נייד', 'מספר חבר'], others: ['מספר חבר'] });
    // A skipped sheet takes nothing from others.
    expect(applyLearned(sheet({ kind: 'skip', mapping: {} }), learned, ['families'])).toEqual(
      sheet({ kind: 'skip', mapping: {} }),
    );
  });
});
