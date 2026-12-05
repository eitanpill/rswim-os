/**
 * Standing orders already at the processor (the processor's own list in the smart import): which rows come in, which
 * family each joins, and what is read from each cell. All names and phones are invented.
 */
import { describe, expect, it } from 'vitest';
import type { ImportMapping } from '@rswim/contracts';
import {
  mandateActive,
  parseChargeDay,
  parseLast4,
  planImport,
  planMandates,
  missingFields,
  type ImportContext,
  type Issue,
} from '../src';

const MAPPING: ImportMapping = {
  0: 'fullName',
  1: 'phone',
  2: 'amount',
  3: 'chargeDay',
  4: 'cardLast4',
  5: 'reference',
  6: 'status',
};

const known = new Map([['+972507200001', { householdId: 'h-1', name: 'לוי', children: ['נועה'] }]]);

const CTX: ImportContext = {
  phones: new Set(),
  levels: new Map(),
  groups: new Map(),
  today: '2026-12-05',
  families: known,
  newFamilyPhones: new Set(['+972507200002']),
};

describe('cells', () => {
  it('tells an ended standing order from an active one', () => {
    expect(mandateActive(undefined)).toBe(true);
    expect(mandateActive('פעיל')).toBe(true);
    expect(mandateActive('בוטל')).toBe(false);
    expect(mandateActive('Cancelled')).toBe(false);
    expect(mandateActive('לא פעיל')).toBe(false);
  });

  it('reads a charge day of 1-28 only', () => {
    expect(parseChargeDay('10')).toBe(10);
    expect(parseChargeDay('ה-1 לחודש')).toBe(1);
    expect(parseChargeDay('30')).toBeNull();
    expect(parseChargeDay('0')).toBeNull();
    expect(parseChargeDay('תחילת חודש')).toBeNull();
  });

  it('reads the last four digits of a card', () => {
    expect(parseLast4('**** 4580')).toBe('4580');
    expect(parseLast4('458012345678')).toBe('5678');
    expect(parseLast4('12')).toBeNull();
  });
});

describe('planMandates', () => {
  it('joins each row to a family by phone and reads its cells', () => {
    const issues: Issue[] = [];
    const r = planMandates(
      [
        ['דנה לוי', '050-7200001', '₪320', '10', '**** 1234', 'DD-1', 'פעיל'],
        ['אבי כהן', '0507200002', '', '', '', '', ''],
        ['', '', '', '', '', '', ''],
      ],
      MAPPING,
      CTX,
      issues,
    );
    expect(r).toMatchObject({ dataRows: 2, skipped: 0 });
    expect(r.mandates).toEqual([
      {
        row: 2,
        name: 'דנה לוי',
        phone: '+972507200001',
        amountAgorot: 32000,
        dayOfMonth: 10,
        cardLast4: '1234',
        reference: 'DD-1',
        householdId: 'h-1',
      },
      {
        row: 3,
        name: 'אבי כהן',
        phone: '+972507200002',
        amountAgorot: null,
        dayOfMonth: null,
        cardLast4: null,
        reference: null,
        householdId: null,
      },
    ]);
    expect(issues).toEqual([]);
  });

  it('leaves out ended, phoneless, unknown and repeated rows, and warns on bad cells', () => {
    const issues: Issue[] = [];
    const r = planMandates(
      [
        ['ענבל', '0507200001', '', '', '', '', 'בוטל'],
        ['יעל', '', '100', '', '', '', ''],
        ['רון', '12', '100', '', '', '', ''],
        ['מיכל', '0507299999', '100', '', '', '', ''],
        ['דנה לוי', '0507200001', 'abc', '31', '', 'DD-9', ''],
        ['דנה לוי', '0507200001', '-5', '', '', 'DD-9', ''],
      ],
      MAPPING,
      { families: known },
      issues,
    );
    expect(r).toMatchObject({ dataRows: 6, skipped: 5 });
    expect(r.mandates).toHaveLength(1);
    expect(r.mandates[0]).toMatchObject({ amountAgorot: null, dayOfMonth: null, name: 'דנה לוי' });
    expect(issues.map((i) => [i.row, i.code, i.severity])).toEqual([
      [2, 'mandateEnded', 'error'],
      [3, 'mandateNoPhone', 'error'],
      [4, 'badPhone', 'error'],
      [5, 'mandateNoFamily', 'error'],
      [6, 'badMoney', 'warning'],
      [6, 'badChargeDay', 'warning'],
      [7, 'duplicate', 'error'],
    ]);
  });

  it('names a row without a name after its family, and reports an unnamed unknown row without a value', () => {
    const issues: Issue[] = [];
    const r = planMandates(
      [
        ['', '0507200001', '', '', '', '', ''],
        ['', '0507299998', '', '', '', '', ''],
      ],
      MAPPING,
      {},
      issues,
    );
    expect(r.mandates).toEqual([]);
    expect(issues[0]).toMatchObject({ code: 'mandateNoFamily' });
    expect(issues[0]?.value).toBeUndefined();
    const named = planMandates([['', '0507200001', '', '', '', '', '']], MAPPING, CTX, []);
    expect(named.mandates[0]?.name).toBe('לוי');
    // A row of a family this import brings in, with no name; a column left unmapped; a short row.
    const fresh = planMandates([['0507200002']], { 0: 'phone', 1: '', 2: 'fullName' }, CTX, []);
    expect(fresh.mandates[0]).toMatchObject({ name: '', householdId: null });
  });
});

describe('planImport for standing orders', () => {
  it('counts the rows and the families already in the system', () => {
    const plan = planImport(
      'mandates',
      [
        ['דנה לוי', '0507200001', '320', '', '', '', ''],
        ['אבי כהן', '0507200002', '320', '', '', '', ''],
        ['מיכל', '0507299999', '320', '', '', '', ''],
        ['רון', '0507299998', '320', '', '', '', ''],
      ],
      MAPPING,
      CTX,
    );
    expect(plan).toMatchObject({ records: 2, linked: 1, rows: 4, ready: 2, skipped: 2 });
    expect(plan.issues.map((i) => i.row)).toEqual([4, 5]);
    expect(plan.families).toEqual([]);
    expect(plan.people).toEqual([]);
  });

  it('needs a phone column and one about the charge', () => {
    expect(missingFields('mandates', { 0: 'fullName' })).toEqual(['phone', 'amount']);
    expect(missingFields('mandates', { 0: 'phone', 1: 'fullName' })).toEqual(['amount']);
    expect(missingFields('mandates', { 0: 'phone', 1: 'reference' })).toEqual([]);
  });
});
