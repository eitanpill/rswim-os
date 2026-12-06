/** Reading the same sheet again: the owner's corrections carry over, and what changed is counted. Invented data. */
import { describe, expect, it } from 'vitest';
import {
  carryCorrections,
  syncChanges,
  type KeptSheet,
  type PlannedFamily,
  type SmartSheet,
} from '../src';

const sheet = (over: Partial<SmartSheet>): SmartSheet => ({
  key: 's1',
  fileName: 'Google Sheets',
  sheetName: 'רשימה',
  headers: ['שם הילד', 'טלפון'],
  rows: [['רוני גל', '0507100001']],
  kind: 'families',
  mapping: { 0: 'childFullName', 1: 'phone' },
  by: 'rules',
  why: null,
  matched: [],
  ...over,
});

const kept = (over: Partial<KeptSheet>): KeptSheet => ({
  fileName: 'Google Sheets',
  sheetName: 'רשימה',
  headers: ['שם הילד', 'טלפון'],
  kind: 'families',
  mapping: { 0: 'childFullName', 1: '' },
  by: 'owner',
  ...over,
});

describe('carryCorrections', () => {
  it('puts the owner’s columns back on a tab whose headers did not change', () => {
    const [s] = carryCorrections([sheet({})], [kept({})]);
    expect(s).toMatchObject({ by: 'owner', mapping: { 0: 'childFullName', 1: '' } });
  });

  it('keeps only what the tab holds when its headers changed, and its columns are guessed afresh', () => {
    const [s] = carryCorrections(
      [sheet({ headers: ['שם הילד', 'טלפון', 'הערות'], rows: [['רוני גל', '0507100001', '']] })],
      [kept({ kind: 'skip' })],
    );
    expect(s).toMatchObject({ kind: 'skip', by: 'owner' });
  });

  it('matches a file with no tabs by its name', () => {
    const [s] = carryCorrections([sheet({ sheetName: null })], [kept({ sheetName: null })]);
    expect(s?.by).toBe('owner');
  });

  it('reads as new a tab she did not correct, or one the earlier read did not have', () => {
    const fresh = [sheet({}), sheet({ key: 's2', sheetName: 'חדש' })];
    const out = carryCorrections(fresh, [kept({ by: 'rules', kind: 'skip' })]);
    expect(out).toEqual(fresh);
  });
});

const family = (over: Partial<PlannedFamily>): PlannedFamily => ({
  rows: [1],
  displayName: 'גל',
  parent: { firstName: 'מיכל', lastName: 'גל', phone: '+972507100001', email: null },
  parent2: null,
  children: [],
  balanceAgorot: 0,
  notes: null,
  ...over,
});
const child = (firstName: string) => ({
  row: 1,
  firstName,
  lastName: 'גל',
  dob: null,
  gender: null,
  levelId: null,
  groupId: null,
  groupName: null,
});

describe('syncChanges', () => {
  it('counts new families, new children in families already in, and the families the sheet no longer has', () => {
    const r = syncChanges(
      [
        family({ children: [child('רוני'), child('נועה')] }),
        family({ householdId: 'h1', children: [child('עמית')] }),
        family({
          householdId: 'h2',
          moves: [
            {
              key: 'move:3',
              row: 3,
              studentId: 's1',
              firstName: 'עמית',
              from: { groupId: 'g1', groupName: 'א' },
              to: { groupId: 'g2', groupName: 'ב' },
            },
          ],
        }),
      ],
      ['h1', 'h2', 'h3', 'h3'],
    );
    expect(r).toEqual({
      newFamilies: 1,
      newFamilyChildren: 2,
      grownFamilies: 1,
      addedChildren: 1,
      stillThere: 2,
      gone: ['h3'],
      moves: [expect.objectContaining({ key: 'move:3' })],
    });
  });
});
