import { describe, expect, it } from 'vitest';
import {
  ARBOX_FAMILY_HEADERS,
  arboxDate,
  arboxDay,
  arboxDiverRows,
  arboxFamilyRows,
  arboxHour,
  arboxSheets,
  arboxStaffRows,
  yearsOld,
  type ArboxData,
} from '../src/arbox-policies';

const TODAY = '2026-12-22';
const empty: ArboxData = { clients: [], staff: [], memberships: [], regulars: [], courses: [] };
const col = (name: (typeof ARBOX_FAMILY_HEADERS)[number]) => ARBOX_FAMILY_HEADERS.indexOf(name);
const rowsOf = (data: Partial<ArboxData>) => arboxFamilyRows({ ...empty, ...data }, TODAY);
const pick = (rows: string[][], ...names: (typeof ARBOX_FAMILY_HEADERS)[number][]) =>
  rows.map((r) => names.map((n) => r[col(n)]));

describe('reading Arbox values', () => {
  it('reads days, hours, dates and ages', () => {
    expect(arboxDay('Sunday')).toBe('ראשון');
    expect(arboxDay('thu')).toBe('חמישי');
    expect(arboxDay('th')).toBeNull();
    expect(arboxDay('יום שלישי')).toBe('שלישי');
    expect(arboxDay('3')).toBe('רביעי');
    expect(arboxDay('7')).toBe('ראשון');
    expect(arboxDay(1)).toBe('שני');
    expect(arboxDay('8')).toBeNull();
    expect(arboxDay('')).toBeNull();
    expect(arboxDay(null)).toBeNull();
    expect(arboxDay('someday')).toBeNull();
    expect(arboxHour('9:05:00')).toBe('09:05');
    expect(arboxHour('evening')).toBeNull();
    expect(arboxDate('2018-03-02 00:00:00')).toBe('2018-03-02');
    expect(arboxDate('0000-00-00')).toBeNull();
    expect(arboxDate('2/3/2018')).toBe('2018-03-02');
    expect(arboxDate('soon')).toBeNull();
    expect(yearsOld('2008-12-22', TODAY)).toBe(18);
    expect(yearsOld('2008-12-23', TODAY)).toBe(17);
    expect(yearsOld('2008-11-30', TODAY)).toBe(18);
    expect(yearsOld('2009-01-01', TODAY)).toBe(17);
  });
});

describe('Arbox clients as families', () => {
  it('puts children who share a phone under the adult with that phone, one row per regular class', () => {
    const rows = rowsOf({
      clients: [
        {
          user_id: '1',
          first_name: 'נועה',
          last_name: 'לוי',
          phone: '050-0000101',
          birthday: '2018-03-02',
          gender: 'female',
        },
        {
          user_id: '2',
          full_name: 'איתי לוי',
          phone: '+972500000101',
          birthday: '2016-07-19',
          gender: 'male',
        },
        {
          user_id: '3',
          first_name: 'רונית',
          last_name: 'לוי',
          phone: '0500000101',
          birthday: '1986-05-04',
          email: 'r@example.test',
          gender: 'other',
        },
        { user_id: '4', first_name: 'בלי', last_name: 'שם', phone: '' },
        { first_name: 'בלי', last_name: 'מזהה' },
        { user_id: '5' },
      ],
      regulars: [
        {
          user_id: '1',
          class_name: 'מתחילים',
          day_of_week: 'Sunday',
          start_time: '16:00:00',
          location_name: 'בריכת ההדר',
          staff_member: 'יעל',
        },
        {
          user_id: '2',
          series_name: 'כרישים',
          day_of_week: 'Thursday',
          start_time: '17:00:00',
          location_name: 'בריכת אפרת',
        },
        { user_id: '2', class_name: 'מתקדמים', day_of_week: 'Sunday', start_time: '17:00:00' },
        { user_id: '2', class_name: 'בלי זמן' },
        { class_name: 'בלי משתמש' },
      ],
      memberships: [
        { user_id: '1', membership_type_name: 'חוג שבועי', price: '320', debt: '0' },
        { user_id: '2', membership_type_name: 'חוג שבועי', price: '320', debt: '320' },
        { user_id: '3', membership_type_name: 'כרטיסייה', price: '', debt: '1.2.3' },
        { user_id: '3', membership_type_name: '', price: '0' },
      ],
    });
    expect(pick(rows, 'שם הורה', 'שם ילד', 'קבוצה', 'רמה', 'יתרה', 'מין')).toEqual([
      ['רונית לוי', 'נועה לוי', 'ראשון 16:00 בריכת ההדר', 'מתחילים', '320', 'נקבה'],
      ['רונית לוי', 'איתי לוי', 'חמישי 17:00 בריכת אפרת', 'כרישים', '', 'זכר'],
      ['רונית לוי', 'איתי לוי', 'ראשון 17:00', 'מתקדמים', '', 'זכר'],
      ['בלי שם', 'בלי שם', '', '', '', ''],
    ]);
    expect(rows[0]![col('טלפון')]).toBe('0500000101');
    expect(rows[0]![col('אימייל')]).toBe('r@example.test');
    expect(rows[0]![col('סוג מנוי')]).toBe('חוג שבועי ₪320');
    expect(rows[0]![col('הערות')]).toBe('Arbox 1 · מדריך/ה ב-Arbox: יעל');
    expect(rows[1]![col('הערות')]).toBe('Arbox 2');
  });

  it('makes adults with a class swimmers of their own, and names another adult in the note', () => {
    const rows = rowsOf({
      clients: [
        { user_id: '10', full_name: 'דוד מזרחי', phone: '0500000105', birthday: '1979-01-15' },
        { user_id: '11', full_name: 'שרה מזרחי', phone: '0500000105', birthday: '1981-01-15' },
        { user_id: '12', full_name: 'תמר מזרחי', phone: '0500000105', birthday: '2017-01-15' },
        { user_id: '13', full_name: 'רק מבוגר', phone: '0500000106', birthday: '1990-01-01' },
        { user_id: '14', full_name: 'מבוגר שני', phone: '0500000106', birthday: '1991-01-01' },
        { user_id: '15', full_name: 'שחיין מבוגר', phone: '0500000107', birthday: '1970-01-01' },
      ],
      regulars: [
        { user_id: '10', class_name: 'מבוגרים', day_of_week: 'Monday', start_time: '20:00' },
        { user_id: '15', class_name: 'מבוגרים', day_of_week: 'Monday', start_time: '20:00' },
      ],
    });
    expect(pick(rows, 'שם הורה', 'שם ילד', 'קבוצה', 'הערות')).toEqual([
      ['שרה מזרחי', 'תמר מזרחי', '', 'Arbox 12'],
      ['דוד מזרחי', 'דוד מזרחי', 'שני 20:00', 'Arbox 10'],
      ['רק מבוגר', 'רק מבוגר', '', 'Arbox 13 · עוד מבוגר/ת בטלפון הזה: מבוגר שני'],
      ['שחיין מבוגר', 'שחיין מבוגר', 'שני 20:00', 'Arbox 15'],
    ]);
  });

  it('reads an age from a course and a group from it, and decides people of unknown age by who shares the phone', () => {
    const rows = rowsOf({
      clients: [
        { user_id: '20', full_name: 'ילד חוג', phone: '0500000110' },
        { user_id: '21', full_name: 'ילד גיל לא ידוע', phone: '0500000111' },
        { user_id: '22', full_name: 'אח גיל לא ידוע', phone: '0500000111' },
        { user_id: '23', full_name: 'לבד', phone: '0500000112' },
        { user_id: '24', full_name: 'גיל מוזר', phone: '0500000113' },
      ],
      courses: [
        { user_id: '20', age: '8', course_name: 'חוג שחייה צהריים' },
        { user_id: '24', age: 'שמונה' },
      ],
    });
    expect(pick(rows, 'שם הורה', 'שם ילד', 'קבוצה')).toEqual([
      ['ילד חוג', 'ילד חוג', 'חוג שחייה צהריים'],
      ['ילד גיל לא ידוע', 'ילד גיל לא ידוע', ''],
      ['אח גיל לא ידוע', 'אח גיל לא ידוע', ''],
      ['לבד', 'לבד', ''],
      ['גיל מוזר', 'גיל מוזר', ''],
    ]);
  });

  it('keeps people with a short or missing phone apart', () => {
    const rows = rowsOf({
      clients: [
        { user_id: '30', full_name: 'א', phone: '123' },
        { user_id: '31', full_name: 'ב', phone: 12345678 },
        { user_id: 32, full_name: 'ג', phone: '12-345-678' },
      ],
    });
    expect(pick(rows, 'שם ילד')).toEqual([['א'], ['ב'], ['ג']]);
  });
});

describe('Arbox as sheets', () => {
  const data: ArboxData = {
    ...empty,
    clients: [
      {
        user_id: '1',
        full_name: 'צוללת',
        phone: '0500000101',
        birthday: '1990-01-01',
        gender: 'F',
      },
    ],
    memberships: [{ user_id: '1', membership_type_name: 'כרטיסייה', price: '900' }],
    staff: [
      { first_name: 'יעל', last_name: 'מדריכה', phone: '0500000201', email: 'y@example.test' },
      { phone: '1' },
    ],
  };

  it('reads divers and the team', () => {
    expect(arboxDiverRows(data, TODAY)).toEqual([
      ['צוללת', '0500000101', '', '1990-01-01', 'נקבה', 'כרטיסייה ₪900', 'Arbox 1'],
    ]);
    expect(
      arboxDiverRows({ ...empty, clients: [{ user_id: '2', full_name: 'בלי תאריך' }] }, TODAY),
    ).toEqual([['בלי תאריך', '', '', '', '', '', 'Arbox 2']]);
    expect(arboxStaffRows(data)).toEqual([['יעל מדריכה', '0500000201', 'y@example.test']]);
  });

  it('gives a swim school families and staff, a club divers and staff, and leaves an empty list out', () => {
    expect(arboxSheets(data, 'swim', TODAY).map((s) => [s.sheetName, s.table.rows.length])).toEqual(
      [
        ['לקוחות Arbox', 1],
        ['צוות Arbox', 1],
      ],
    );
    expect(arboxSheets(data, 'freediving', TODAY).map((s) => s.sheetName)).toEqual([
      'צוללים Arbox',
      'צוות Arbox',
    ]);
    expect(arboxSheets({ ...data, staff: [] }, 'swim', TODAY)).toHaveLength(1);
    expect(arboxSheets(empty, 'swim', TODAY)).toEqual([]);
  });
});
