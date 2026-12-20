import { describe, expect, it } from 'vitest';
import type { ImportMapping } from '@rswim/contracts';
import {
  canUndo,
  cleanMapping,
  guessMapping,
  headerScore,
  mergeSuggestion,
  missingFields,
  parseDate,
  parseDiveLevel,
  parseEmployment,
  parseGender,
  parseMoney,
  planImport,
  readEmail,
  nameKey,
  splitName,
  type ImportContext,
} from '../src/policies';

const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  phones: new Set(),
  levels: new Map([['שלב 1', 'lvl-1']]),
  groups: new Map([['כרישים א', 'grp-1']]),
  today: '2026-11-17',
  ...over,
});

describe('column mapping', () => {
  it('scores exact synonyms above contained ones, ignores short or empty headers', () => {
    expect(headerScore('families', 'שם האמא', 'parentFullName')).toBe(1000);
    expect(headerScore('families', 'נייד של אמא', 'phone')).toBe(4);
    expect(headerScore('families', '', 'phone')).toBe(0);
    expect(headerScore('families', 'xyz', 'phone')).toBe(0);
    // A field with no synonyms scores nothing.
    expect(headerScore('staff', 'משהו', 'childDob' as never)).toBe(0);
  });

  it('guesses a typical Hebrew families file, each field once', () => {
    const m = guessMapping('families', [
      'שם הילד',
      'תאריך לידה',
      'שם האמא',
      'טלפון',
      'טלפון 2',
      'קבוצה',
      'יתרה',
      'טלפון',
      'עמודה מוזרה',
    ]);
    expect(m).toEqual({
      '0': 'childFullName',
      '1': 'childDob',
      '2': 'parentFullName',
      '3': 'phone',
      '4': 'parent2Phone',
      '5': 'group',
      '6': 'balance',
      '7': '',
      '8': '',
    });
  });

  it('cleans a mapping to known fields and real columns, first column wins', () => {
    expect(
      cleanMapping('divers', 4, { '0': 'fullName', '1': 'fullName', '2': 'balance', '5': 'phone' }),
    ).toEqual({ '0': 'fullName', '1': '', '2': '', '3': '' });
  });

  it('merges a suggestion only into empty columns with unused fields', () => {
    const base: ImportMapping = { '0': 'fullName', '1': '', '2': '', '3': '' };
    expect(
      mergeSuggestion('divers', base, {
        '0': 'phone',
        '1': 'fullName',
        '2': 'city',
        '3': 'nonsense',
        '9': 'email',
      }),
    ).toEqual({ '0': 'fullName', '1': '', '2': 'city', '3': '' });
  });

  it('names the fields a file must still map', () => {
    expect(missingFields('families', { '0': 'notes' })).toEqual(['childFullName', 'phone']);
    expect(missingFields('families', { '0': 'parentFirstName', '1': 'email' })).toEqual([]);
    expect(missingFields('staff', { '0': 'phone' })).toEqual(['fullName']);
    expect(missingFields('divers', { '0': 'firstName' })).toEqual([]);
  });
});

describe('reading cells', () => {
  it('reads dates day-first, ISO and as Excel day numbers', () => {
    expect(parseDate('5/3/2018')).toBe('2018-03-05');
    expect(parseDate('05.03.18')).toBe('2018-03-05');
    expect(parseDate('05-03-85')).toBe('1985-03-05');
    expect(parseDate('2018-03-05')).toBe('2018-03-05');
    expect(parseDate('2018-03-05T00:00:00')).toBe('2018-03-05');
    expect(parseDate('43164')).toBe('2018-03-05');
    expect(parseDate('31/02/2018')).toBeNull();
    expect(parseDate('2018-13-01')).toBeNull();
    expect(parseDate('300')).toBeNull();
    expect(parseDate('0366')).toBeNull();
    expect(parseDate('99999')).toBeNull();
    expect(parseDate('אתמול')).toBeNull();
  });

  it('reads money in its usual spellings', () => {
    expect(parseMoney('₪1,250.50')).toBe(125050);
    expect(parseMoney('300 ש"ח')).toBe(30000);
    expect(parseMoney('-200')).toBe(-20000);
    expect(parseMoney('(200)')).toBe(-20000);
    expect(parseMoney('200-')).toBe(-20000);
    expect(parseMoney('')).toBe(0);
    expect(parseMoney('הרבה')).toBeNull();
  });

  it('reads gender, names, levels, employment and email', () => {
    expect(parseGender('בת')).toBe('female');
    expect(parseGender('M')).toBe('male');
    expect(parseGender('?')).toBeNull();
    expect(splitName('  דנה  בר לב ')).toEqual({ first: 'דנה', last: 'בר לב' });
    expect(splitName('')).toEqual({ first: '', last: '' });
    expect(parseDiveLevel('AIDA 2')).toBe(2);
    expect(parseDiveLevel('3')).toBe(3);
    expect(parseDiveLevel('מתחיל')).toBeNull();
    expect(parseDiveLevel('12')).toBeNull();
    expect(parseEmployment('עוסק מורשה')).toBe('freelancer_licensed');
    expect(parseEmployment('עצמאית')).toBe('freelancer_exempt');
    expect(parseEmployment('שכיר')).toBe('employee');
    expect(parseEmployment('')).toBe('employee');
    expect(readEmail('Dana@Example.test')).toBe('dana@example.test');
    expect(readEmail('dana@')).toBeNull();
  });

  it('allows taking an import back only within its window', () => {
    const at = new Date('2026-11-17T10:00:00Z');
    expect(canUndo(at, new Date('2026-11-18T09:00:00Z'), 24)).toBe(true);
    expect(canUndo(at, new Date('2026-11-18T11:00:00Z'), 24)).toBe(false);
    expect(canUndo(null, at, 24)).toBe(false);
  });
});

describe('planning a families file', () => {
  const mapping: ImportMapping = {
    '0': 'childFullName',
    '1': 'childDob',
    '2': 'parentFullName',
    '3': 'phone',
    '4': 'email',
    '5': 'group',
    '6': 'level',
    '7': 'balance',
    '8': 'childGender',
    '9': 'parent2FullName',
    '10': 'parent2Phone',
    '11': 'notes',
  };
  const row = (...cells: string[]) => cells;

  it('groups siblings by phone, reports every problem, and counts', () => {
    const plan = planImport(
      'families',
      [
        row(
          'נועה כהן',
          '5/3/2018',
          'מיכל כהן',
          '050-1234567',
          '',
          'כרישים א',
          'שלב 1',
          '300',
          'בת',
          'אבי',
          '052-7654321',
          'אלרגיה',
        ),
        row(
          'יואב כהן',
          '1.1.2020',
          'מיכל כהן',
          '0501234567',
          '',
          'דולפינים',
          'שלב 9',
          '300',
          'בן',
          '',
          '',
          'מגיע באוטובוס',
        ),
        row('נועה כהן', '', 'מיכל כהן', '0501234567', '', '', '', '', '', '', '', ''),
        row('', '', '', '', '', '', '', '', '', '', '', ''),
        row('תמר', '', '', '123', '', '', '', '', '', '', '', ''),
        row(
          'רון לוי',
          '2030-01-01',
          'שירה לוי',
          'abc',
          'shira@example.test',
          '',
          '',
          'הרבה',
          '?',
          '',
          'xx',
          '',
        ),
        row('גיל', '', '', '', '', '', '', '', '', '', '', ''),
        row('', '', '', '', '', '', '', '', '', '', '', 'הערה בלבד'),
        row('אורי', '', 'דני רז', '053-1111111', 'nope', '', '', '-50', '', '', '', ''),
        row('', '', 'דני רז', '053-1111111', '', '', '', '-80', '', '', '', ''),
        row('עדי', '', 'קיימת', '054-9999999', '', '', '', '', '', '', '', ''),
        row('אלה שמש', '', '', '055-2222222', '', '', '', '', '', '', '', ''),
      ],
      mapping,
      ctx({ phones: new Set(['+972549999999']) }),
    );
    expect(plan.rows).toBe(11);
    expect(plan.skipped).toBe(4);
    expect(plan.ready).toBe(7);
    expect(plan.records).toBe(4);
    expect(plan.children).toBe(5);
    const cohen = plan.families[0]!;
    expect(cohen.displayName).toBe('כהן');
    expect(cohen.parent).toEqual({
      firstName: 'מיכל',
      lastName: 'כהן',
      phone: '+972501234567',
      email: null,
    });
    expect(cohen.parent2).toEqual({ firstName: 'אבי', lastName: 'כהן', phone: '+972527654321' });
    expect(
      cohen.children.map((c) => [c.firstName, c.lastName, c.dob, c.gender, c.levelId, c.groupId]),
    ).toEqual([
      ['נועה', 'כהן', '2018-03-05', 'female', 'lvl-1', 'grp-1'],
      ['יואב', 'כהן', '2020-01-01', 'male', null, null],
    ]);
    expect(cohen.children[0]!.groupName).toBe('כרישים א');
    expect(cohen.balanceAgorot).toBe(30000);
    expect(cohen.notes).toBe('אלרגיה\nמגיע באוטובוס');
    // Wrong phone, but reachable by email: comes in without the phone.
    const levi = plan.families[1]!;
    expect(levi.parent.phone).toBeNull();
    expect(levi.parent.email).toBe('shira@example.test');
    expect(levi.parent2).toBeNull();
    expect(levi.children[0]!.dob).toBeNull();
    // Two rows of the same family with different balances are added together.
    expect(plan.families[2]!.balanceAgorot).toBe(-13000);
    expect(plan.families[2]!.parent.email).toBeNull();
    // No parent name: the child's last name names the family.
    const shemesh = plan.families[3]!;
    expect(shemesh.parent.firstName).toBe('');
    expect(shemesh.displayName).toBe('שמש');
    expect(plan.balanceAgorot).toBe(30000 - 13000);
    expect(plan.issues.map((i) => `${i.row}:${i.code}:${i.severity}`)).toEqual([
      '3:unknownLevel:warning',
      '3:unknownGroup:warning',
      '4:sameChild:warning',
      '6:badPhone:error',
      '7:badPhone:warning',
      '7:badPhone:warning',
      '7:badMoney:warning',
      '7:badDate:warning',
      '7:badGender:warning',
      '8:noContact:error',
      '9:missingName:error',
      '9:noContact:error',
      '10:badEmail:warning',
      '10:balanceSummed:warning',
      '12:exists:error',
      '13:parentNameMissing:warning',
    ]);
  });

  it('keeps a family with no children, named by the parent', () => {
    const plan = planImport(
      'families',
      [['דנה', '050-3333333']],
      { '0': 'parentFirstName', '1': 'phone' },
      ctx(),
    );
    expect(plan.families[0]).toMatchObject({ displayName: 'דנה', children: [] });
    expect(plan.families[0]!.parent2).toBeNull();
  });
});

describe('planning divers and staff', () => {
  it('reads divers with levels, and refuses known or repeated people', () => {
    const plan = planImport(
      'divers',
      [
        [
          'רוני',
          'אבן',
          '050-4444444',
          'AIDA 2',
          '1/1/1990',
          'ז',
          'Eilat',
          'r@example.test',
          'AIDA',
          '123',
          'אמא',
          '050-5555555',
          'הערה',
        ],
        ['רוני', 'אבן', '050-4444444', '', '', '', '', '', '', '', '', '', ''],
        ['סתיו', '', '', 'מתחיל', '1/1/2090', '', '', 'bad', '', '', '', 'xx', ''],
        ['סתיו', '', '', '', '', '', '', '', '', '', '', '', ''],
        ['', '', '', '', '', '', '', '', '', '', '', '', 'רק הערה'],
        ['ליה', '', '054-9999999', '', '', '', '', '', '', '', '', '', ''],
        ['', '', '', '', '', '', '', '', '', '', '', '', ''],
      ],
      {
        '0': 'firstName',
        '1': 'lastName',
        '2': 'phone',
        '3': 'certLevel',
        '4': 'dob',
        '5': 'gender',
        '6': 'city',
        '7': 'email',
        '8': 'certAgency',
        '9': 'certNumber',
        '10': 'emergencyName',
        '11': 'emergencyPhone',
        '12': 'notes',
      },
      ctx({ phones: new Set(['+972549999999']) }),
    );
    expect(plan.rows).toBe(6);
    expect(plan.records).toBe(2);
    expect(plan.skipped).toBe(4);
    expect(plan.people[0]).toMatchObject({
      firstName: 'רוני',
      phone: '+972504444444',
      certLevel: 2,
      dob: '1990-01-01',
      gender: 'male',
      city: 'Eilat',
      email: 'r@example.test',
      certAgency: 'AIDA',
      certNumber: '123',
      emergencyName: 'אמא',
      emergencyPhone: '+972505555555',
      notes: 'הערה',
    });
    expect(plan.people[1]).toMatchObject({
      firstName: 'סתיו',
      certLevel: 0,
      dob: null,
      email: null,
    });
    expect(plan.issues.map((i) => `${i.row}:${i.code}`)).toEqual([
      '3:duplicate',
      '4:badEmail',
      '4:badDate',
      '4:badLevel',
      '4:badPhone',
      '5:duplicate',
      '6:missingName',
      '7:exists',
    ]);
  });

  it('makes one child of the same child on several rows, each row filling what was blank', () => {
    const mapping: ImportMapping = {
      0: 'childFullName',
      1: 'childDob',
      2: 'phone',
      3: 'level',
      4: 'group',
      5: 'childGender',
    };
    const two = ctx({
      groups: new Map([
        ['כרישים א', 'grp-1'],
        ['דולפינים', 'grp-2'],
      ]),
      levels: new Map([
        ['שלב 1', 'lvl-1'],
        ['שלב 2', 'lvl-2'],
      ]),
    });
    const plan = planImport(
      'families',
      [
        ['נועה כהן', '', '0501234567', '', '', ''],
        ['נועה', '5/3/2018', '0501234567', 'שלב 1', 'כרישים א', 'בת'],
        ['נועה', '6/3/2018', '0501234567', 'שלב 2', 'דולפינים', 'בן'],
        ['נועה', '', '0501234567', '', 'דולפינים', ''],
        ['נועה', '', '0501234567', '', 'כרישים א', ''],
      ],
      mapping,
      two,
    );
    expect(plan.children).toBe(1);
    expect(plan.families[0]!.children[0]).toMatchObject({
      row: 2,
      moreRows: [3, 4, 5, 6],
      dob: '2018-03-05',
      gender: 'female',
      levelId: 'lvl-1',
      groupId: 'grp-1',
      groupName: 'כרישים א',
      alsoGroups: [{ groupId: 'grp-2', groupName: 'דולפינים' }],
    });
    expect(plan.issues.map((i) => `${i.row}:${i.code}`)).toEqual([
      '2:parentNameMissing',
      '3:sameChild',
      '4:sameChild',
      '4:conflictDob',
      '4:conflictLevel',
      '4:secondGroup',
      '5:sameChild',
      '6:sameChild',
    ]);
  });

  it('reads a team list with employment and start dates (no birth dates for staff)', () => {
    const plan = planImport(
      'staff',
      [['יעל מור', 'עצמאית', '2024-09-01', '1/1/1990'], ['דן']],
      { '0': 'fullName', '1': 'employmentType', '2': 'startDate', '3': 'notes', '4': '' },
      ctx(),
    );
    expect(plan.people[0]).toMatchObject({
      firstName: 'יעל',
      lastName: 'מור',
      employmentType: 'freelancer_exempt',
      startDate: '2024-09-01',
      dob: null,
    });
    expect(plan.people[1]).toMatchObject({ firstName: 'דן', employmentType: 'employee' });
    expect(plan.balanceAgorot).toBe(0);
  });
});

describe('joining families (the smart import)', () => {
  const mapping: ImportMapping = {
    '0': 'childFullName',
    '1': 'parentFullName',
    '2': 'phone',
    '3': 'parent2Phone',
    '4': 'balance',
    '5': 'notes',
    '6': 'email',
  };
  const known = {
    householdId: 'hh-1',
    name: 'משפחת גל',
    children: ['רוני'],
  };
  const linking = (over: Partial<ImportContext> = {}) =>
    ctx({
      phones: new Set(['+972507100001', '+972507100009']),
      families: new Map([['+972507100001', known]]),
      ...over,
    });

  it('orders a name’s words so the same parent matches either way round', () => {
    expect(nameKey('משה', 'כהן')).toBe(nameKey('כהן', 'משה'));
    expect(nameKey(' "משה" ', 'כהן')).toBe('כהן משה');
  });

  it('joins a known phone to its family: new children only, no balance, said once', () => {
    const plan = planImport(
      'families',
      [
        ['רוני גל', 'מיכל גל', '0507100001', '', '90', ''],
        ['ים גל', 'מיכל גל', '0507100001', '', '', ''],
        ['', 'מיכל גל', '0507100001', '', '', ''],
        ['צוות', 'x', '0507100009', '', '', ''],
      ],
      mapping,
      linking(),
    );
    expect(plan).toMatchObject({ records: 1, linked: 1, children: 1, skipped: 1, merges: [] });
    expect(plan.families[0]).toMatchObject({
      householdId: 'hh-1',
      displayName: 'משפחת גל',
      parent2: null,
      balanceAgorot: 0,
    });
    expect(plan.issues.map((i) => i.code)).toEqual([
      'linked',
      'balanceLinked',
      'alreadyThere',
      'exists',
    ]);
  });

  it('makes one family of two parents on their own rows, and lets the owner keep them apart', () => {
    const rows = [
      ['אורי נבון', 'דפנה נבון', '0507100002', '0507100003', '50', 'א'],
      ['עלמה נבון', 'אבי נבון', '0507100003', '', '50', 'ב'],
      ['אורי נבון', 'אבי נבון', '0507100003', '', '', ''],
      ['', 'אחר', '0507100004', '0507100004', '', ''],
      ['', 'ריק', '0507100005', '', '', 'ג'],
      ['', 'שני הורים', '0507100006', '0507100005', '', ''],
    ];
    const plan = planImport('families', rows, mapping, linking());
    const navon = plan.families.find((f) => f.displayName === 'נבון');
    expect(navon?.children.map((c) => c.firstName)).toEqual(['אורי', 'עלמה']);
    expect(navon?.parent2).toMatchObject({
      firstName: 'אבי',
      phone: '+972507100003',
    });
    expect(navon?.notes).toBe('א\nב');
    expect(navon?.balanceAgorot).toBe(5000);
    // The parent named second already had a first name, so it stays; one with only a phone gets the name.
    const twoParents = plan.families.find((f) => f.parent.phone === '+972507100006');
    expect(twoParents?.parent2).toMatchObject({ firstName: 'ריק', phone: '+972507100005' });
    expect(twoParents?.notes).toBe('ג');
    expect(plan.merges).toEqual([
      { key: 'p2:3', row: 3, why: 'secondParent', into: 'נבון' },
      { key: 'p2:6', row: 6, why: 'secondParent', into: 'הורים' },
    ]);
    const apart = planImport('families', rows, mapping, linking({ keepApart: new Set(['p2:3']) }));
    expect(apart.records).toBe(plan.records + 1);
  });

  it('makes one family of the same child written with each parent, and only when more than the name agrees', () => {
    const withChild: ImportMapping = {
      0: 'childFullName',
      1: 'parentFullName',
      2: 'phone',
      3: 'childDob',
      4: 'group',
      5: 'notes',
      6: 'parent2Phone',
    };
    const rows = [
      // A family already in the system is never joined this way.
      ['שחר אלון', 'מיכל גל', '0507100001', '1.2.2019', '', ''],
      // A roster with the mother, a form with the father: the same child by name and birth date.
      ['שחר אלון', 'נטע אלון', '0507200001', '1.2.2019', '', 'רשימה'],
      ['שחר אלון', 'עידו אלון', '0507200002', '1.2.2019', 'כרישים א', 'טופס'],
      // The same name in the same group, no birth dates.
      ['מאיה דור', 'רות דור', '0507200003', '', 'כרישים א', ''],
      ['מאיה דור', 'גיא דור', '0507200004', '', 'כרישים א', ''],
      // The same name, other birth dates: two children.
      ['ליה בן', 'אם בן', '0507200005', '1.1.2018', '', ''],
      ['ליה בן', 'אב בן', '0507200006', '1.1.2020', '', ''],
      // The same name and nothing else: two children.
      ['תום רז', 'אם רז', '0507200007', '', '', ''],
      ['תום רז', 'אב רז', '0507200008', '', '', ''],
      // A family that already names another second parent: left apart.
      ['עדי שיר', 'אם שיר', '0507200009', '1.1.2019', '', '', '0507200010'],
      ['עדי שיר', 'אב שיר', '0507200011', '1.1.2019', '', ''],
    ];
    const plan = planImport('families', rows, withChild, linking());
    expect(plan.records).toBe(9);
    const alon = plan.families.find((f) => f.parent.phone === '+972507200001');
    expect(alon).toMatchObject({
      parent2: { firstName: 'עידו', lastName: 'אלון', phone: '+972507200002' },
      notes: 'רשימה\nטופס',
    });
    expect(alon?.children).toHaveLength(1);
    expect(alon?.children[0]).toMatchObject({ groupId: 'grp-1', moreRows: [4] });
    expect(plan.merges).toEqual([
      { key: 'child:4', row: 4, why: 'child', into: 'אלון' },
      { key: 'child:6', row: 6, why: 'child', into: 'דור' },
    ]);
    expect(plan.issues.filter((i) => i.code === 'mergedByChild').map((i) => i.row)).toEqual([4, 6]);
    const apart = planImport(
      'families',
      rows,
      withChild,
      linking({ keepApart: new Set(['child:4']) }),
    );
    expect(apart.records).toBe(10);
  });

  it('brings in the other family’s child as the same child when two families join', () => {
    const plan = planImport(
      'families',
      [
        ['אורי נבון', 'דפנה נבון', '0507100002', '0507100003', '', ''],
        ['אורי נבון', 'אבי נבון', '0507100003', '', '', ''],
      ],
      mapping,
      linking(),
    );
    expect(plan.families[0]?.children).toEqual([
      expect.objectContaining({ firstName: 'אורי', moreRows: [3] }),
    ]);
  });

  it('keeps the name of the second parent when the sheet already gives it', () => {
    const named = {
      0: 'childFullName',
      1: 'parentFullName',
      2: 'phone',
      3: 'parent2Phone',
      4: 'parent2FullName',
    } as const;
    const plan = planImport(
      'families',
      [
        ['גיל לוי', 'שירה לוי', '0507100008', '0507100010', 'משה לוי'],
        ['נוי לוי', 'מוישה לוי', '0507100010', '', ''],
      ],
      named,
      linking(),
    );
    expect(plan.families).toHaveLength(1);
    expect(plan.families[0]?.parent2).toMatchObject({ firstName: 'משה', phone: '+972507100010' });
    expect(plan.merges).toHaveLength(1);
    expect(plan.families[0]?.children).toHaveLength(2);
  });

  it('joins a row without a phone to the one family with that parent name, and only then', () => {
    const rows = [
      ['נועם שקד', 'רותם שקד', '0507100007', '', '', ''],
      ['יואב שקד', 'שקד רותם', '', '', '', ''],
      ['איש', 'אין כזה', '', '', '', ''],
      ['ילד', 'רק שם', '', '', '', ''],
      ['תום', 'רותם שקד', '', '', '', ''],
    ];
    const twice = [...rows, ['עוד', 'רותם שקד', '', '', '', '', 'x@example.test']];
    const plan = planImport('families', rows, mapping, linking());
    expect(plan.families[0]?.children.map((c) => c.firstName)).toEqual(['נועם', 'יואב', 'תום']);
    expect(plan.merges.map((m) => m.key)).toEqual(['name:3', 'name:6']);
    expect(plan.issues.filter((i) => i.code === 'noContact').map((i) => i.row)).toEqual([4, 5]);
    // Two families with that name: no guessing.
    const ambiguous = planImport('families', twice, mapping, linking());
    expect(ambiguous.merges).toEqual([]);
    // Kept apart, the row has no way to reach the family and is left out.
    const apart = planImport(
      'families',
      rows,
      mapping,
      linking({ keepApart: new Set(['name:3']) }),
    );
    expect(apart.issues).toContainEqual({ row: 3, code: 'noContact', severity: 'error' });
    // Without linking (the one-file import) such a row is left out as before.
    expect(planImport('families', rows, mapping, ctx()).merges).toEqual([]);
  });

  it('never joins by name to a family that was already in the system', () => {
    const plan = planImport(
      'families',
      [
        ['רוני גל', 'מיכל גל', '0507100001', '', '', ''],
        ['ים גל', 'מיכל גל', '', '', '', ''],
      ],
      mapping,
      linking(),
    );
    expect(plan.merges).toEqual([]);
    expect(plan.issues).toContainEqual({ row: 3, code: 'noContact', severity: 'error' });
  });
});

describe('a sheet read again moves a child who changed group (stage ב׳ 4)', () => {
  const mapping: ImportMapping = {
    '0': 'childFullName',
    '1': 'parentFullName',
    '2': 'phone',
    '3': 'group',
  };
  const groups = new Map([
    ['כרישים א', 'grp-1'],
    ['כרישים ב', 'grp-2'],
    ['דולפינים', 'grp-3'],
  ]);
  const seat = (studentId: string, ...ids: string[]) => ({
    studentId,
    groups: ids.map((id) => ({ id, name: [...groups].find(([, g]) => g === id)?.[0] ?? id })),
  });
  const family = {
    householdId: 'hh-1',
    name: 'גל',
    children: ['רוני', 'ים', 'נוי', 'טל', 'דן'],
    seats: {
      רוני: seat('st-1', 'grp-1'),
      ים: seat('st-2', 'grp-1'),
      נוי: seat('st-3', 'grp-1'),
      טל: seat('st-4'),
    },
  };
  const rows = [
    // Moves from א to ב.
    ['רוני גל', 'מיכל גל', '0507100001', 'כרישים ב'],
    // Stays where it is.
    ['ים גל', 'מיכל גל', '0507100001', 'כרישים א'],
    // Two groups in the sheet, one today: shown only.
    ['נוי גל', 'מיכל גל', '0507100001', 'כרישים ב'],
    ['נוי גל', 'מיכל גל', '0507100001', 'דולפינים'],
    // No group today: shown only.
    ['טל גל', 'מיכל גל', '0507100001', 'כרישים ב'],
    // Known by name but with no seats read.
    ['דן גל', 'מיכל גל', '0507100001', 'כרישים ב'],
  ];
  const read = (over: Partial<ImportContext> = {}) =>
    planImport(
      'families',
      rows,
      mapping,
      ctx({
        phones: new Set(['+972507100001']),
        groups,
        families: new Map([['+972507100001', family]]),
        moves: true,
        ...over,
      }),
    );

  it('moves a child the sheet places in one other group, and shows the rest', () => {
    const plan = read();
    expect(plan.families[0]?.moves).toEqual([
      {
        key: 'move:2',
        row: 2,
        studentId: 'st-1',
        firstName: 'רוני',
        from: { groupId: 'grp-1', groupName: 'כרישים א' },
        to: { groupId: 'grp-2', groupName: 'כרישים ב' },
      },
    ]);
    const codes = plan.issues
      .filter((i) => i.code === 'groupMoved' || i.code === 'groupDiffers')
      .map((i) => `${i.row}:${i.code}:${i.value}`);
    expect(codes).toEqual(['2:groupMoved:רוני', '4:groupDiffers:נוי', '6:groupDiffers:טל']);
  });

  it('keeps a child where it is when the owner says so', () => {
    const plan = read({ keepApart: new Set(['move:2']) });
    expect(plan.families[0]?.moves?.[0]).toMatchObject({ key: 'move:2', off: true });
    expect(plan.issues.some((i) => i.code === 'groupMoved')).toBe(false);
  });

  it('seats a child in no group on a first file, and shows a child in another group', () => {
    const plan = read({ moves: false });
    expect(plan.families[0]?.joins).toEqual([
      { row: 6, studentId: 'st-4', firstName: 'טל', groupId: 'grp-2', groupName: 'כרישים ב' },
    ]);
    const codes = plan.issues
      .filter((i) => i.code === 'groupMoved' || i.code === 'groupDiffers')
      .map((i) => `${i.row}:${i.code}:${i.value}`);
    expect(codes).toEqual(['2:groupDiffers:רוני', '4:groupDiffers:נוי']);
  });

  it('asks to open a group a first file names for a child already in the system', () => {
    const plan = planImport(
      'families',
      [['טל גל', 'מיכל גל', '0507100001', 'שלישי 17:00 אפרת']],
      mapping,
      ctx({
        phones: new Set(['+972507100001']),
        groups,
        families: new Map([['+972507100001', family]]),
      }),
    );
    expect(
      plan.issues.some((i) => i.code === 'unknownGroup' && i.value === 'שלישי 17:00 אפרת'),
    ).toBe(true);
  });

  it('moves nobody on a first read', () => {
    expect(read({ moves: false }).families[0]?.moves).toBeUndefined();
    expect(
      read({ families: new Map([['+972507100001', { ...family, seats: undefined }]]) }).families[0]
        ?.moves,
    ).toBeUndefined();
  });
});
