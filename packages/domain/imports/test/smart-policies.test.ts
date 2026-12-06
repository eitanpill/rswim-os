/**
 * The smart import's pure part: telling what each sheet holds, taking Claude's reading, the owner's corrections, and
 * one plan for every sheet of a kind. All names and phones are invented.
 */
import { describe, expect, it } from 'vitest';
import type { ImportMapping } from '@rswim/contracts';
import {
  columnShare,
  combineSheets,
  familyPhones,
  fitToContent,
  guessMapping,
  correctSheet,
  planSmart,
  readSheetByRules,
  refOf,
  sheetFit,
  withVerdict,
  type ImportContext,
  type SmartSheet,
} from '../src';

const CTX: ImportContext = {
  phones: new Set(['+972501111111']),
  levels: new Map(),
  groups: new Map(),
  today: '2026-12-05',
};

const sheet = (over: Partial<SmartSheet> & Pick<SmartSheet, 'headers' | 'rows'>): SmartSheet => {
  const { headers } = over;
  return {
    key: 's1',
    fileName: 'old.xlsx',
    sheetName: null,
    kind: 'skip',
    mapping: Object.fromEntries(headers.map((_, i) => [String(i), ''])) as ImportMapping,
    by: 'rules',
    why: null,
    matched: [],
    ...over,
  };
};

describe('sheetFit', () => {
  it('counts exact headers, telling fields and a sheet name that names the kind', () => {
    const plain = sheetFit('staff', ['שם מלא', 'טלפון'], null);
    const named = sheetFit('staff', ['שם מלא', 'טלפון'], 'רשימת מדריכים');
    expect(named.score).toBe(plain.score + 4);
    expect(plain.valid).toBe(true);
    const telling = sheetFit('staff', ['שם מלא', 'טלפון', 'סוג העסקה'], null);
    expect(telling.score).toBeGreaterThan(plain.score + 2);
    expect(telling.matched).toContain('סוג העסקה');
  });

  it('is not valid without the columns the kind needs', () => {
    expect(sheetFit('families', ['שם הילד'], null).valid).toBe(false);
    expect(sheetFit('families', ['שם הילד', 'טלפון'], '').valid).toBe(true);
  });

  it('scores a header that only contains a synonym lower than an exact one', () => {
    const exact = sheetFit('staff', ['טלפון'], null).score;
    const contains = sheetFit('staff', ['טלפון של המדריך'], null).score;
    expect(contains).toBeLessThan(exact);
  });
});

describe('readSheetByRules', () => {
  it('picks families when child and parent columns are there, and is sure', () => {
    const r = readSheetByRules(['families', 'staff'], ['שם הילד', 'שם הורה', 'טלפון'], null);
    expect(r).toMatchObject({ kind: 'families', sure: true });
    expect(r.matched).toEqual(['שם הילד', 'שם הורה', 'טלפון']);
  });

  it('is not sure when two kinds fit about as well', () => {
    const r = readSheetByRules(['divers', 'staff'], ['שם מלא', 'טלפון'], null);
    expect(r.sure).toBe(false);
  });

  it('is sure with one fitting kind, and a sheet name decides between close ones', () => {
    expect(readSheetByRules(['staff'], ['שם מלא', 'טלפון'], null).sure).toBe(true);
    const r = readSheetByRules(['divers', 'staff'], ['שם מלא', 'טלפון'], 'צוות');
    expect(r).toMatchObject({ kind: 'staff', sure: true });
  });

  it('skips a sheet no kind fits, unsure', () => {
    const r = readSheetByRules(['families', 'staff'], ['מחיר', 'תיאור'], 'מחירון');
    expect(r).toEqual({ kind: 'skip', mapping: { 0: '', 1: '' }, sure: false, matched: [] });
  });
});

describe('withVerdict', () => {
  const families = sheet({
    headers: ['שם הילד', 'טלפון', 'עמודה מוזרה'],
    rows: [],
    kind: 'families',
    mapping: { 0: 'childFullName', 1: 'phone', 2: '' },
  });
  const kinds = ['families', 'staff'] as const;

  it("keeps Claude's places for the columns no field took", () => {
    const r = withVerdict(
      families,
      true,
      { kind: 'families', columns: {}, why: 'x', elsewhere: { 2: 'pricePlan' } },
      kinds,
    );
    expect(r.aiElsewhere).toEqual({ 2: 'pricePlan' });
    expect(
      withVerdict(families, true, { kind: 'families', columns: {}, why: 'x', elsewhere: {} }, kinds)
        .aiElsewhere,
    ).toBeUndefined();
  });
  it('leaves the sheet as it is without a verdict or with a kind the business lacks', () => {
    expect(withVerdict(families, true, undefined, kinds)).toBe(families);
    expect(withVerdict(families, false, { kind: 'divers', columns: {}, why: 'x' }, kinds)).toBe(
      families,
    );
  });

  it('where the rules were sure, keeps the kind and fills only empty columns', () => {
    const r = withVerdict(
      families,
      true,
      { kind: 'families', columns: { 0: 'parentFullName', 2: 'notes' }, why: ' רשימת ילדים ' },
      kinds,
    );
    expect(r.mapping).toEqual({ 0: 'childFullName', 1: 'phone', 2: 'notes' });
    expect(r).toMatchObject({ kind: 'families', by: 'rules', why: 'רשימת ילדים' });
  });

  it('where the rules were sure and Claude disagrees, keeps the rules and notes what Claude said', () => {
    const r = withVerdict(families, true, { kind: 'staff', columns: {}, why: '' }, kinds);
    expect(r).toMatchObject({ kind: 'families', mapping: families.mapping, why: null });
    const skipped = { ...families, kind: 'skip' as const };
    expect(withVerdict(skipped, true, { kind: 'skip', columns: {}, why: 'ריק' }, kinds).why).toBe(
      'ריק',
    );
  });

  it('where the rules were unsure, takes Claude’s kind and columns after the exact rule matches', () => {
    const unsure = sheet({ headers: ['שם', 'נייד', 'שכר'], rows: [] });
    const r = withVerdict(
      unsure,
      false,
      {
        kind: 'staff',
        columns: { 0: 'fullName', 2: 'employmentType', 9: 'notes' },
        why: 'מדריכים',
      },
      kinds,
    );
    expect(r).toMatchObject({ kind: 'staff', by: 'ai', why: 'מדריכים' });
    expect(r.mapping[0]).toBe('fullName');
    expect(r.mapping[1]).toBe('phone');
    expect(r.mapping[2]).toBe('employmentType');
    expect(r.mapping[9]).toBeUndefined();
  });

  it('never uses a field twice or one the kind lacks', () => {
    const unsure = sheet({ headers: ['טלפון', 'עוד טלפון', 'x'], rows: [] });
    const r = withVerdict(
      unsure,
      false,
      { kind: 'staff', columns: { 1: 'phone', 2: 'childDob' }, why: '' },
      kinds,
    );
    expect(r.mapping).toEqual({ 0: 'phone', 1: '', 2: '' });
  });

  it('takes Claude’s "skip"', () => {
    const r = withVerdict(families, false, { kind: 'skip', columns: {}, why: 'מחירון' }, kinds);
    expect(r).toMatchObject({ kind: 'skip', by: 'ai', matched: [] });
  });
});

describe('correctSheet', () => {
  const s = sheet({
    headers: ['שם מלא', 'טלפון'],
    rows: [],
    kind: 'staff',
    mapping: { 0: 'fullName', 1: '' },
  });

  it('guesses the columns afresh for another kind', () => {
    const r = correctSheet(s, 'divers', null);
    expect(r).toMatchObject({
      kind: 'divers',
      by: 'owner',
      mapping: { 0: 'fullName', 1: 'phone' },
    });
  });

  it('keeps the columns when only the same kind is saved, and takes the owner’s columns', () => {
    expect(correctSheet(s, 'staff', null).mapping).toEqual(s.mapping);
    expect(correctSheet(s, 'staff', { 0: 'firstName', 1: 'phone' }).mapping).toEqual({
      0: 'firstName',
      1: 'phone',
    });
  });

  it('clears the columns of a sheet set to "skip"', () => {
    expect(correctSheet(s, 'skip', null)).toMatchObject({
      kind: 'skip',
      mapping: { 0: '', 1: '' },
    });
  });
});

describe('combineSheets and planSmart', () => {
  const groupA = sheet({
    key: 's1',
    sheetName: "ג' 17:00",
    headers: ['שם הילד', 'טלפון'],
    rows: [
      ['נועה כהן', '050-222-2222'],
      ['איתי לוי', '050-333-3333'],
    ],
    kind: 'families',
    mapping: { 0: 'childFullName', 1: 'phone' },
  });
  const groupB = sheet({
    key: 's2',
    sheetName: "ד' 16:00",
    headers: ['טלפון', 'שם הילד', 'הערות'],
    rows: [
      ['0502222222', 'יואב כהן', ''],
      ['050-111-1111', 'מאיה רז', 'קיים'],
    ],
    kind: 'families',
    mapping: { 0: 'phone', 1: 'childFullName', 2: '' },
  });
  const team = sheet({
    key: 's3',
    headers: ['שם מלא', 'טלפון'],
    rows: [['דנה מדריכה', '052-444-4444']],
    kind: 'staff',
    mapping: { 0: 'fullName', 1: 'phone' },
  });
  const broken = sheet({
    key: 's4',
    headers: ['שם הילד'],
    rows: [['בלי טלפון']],
    kind: 'families',
    mapping: { 0: 'childFullName' },
  });
  const prices = sheet({ key: 's5', headers: ['מחיר'], rows: [['100']] });

  it('lines every sheet of a kind up on the kind’s fields, remembering where each row came from', () => {
    const c = combineSheets('families', [groupA, groupB, team, broken]);
    expect(c.rows).toHaveLength(4);
    expect(c.refs).toEqual([
      { sheet: 's1', row: 2 },
      { sheet: 's1', row: 3 },
      { sheet: 's2', row: 2 },
      { sheet: 's2', row: 3 },
    ]);
    expect(c.mapping[0]).toBe('parentFullName');
    expect(c.waits.every((w) => w === null)).toBe(true);
    const waiting = sheet({
      kind: 'families',
      headers: ['שם הילד', 'טלפון', 'קבוצה', 'רשימת המתנה', 'רקע בשחייה'],
      mapping: { 0: 'childFullName', 1: 'phone', 2: 'group', 3: '', 4: '' },
      rows: [
        ['נועה', '0503333333', '', 'ימי שני', 'מתחילה'],
        ['יואב', '0503333333', 'שלישי 17:00', 'ימי שני', ''],
        ['דני'],
      ],
    });
    const w = combineSheets('families', [waiting]);
    expect(w.waits).toEqual([{ weekdays: [1], note: 'ימי שני' }, null, null]);
    const named = sheet({
      ...waiting,
      sheetName: 'שלישי 17:00',
      headers: ['שם הילד', 'טלפון', 'רשימת המתנה'],
      mapping: { 0: 'childFullName', 1: 'phone', 2: '' },
      rows: [['נועה', '0501111111', 'כן']],
    });
    expect(combineSheets('families', [named]).waits).toEqual([null]);
    const noLevelCol = combineSheets('families', [
      { ...waiting, mapping: { ...waiting.mapping, 2: '' } },
    ]);
    const lvl = Object.entries(noLevelCol.mapping).find(([, f]) => f === 'level')?.[0] as string;
    expect(noLevelCol.rows[0]?.[Number(lvl)]).toBe('מתחילה');
    const plan = planSmart([{ ...waiting, mapping: { ...waiting.mapping, 4: '' } }], {
      families: CTX,
    });
    expect(plan.totals.waitlist).toBe(1);
    // The same child on two rows: the wait and the age of the second row count.
    const twice = planSmart(
      [
        sheet({
          kind: 'families',
          headers: ['שם הילד', 'טלפון', 'יום מועדף', 'גיל'],
          mapping: { 0: 'childFullName', 1: 'phone', 2: '', 3: '' },
          rows: [
            ['נועה', '0503333333', '', ''],
            ['נועה', '0503333333', 'ימי רביעי', '6'],
          ],
        }),
      ],
      { families: CTX },
    );
    expect(twice.plans.families?.families[0]?.children[0]).toMatchObject({
      moreRows: [3],
      waitlist: { weekdays: [3], note: 'ימי רביעי' },
      dobFromAge: true,
    });
    expect(plan.totals.ageDob).toBe(0);
    const aged = planSmart(
      [
        sheet({
          kind: 'families',
          headers: ['שם הילד', 'טלפון', 'גיל', 'תאריך לידה'],
          mapping: { 0: 'childFullName', 1: 'phone', 2: '', 3: 'childDob' },
          rows: [
            ['נועה', '0503333333', '7', ''],
            ['יואב', '0503333334', '7', '1.1.2019'],
          ],
        }),
      ],
      { families: CTX },
    );
    expect(aged.totals.ageDob).toBe(1);
    expect(aged.subscriptions).toEqual([]);
    expect(aged.totals.paid).toBe(0);
    const subs = planSmart(
      [
        sheet({
          kind: 'families',
          headers: ['שם הילד', 'טלפון', 'סוג מנוי', 'שולם'],
          mapping: { 0: 'childFullName', 1: 'phone', 2: '', 3: '' },
          rows: [
            ['נועה', '0503333333', 'שנתי 2400', 'כן'],
            ['יואב', '0503333334', 'שנתי  2400', ''],
            ['דני', '0503333335', 'שנתי', 'כן'],
            ['מאיה', '0503333338', 'שנתי 2500', ''],
            ['רון', '0503333336', '350 ש"ח', ''],
            ['גל', '0503333337', '', ''],
          ],
        }),
      ],
      { families: CTX },
    );
    expect(subs.subscriptions).toEqual([
      { label: 'שנתי', children: 4, amountAgorot: 240000 },
      { label: null, children: 1, amountAgorot: 35000 },
    ]);
    expect(subs.totals.paid).toBe(2);
    const kids = aged.plans.families?.families.flatMap((f) => f.children) ?? [];
    expect(kids.find((k) => k.firstName === 'נועה')).toMatchObject({
      dob: '2019-06-01',
      dobFromAge: true,
    });
    expect(kids.find((k) => k.firstName === 'יואב')).toMatchObject({ dob: '2019-01-01' });
    expect(kids.find((k) => k.firstName === 'יואב')?.dobFromAge).toBeUndefined();
    expect(plan.plans.families?.families[0]?.children[0]?.waitlist).toEqual({
      weekdays: [1],
      note: 'ימי שני',
    });
    const phone = Object.entries(c.mapping).find(([, f]) => f === 'phone')?.[0] as string;
    expect(c.rows[2]?.[Number(phone)]).toBe('0502222222');
    expect(refOf(c.refs, 3)).toEqual({ sheet: 's1', row: 3 });
    expect(refOf(c.refs, 40)).toEqual({ sheet: '', row: 40 });
  });

  it('keeps what has no place yet in the note: a subscription column and what the rows told', () => {
    const swim = sheet({
      kind: 'families',
      headers: ['שם הילד', 'טלפון', 'סוג מנוי'],
      mapping: { 0: 'childFullName', 1: 'phone', 2: '' },
      rows: [['נועה', '0501111111', 'כרטיסייה']],
      rowFacts: { 0: [{ place: 'preferredTime', text: 'מעדיפים שלישי' }] },
    });
    const c = combineSheets('families', [swim]);
    const notes = Object.entries(c.mapping).find(([, f]) => f === 'notes')?.[0] as string;
    expect(c.rows[0]?.[Number(notes)]).toBe('סוג מנוי: כרטיסייה\nמעדיפים שלישי');
    const diver = sheet({
      kind: 'divers',
      headers: ['שם מלא', 'טלפון', 'הערות'],
      mapping: { 0: 'fullName', 1: 'phone', 2: 'notes' },
      rows: [['דנה', '0502222222', 'צוללת בלילה']],
    });
    const d = combineSheets('divers', [diver]);
    const dn = Object.entries(d.mapping).find(([, f]) => f === 'notes')?.[0] as string;
    expect(d.rows[0]?.[Number(dn)]).toBe('צוללת בלילה');
    const phone = Object.entries(c.mapping).find(([, f]) => f === 'phone')?.[0] as string;
    const short = sheet({ ...groupA, rows: [['רק שם']] });
    expect(combineSheets('families', [short]).rows[0]?.[Number(phone)]).toBe('');
  });

  it('makes one family of the same phone in two sheets and reports problems by sheet and row', () => {
    const plan = planSmart([groupA, groupB, team, broken, prices], {
      families: CTX,
      staff: { ...CTX, phones: new Set() },
    });
    expect(plan.totals).toMatchObject({
      families: 2,
      children: 3,
      staff: 1,
      divers: 0,
      rows: 5,
      skippedRows: 1,
      skippedSheets: 2,
      balanceAgorot: 0,
    });
    const cohen = plan.plans.families?.families.find((f) => f.parent.phone === '+972502222222');
    expect(cohen?.children.map((c) => c.firstName)).toEqual(['נועה', 'יואב']);
    expect(plan.issues).toContainEqual(
      expect.objectContaining({ sheet: 's2', row: 3, code: 'exists', severity: 'error' }),
    );
    expect(plan.sheets.find((s) => s.key === 's4')?.missing).toEqual(['phone']);
    expect(plan.sheets.find((s) => s.key === 's5')).toMatchObject({ kind: 'skip', missing: [] });
    // Problems come in sheet order, then by row.
    const order = plan.issues.map((i) => i.sheet);
    expect([...order].sort()).toEqual(order);
  });

  it('leaves out a kind without its context, and a kind whose every sheet lacks a column', () => {
    const plan = planSmart([groupA, team, broken], { families: CTX });
    expect(plan.plans.staff).toBeUndefined();
    expect(plan.totals.staff).toBe(0);
    const onlyBroken = planSmart([broken], { families: CTX });
    expect(onlyBroken.plans.families).toBeUndefined();
    expect(onlyBroken.totals).toMatchObject({
      families: 0,
      children: 0,
      rows: 0,
      skippedSheets: 1,
    });
  });

  it('reports each join by the sheet and row it came from', () => {
    const parents = sheet({
      key: 's3',
      kind: 'families',
      headers: ['שם ההורה', 'טלפון', 'טלפון הורה 2', 'שם הילד'],
      rows: [
        ['דפנה נבון', '0507100002', '0507100003', 'אורי נבון'],
        ['אבי נבון', '0507100003', '', 'אורי נבון'],
      ],
      mapping: { 0: 'parentFullName', 1: 'phone', 2: 'parent2Phone', 3: 'childFullName' },
    });
    const plan = planSmart([parents], { families: { ...CTX, families: new Map() } });
    expect(plan.merges).toEqual([
      { key: 'p2:3', row: 3, sheet: 's3', why: 'secondParent', into: 'נבון' },
    ]);
    expect(plan.totals.families).toBe(1);
  });

  it('lists problems in the order of the sheets as uploaded', () => {
    const plan = planSmart([groupB, groupA], { families: CTX });
    expect(plan.issues[0]?.sheet).toBe('s2');
  });
});

describe('standing orders in the smart import', () => {
  const families = sheet({
    key: 's1',
    kind: 'families',
    headers: ['שם ההורה', 'טלפון', 'שם הילד'],
    rows: [['שירה אלון', '0507300001', 'תמר אלון']],
    mapping: { 0: 'parentFullName', 1: 'phone', 2: 'childFullName' },
  });
  const mandates = sheet({
    key: 's2',
    kind: 'mandates',
    headers: ['שם', 'טלפון', 'סכום'],
    rows: [
      ['שירה אלון', '0507300001', '300'],
      ['גל ברק', '0507300002', '300'],
    ],
    mapping: { 0: 'fullName', 1: 'phone', 2: 'amount' },
  });

  it('a list of names and phones alone stays the team, not standing orders', () => {
    const r = readSheetByRules(['families', 'staff', 'mandates'], ['שם מלא', 'נייד'], null);
    expect(r).toMatchObject({ kind: 'staff', sure: true });
  });

  it('are read as their own kind by their headers', () => {
    const r = readSheetByRules(
      ['families', 'staff', 'mandates'],
      ['שם לקוח', 'טלפון', 'סכום חודשי', 'יום חיוב', '4 ספרות', 'סטטוס'],
      'הוראות קבע',
    );
    expect(r.kind).toBe('mandates');
    expect(r.sure).toBe(true);
  });

  it('join the families the same upload brings in, whatever the sheets order', () => {
    const plan = planSmart([mandates, families], {
      families: { ...CTX, families: new Map() },
      mandates: { ...CTX, families: new Map() },
    });
    expect(plan.totals).toMatchObject({ families: 1, mandates: 1 });
    expect(plan.plans.mandates?.mandates[0]).toMatchObject({
      phone: '+972507300001',
      householdId: null,
    });
    expect(plan.issues).toContainEqual(
      expect.objectContaining({ sheet: 's2', row: 3, code: 'mandateNoFamily' }),
    );
  });

  it('collect the phones of both parents', () => {
    expect(familyPhones(undefined).size).toBe(0);
    const plan = planSmart(
      [
        sheet({
          kind: 'families',
          headers: ['שם ההורה', 'טלפון', 'טלפון הורה 2', 'שם הילד', 'הורה 2', 'מייל'],
          rows: [
            ['שירה אלון', '0507300001', '0507300003', 'תמר אלון', '', ''],
            ['רוני אלון', '', '', 'נגה אלון', 'דן אלון', 'roni@example.com'],
          ],
          mapping: {
            0: 'parentFullName',
            1: 'phone',
            2: 'parent2Phone',
            3: 'childFullName',
            4: 'parent2FullName',
            5: 'email',
          },
        }),
      ],
      { families: { ...CTX, families: new Map() } },
    );
    expect([...familyPhones(plan.plans.families)]).toEqual(['+972507300001', '+972507300003']);
  });
});

describe('what the cells say (fitToContent)', () => {
  // A roster whose phone header stands over the emails and whose phones sit under "גיל".
  const shifted = {
    headers: ['שם הילד', 'שם ההורה', 'טלפון', 'גיל', '#5'],
    rows: [
      ['נועה כהן', 'דנה כהן', 'dana@example.com', '0501111111', 'נקבה'],
      ['יואב בר', 'שירה בר', 'shira@example.com', '503333333', 'זכר'],
    ],
  };
  it('moves the phone and email to the columns that hold them, and finds the gender', () => {
    const r = readSheetByRules(['families', 'staff'], shifted.headers, null, shifted.rows);
    expect(r.kind).toBe('families');
    expect(r.mapping).toEqual({
      '0': 'childFullName',
      '1': 'parentFullName',
      '2': 'email',
      '3': 'phone',
      '4': 'childGender',
    });
  });
  it('keeps a header that its column agrees with, and changes nothing without rows', () => {
    const m = guessMapping('families', ['טלפון', 'שם ההורה']);
    expect(fitToContent('families', ['טלפון', 'שם ההורה'], [['0501111111', 'דנה']], m)).toEqual(m);
    expect(fitToContent('families', ['טלפון'], [], { '0': 'phone' })).toEqual({ '0': 'phone' });
  });
  it('leaves a wrong header alone when no column holds better', () => {
    expect(fitToContent('families', ['טלפון'], [['שלום']], { '0': 'phone' })).toEqual({
      '0': 'phone',
    });
  });
  it('takes a bare full name for the child where the parent is named', () => {
    const headers = ['שם מלא', 'שם ההורה', 'טלפון'];
    const m = fitToContent(
      'families',
      headers,
      [['נועה כהן', 'דנה כהן', '0501111111']],
      guessMapping('families', headers),
    );
    expect(m['0']).toBe('childFullName');
    expect(m['1']).toBe('parentFullName');
  });
  it('reads a list with no headers as child, then parent; one name column is the parent', () => {
    const rows = [
      ['נועה כהן', 'דנה כהן', '0501111111', 'יום שלישי 16:20'],
      ['יואב בר', 'שירה בר', '0503333333', 'מתקדמים, 18:00'],
    ];
    const empty = { '0': '', '1': '', '2': '', '3': '' } as ImportMapping;
    expect(fitToContent('families', ['#1', '#2', '#3', '#4'], rows, empty)).toEqual({
      '0': 'childFullName',
      '1': 'parentFullName',
      '2': 'phone',
      '3': '',
    });
    const one = fitToContent('families', ['#1', '#2'], [['דנה כהן', '0501111111']], {
      '0': '',
      '1': '',
    } as ImportMapping);
    expect(one).toEqual({ '0': 'parentFullName', '1': 'phone' });
    const none = fitToContent('families', ['#1'], [['0501111111']], { '0': '' } as ImportMapping);
    expect(none).toEqual({ '0': 'phone' });
  });
  it('leaves a headed name column it does not know to the other kinds (a team list stays the team)', () => {
    const headers = ['שם מלא', 'נייד'];
    expect(
      fitToContent(
        'families',
        headers,
        [['דנה מדריכה', '0501111111']],
        guessMapping('families', headers),
      ),
    ).toEqual({ '0': '', '1': 'phone' });
    expect(
      readSheetByRules(['families', 'staff'], headers, null, [['דנה מדריכה', '0501111111']]).kind,
    ).toBe('staff');
  });
  it('fits only the fields a kind has', () => {
    const m = fitToContent('staff', ['#1', '#2'], [['רון', 'זכר']], {
      '0': 'fullName',
      '1': '',
    } as ImportMapping);
    expect(m).toEqual({ '0': 'fullName', '1': '' });
  });
  it('counts a column of empty cells as holding nothing', () => {
    expect(columnShare([['', 'x']], 0, () => true)).toBe(0);
    expect(columnShare([['a']], 1, () => true)).toBe(0);
    expect(columnShare([['a'], ['b']], 0, (c) => c === 'a')).toBe(0.5);
  });
  it('places rows by their number in the sheet when the sheet keeps them', () => {
    const s = sheet({
      kind: 'families',
      headers: ['שם', 'טלפון'],
      rows: [['דנה', '0502222222']],
      rowNumbers: [7],
      mapping: { '0': 'parentFullName', '1': 'phone' },
    });
    expect(combineSheets('families', [s]).refs).toEqual([{ sheet: 's1', row: 7 }]);
  });
});
