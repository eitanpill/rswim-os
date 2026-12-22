/**
 * The smart import against a throwaway database, as the signed-in owner (RLS applies): a workbook with several sheets
 * read together, the owner's corrections, everything saved in one go and taken back. All names and phones are invented.
 */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IMPORT_KINDS_BY_VERTICAL, SMART_KINDS_BY_VERTICAL } from '@rswim/contracts';
import { asUser, type Tx } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import { createGroup, TemplateInput } from '@rswim/domain-scheduling';
import {
  commitSmartImport,
  carryCorrections,
  createSmartDraft,
  discardSmartImport,
  familiesFromLink,
  learnedFromImports,
  sharedHeaders,
  teachSharedHeaders,
  lastSheetImport,
  lastLinkImport,
  ARBOX_LINK,
  getSmartImport,
  importMandates,
  keepApart,
  KeepApartInput,
  listSmartImports,
  previewSmartImport,
  readSheetByRules,
  readSheets,
  saveSmartSheet,
  SetupChoiceInput,
  setupChoice,
  SmartSheetInput,
  undoSmartImport,
  type SmartSheet,
} from '../src';

let t: TestDatabase;
let ctx: ServiceContext;

const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: ctx.userId as string, org_id: ctx.orgId }, fn);
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const de = toDomainError(e);
    if (de) return de.code;
    throw e;
  }
  return null;
};
const TEXTS = { balanceDescription: 'יתרה ממערכת קודמת' };

/** A workbook the way schools keep one: a sheet per group, a team sheet, a price list, and an empty tab. */
async function workbook(): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const a = book.addWorksheet("ג' 17.00 מתקדמים");
  a.addRows([
    ['שם הילד', 'שם הורה', 'טלפון', 'חוב'],
    ['נועה שקד', 'רותם שקד', '050-700-0001', '120'],
    ['עומר ברק', 'שירן ברק', '050-700-0002', ''],
  ]);
  const b = book.addWorksheet("ד' 16.00 מתחילים");
  b.addRows([
    ['טלפון', 'שם הילד'],
    ['0507000001', 'יואב שקד'],
    ['050-700-0003', ''],
  ]);
  const team = book.addWorksheet('מדריכים');
  team.addRows([
    ['שם מלא', 'נייד', 'סוג העסקה'],
    ['דנה מדריכה', '052-700-0009', 'עצמאית'],
  ]);
  const prices = book.addWorksheet('מחירון');
  prices.addRows([
    ['מסלול', 'מחיר'],
    ['פעם בשבוע', '320'],
  ]);
  book.addWorksheet('ריק');
  const hidden = book.addWorksheet('ישן');
  hidden.state = 'hidden';
  hidden.addRows([
    ['שם הילד', 'טלפון'],
    ['לא אמור להיכנס', '050-700-0099'],
  ]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

async function readUpload(): Promise<SmartSheet[]> {
  const kinds = IMPORT_KINDS_BY_VERTICAL.swim;
  const sheets = await readSheets('old-system.xlsx', await workbook());
  return sheets.map((s, i) => {
    const r = readSheetByRules(kinds, s.table.headers, s.sheetName);
    return {
      key: `s${i + 1}`,
      fileName: 'old-system.xlsx',
      sheetName: s.sheetName,
      headers: s.table.headers,
      rows: s.table.rows,
      kind: r.kind,
      mapping: r.mapping,
      by: 'rules' as const,
      why: null,
      matched: r.matched,
    };
  });
}

beforeAll(async () => {
  t = await createTestDatabase();
  const [org] = await q(
    `insert into organizations (slug, name) values ('smart', 'בית ספר לייבוא חכם (דמו)') returning id`,
  );
  await q(`insert into org_settings (organization_id) values ($1)`, [org.id]);
  const [u] = await q(`insert into auth.users (email) values ('smart@example.test') returning id`);
  await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')`, [
    org.id,
    u.id,
  ]);
  ctx = { orgId: org.id, userId: u.id };
});
afterAll(async () => {
  await t.drop();
});

describe('reading a workbook', () => {
  it('reads a sheet kept the way schools keep it: a title, shifted headers, sections and no header row', async () => {
    // Invented people; the layout is the one a school's Google sheet really had.
    const book = new ExcelJS.Workbook();
    book.addWorksheet('רשימה 2026-2027').addRows([
      ['', '', 'רשימת שחייה 2026-2027'],
      ['שולם', 'שם הילד', 'שם ההורה', 'טלפון', 'גיל', 'מין', 'סוג מנוי', 'יום ראשון'],
      ['', '', '', '', '', '', 'קבוצת מתחילים - בנות', '16:20'],
      [true, 'נועה כהן', 'דנה כהן', 'dana@example.com', '0507100001', 'נקבה', 'שנתי', 1],
      [false, '', '', '', '', '', '', 2],
      ['', '', '', '', '', '', 'סוג מנוי', 'יום שני'],
      ['', '', '', '', '', '', 'קבוצת מתקדמים', '17:00'],
      [true, 'יואב בר', 'שירה בר', 'shira@example.com', 507100002, 'זכר', 'שנתי', 1],
    ]);
    book.addWorksheet('גיליון3').addRows([
      ['רון לוי', 'מיכל לוי', 'michal@example.com', '0507100003', 'זכר', 7, 'מתחיל'],
      ['גל לוי', 'מיכל לוי', 'michal@example.com', '0507100003', 'נקבה', 5, 'מתחיל'],
    ]);
    const sheets = await readSheets('g.xlsx', new Uint8Array(await book.xlsx.writeBuffer()));
    const kinds = SMART_KINDS_BY_VERTICAL.swim;
    const [roster, plain] = sheets.map((s) =>
      readSheetByRules(kinds, s.table.headers, s.sheetName, s.table.rows),
    );
    expect(roster?.kind).toBe('families');
    expect(roster?.mapping).toMatchObject({
      '1': 'childFullName',
      '2': 'parentFullName',
      '3': 'email',
      '4': 'phone',
      '5': 'childGender',
      '8': 'group',
    });
    expect(sheets[0]?.table.rows.map((r) => r[8])).toEqual([
      'יום ראשון 16:20 קבוצת מתחילים - בנות',
      'יום שני 17:00 קבוצת מתקדמים',
    ]);
    expect(sheets[0]?.rowNumbers).toEqual([4, 8]);
    expect(plain?.kind).toBe('families');
    expect(plain?.mapping).toMatchObject({
      '0': 'childFullName',
      '1': 'parentFullName',
      '2': 'email',
      '3': 'phone',
      '4': 'childGender',
    });
  });
  it('reads every visible sheet with its name and leaves empty sheets out', async () => {
    const sheets = await readSheets('old-system.xlsx', await workbook());
    expect(sheets.map((s) => s.sheetName)).toEqual([
      "ג' 17.00 מתקדמים",
      "ד' 16.00 מתחילים",
      'מדריכים',
      'מחירון',
    ]);
    const csv = await readSheets(
      'a.csv',
      new TextEncoder().encode('שם הילד,טלפון\nדנה,0501234567\n'),
    );
    expect(csv).toEqual([
      {
        sheetName: null,
        table: { headers: ['שם הילד', 'טלפון'], rows: [['דנה', '0501234567']] },
        rowNumbers: [2],
      },
    ]);
    expect(await code(readSheets('a.xls', new Uint8Array([1])))).toBe('imports.errors.format');
    expect(await code(readSheets('a.csv', new TextEncoder().encode('\n\n')))).toBe(
      'imports.errors.empty',
    );
  });

  it('tells the group sheets, the team and the price list apart by their columns and names', async () => {
    const sheets = await readUpload();
    expect(sheets.map((s) => s.kind)).toEqual(['families', 'families', 'staff', 'skip']);
  });
});

describe('a smart import', () => {
  let id = '';

  it('keeps the read sheets as a draft and previews one plan for all of them', async () => {
    id = await owner((tx) =>
      createSmartDraft(tx, ctx, { fileNames: ['old-system.xlsx'], sheets: [] }).catch(() => ''),
    );
    expect(id).toBe('');
    id = await owner(async (tx) =>
      createSmartDraft(tx, ctx, { fileNames: ['old-system.xlsx'], sheets: await readUpload() }),
    );
    const { plan } = await owner((tx) => previewSmartImport(tx, id));
    // The Shaked family has a child in each group's sheet: one family, two children.
    expect(plan.totals).toMatchObject({ families: 2, children: 3, staff: 1, skippedSheets: 1 });
    expect(plan.totals.balanceAgorot).toBe(12000);
    expect(plan.issues).toContainEqual(
      expect.objectContaining({ sheet: 's2', row: 3, code: 'missingName', severity: 'error' }),
    );
  });

  it('takes the owner’s corrections: another kind, and her own columns', async () => {
    await owner((tx) =>
      saveSmartSheet(tx, SmartSheetInput.parse({ importId: id, sheet: 's3', kind: 'skip' })),
    );
    let { plan } = await owner((tx) => previewSmartImport(tx, id));
    expect(plan.totals.staff).toBe(0);
    await owner((tx) =>
      saveSmartSheet(tx, SmartSheetInput.parse({ importId: id, sheet: 's3', kind: 'staff' })),
    );
    await owner((tx) =>
      saveSmartSheet(
        tx,
        SmartSheetInput.parse({
          importId: id,
          sheet: 's3',
          kind: 'staff',
          edit: 'columns',
          col_0: 'fullName',
          col_1: 'phone',
          col_2: '',
          other: 'ignored',
        }),
      ),
    );
    const run = await owner((tx) => getSmartImport(tx, id));
    expect(run?.sheets[2]).toMatchObject({ kind: 'staff', by: 'owner', mapping: { 2: '' } });
    ({ plan } = await owner((tx) => previewSmartImport(tx, id)));
    expect(plan.totals.staff).toBe(1);
  });

  it('saves every sheet in one go, the team first, and drops the rows', async () => {
    const r = await owner((tx) =>
      commitSmartImport(tx, ctx, { importId: id, whatsappOptIn: true }, TEXTS),
    );
    expect(r).toMatchObject({ families: 2, children: 3, staff: 1 });
    const [{ n }] = await q(`select count(*)::int n from students where organization_id = $1`, [
      ctx.orgId,
    ]);
    expect(n).toBe(3);
    const [shaked] = await q(
      `select h.id, (select count(*)::int from students s where s.household_id = h.id) kids,
              (select sum(amount_agorot)::int from ledger_entries l where l.household_id = h.id) owed
       from households h join guardians g on g.household_id = h.id where g.phone_e164 = '+972507000001'`,
    );
    expect(shaked).toMatchObject({ kids: 2, owed: 12000 });
    const run = await owner((tx) => getSmartImport(tx, id));
    expect(run?.status).toBe('succeeded');
    expect(run?.sheets.every((s) => s.rows.length === 0)).toBe(true);
    expect(run?.sheets[0]?.rowCount).toBe(2);
    expect(run?.created.households).toHaveLength(2);
    expect(run?.created.staff).toHaveLength(1);
    expect(await owner((tx) => listSmartImports(tx))).toHaveLength(1);
    expect(await owner((tx) => importMandates(tx, id))).toHaveLength(2);
    // A saved import cannot be previewed or corrected any more.
    expect(await code(owner((tx) => previewSmartImport(tx, id)))).toBe('common.errors.notFound');
    expect(
      await code(
        owner((tx) =>
          saveSmartSheet(tx, SmartSheetInput.parse({ importId: id, sheet: 's1', kind: 'skip' })),
        ),
      ),
    ).toBe('common.errors.notFound');
  });

  it('a second upload of the same people joins them to their families instead of doubling them', async () => {
    const again = await owner(async (tx) =>
      createSmartDraft(tx, ctx, { fileNames: ['again.xlsx'], sheets: await readUpload() }),
    );
    const { plan } = await owner((tx) => previewSmartImport(tx, again));
    expect(plan.totals).toMatchObject({ families: 2, linked: 2, children: 0, staff: 0 });
    expect(plan.issues.filter((i) => i.code === 'alreadyThere')).toHaveLength(3);
    expect(plan.issues.filter((i) => i.code === 'linked')).toHaveLength(2);
    // The team member's phone is known too: team members are not joined, only reported.
    expect(plan.issues).toContainEqual(expect.objectContaining({ sheet: 's3', code: 'exists' }));
    await owner((tx) => discardSmartImport(tx, again));
    expect((await owner((tx) => getSmartImport(tx, again)))?.status).toBe('failed');
  });

  it('takes it all back within a day, then not again', async () => {
    const r = await owner((tx) => undoSmartImport(tx, ctx, id));
    expect(r).toEqual({ removed: 3, kept: 0 });
    const [{ n }] = await q(`select count(*)::int n from households where organization_id = $1`, [
      ctx.orgId,
    ]);
    expect(n).toBe(0);
    expect(await code(owner((tx) => undoSmartImport(tx, ctx, id)))).toBe(
      'imports.errors.undoClosed',
    );
    expect(
      await code(owner((tx) => undoSmartImport(tx, ctx, '00000000-0000-0000-0000-000000000000'))),
    ).toBe('common.errors.notFound');
  });

  it('refuses an upload with too many sheets or rows, or nothing to bring in', async () => {
    const one = (await readUpload())[3] as SmartSheet;
    const many = Array.from({ length: 31 }, (_, i) => ({ ...one, key: `s${i + 1}` }));
    expect(
      await code(owner((tx) => createSmartDraft(tx, ctx, { fileNames: ['x'], sheets: many }))),
    ).toBe('imports.errors.tooManySheets');
    const big = { ...one, rows: Array.from({ length: 6001 }, () => ['x', '1']) };
    expect(
      await code(owner((tx) => createSmartDraft(tx, ctx, { fileNames: ['x'], sheets: [big] }))),
    ).toBe('imports.errors.tooManyRows');
    const nothing = await owner((tx) =>
      createSmartDraft(tx, ctx, { fileNames: ['x'], sheets: [one] }),
    );
    expect(
      await code(
        owner((tx) =>
          commitSmartImport(tx, ctx, { importId: nothing, whatsappOptIn: false }, TEXTS),
        ),
      ),
    ).toBe('imports.errors.nothing');
  });
});

describe('cleaning up and joining people', () => {
  let id = '';
  let ghlFamily = '';

  beforeAll(async () => {
    // A family that came in from GHL earlier: a parent and a phone, no children yet.
    const [hh] = await q(
      `insert into households (organization_id, display_name) values ($1, 'משפחת גל (דמו)') returning id`,
      [ctx.orgId],
    );
    ghlFamily = hh.id;
    await q(
      `insert into guardians (organization_id, household_id, first_name, last_name, phone_e164)
       values ($1, $2, 'מיכל', 'גל', '+972507100001')`,
      [ctx.orgId, hh.id],
    );
    const sheet = (key: string, headers: string[], rows: string[][]): SmartSheet => {
      const r = readSheetByRules(IMPORT_KINDS_BY_VERTICAL.swim, headers, null);
      return {
        key,
        fileName: `${key}.csv`,
        sheetName: null,
        headers,
        rows,
        kind: r.kind,
        mapping: r.mapping,
        by: 'rules',
        why: null,
        matched: r.matched,
      };
    };
    const sheets = [
      sheet(
        's1',
        ['שם הילד', 'שם הורה', 'טלפון', 'טלפון הורה 2', 'חוב'],
        [
          // The GHL family's child, with a debt the office checks by hand.
          ['רוני גל', 'מיכל גל', '050-710-0001', '', '90'],
          // Two parents of one family, each on their own row.
          ['אורי נבון', 'דפנה נבון', '050-710-0002', '050-710-0003', ''],
          ['', 'אבי נבון', '050-710-0003', '', ''],
          ['עלמה נבון', 'אבי נבון', '050-710-0003', '', ''],
        ],
      ),
      // A group's list with no phones: the parent's name finds the family.
      sheet(
        's2',
        ['שם הילד', 'שם הורה', 'טלפון'],
        [
          ['שחר נבון', 'נבון דפנה', ''],
          ['זר לגמרי', 'מישהו אחר', ''],
        ],
      ),
    ];
    id = await owner((tx) => createSmartDraft(tx, ctx, { fileNames: ['clean.csv'], sheets }));
  });

  it('joins a known phone to its family, two parents into one family, and a phone-less row by name', async () => {
    const { plan } = await owner((tx) => previewSmartImport(tx, id));
    const fams = plan.plans.families?.families ?? [];
    expect(plan.totals).toMatchObject({ families: 2, linked: 1, children: 4 });
    expect(fams.find((f) => f.householdId === ghlFamily)?.children.map((c) => c.firstName)).toEqual(
      ['רוני'],
    );
    const navon = fams.find((f) => f.displayName === 'נבון');
    expect(navon?.children.map((c) => c.firstName)).toEqual(['אורי', 'עלמה', 'שחר']);
    expect(plan.merges).toEqual([
      expect.objectContaining({ why: 'secondParent', sheet: 's1', row: 4, into: 'נבון' }),
      expect.objectContaining({ why: 'name', sheet: 's2', row: 2, into: 'נבון' }),
    ]);
    expect(plan.issues).toContainEqual(
      expect.objectContaining({ sheet: 's1', row: 2, code: 'balanceLinked' }),
    );
    expect(plan.issues).toContainEqual(
      expect.objectContaining({ sheet: 's2', row: 3, code: 'noContact', severity: 'error' }),
    );
  });

  it('lets the owner keep a joining apart, and let it stand again', async () => {
    const byName = (await owner((tx) => previewSmartImport(tx, id))).plan.merges[1]!;
    await owner((tx) =>
      keepApart(tx, KeepApartInput.parse({ importId: id, key: byName.key, choice: 'apart' })),
    );
    let { plan } = await owner((tx) => previewSmartImport(tx, id));
    expect(plan.merges).toHaveLength(1);
    expect(plan.totals.children).toBe(3);
    await owner((tx) =>
      keepApart(tx, KeepApartInput.parse({ importId: id, key: byName.key, choice: 'join' })),
    );
    ({ plan } = await owner((tx) => previewSmartImport(tx, id)));
    expect(plan.merges).toHaveLength(2);
  });

  it('adds the children to the family that was there, and takes only them back', async () => {
    await owner((tx) => commitSmartImport(tx, ctx, { importId: id, whatsappOptIn: false }, TEXTS));
    const kids = await q(`select first_name from students where household_id = $1`, [ghlFamily]);
    expect(kids.map((k) => k.first_name)).toEqual(['רוני']);
    const [{ owed }] = await q(
      `select coalesce(sum(amount_agorot), 0)::int owed from ledger_entries where household_id = $1`,
      [ghlFamily],
    );
    expect(owed).toBe(0);
    const [{ guardians }] = await q(
      `select count(*)::int guardians from guardians g join households h on h.id = g.household_id
       where h.display_name = 'נבון'`,
    );
    expect(guardians).toBe(2);
    const r = await owner((tx) => undoSmartImport(tx, ctx, id));
    expect(r).toEqual({ removed: 2, kept: 0 });
    const [{ n }] = await q(`select count(*)::int n from households where id = $1`, [ghlFamily]);
    expect(n).toBe(1);
    expect(await q(`select 1 from students where household_id = $1`, [ghlFamily])).toHaveLength(0);
  });
});

describe('opening the groups the files name', () => {
  let id: string;
  let venue: string;
  let existing: string;
  let pool: string;
  let lanes: string[];
  let program: string;

  beforeAll(async () => {
    const one = async (text: string, params: unknown[]) => (await q(text, params))[0].id as string;
    venue = await one(
      `insert into venues (organization_id, name, kind) values ($1, 'גבעת זאב', 'municipal') returning id`,
      [ctx.orgId],
    );
    pool = await one(
      `insert into pools (organization_id, venue_id, name) values ($1, $2, 'בריכה') returning id`,
      [ctx.orgId, venue],
    );
    lanes = [
      await one(
        `insert into lanes (organization_id, pool_id, label, ordinal) values ($1, $2, '1', 1) returning id`,
        [ctx.orgId, pool],
      ),
      await one(
        `insert into lanes (organization_id, pool_id, label, ordinal) values ($1, $2, '2', 2) returning id`,
        [ctx.orgId, pool],
      ),
    ];
    const window = await one(
      `insert into venue_operating_windows (organization_id, venue_id, pool_id, weekday, starts_at, ends_at, gender_restriction, effective_from)
       values ($1, $2, $3, 2, '16:00', '19:00', 'mixed', '2026-01-01') returning id`,
      [ctx.orgId, venue, pool],
    );
    for (const lane of lanes) {
      await q(
        `insert into operating_window_lanes (organization_id, pool_id, window_id, lane_id) values ($1, $2, $3, $4)`,
        [ctx.orgId, pool, window, lane],
      );
    }
    program = await one(
      `insert into programs (organization_id, code, kind, name_he, default_duration_min, default_capacity)
       values ($1, 'kids', 'group_kids', 'קבוצות ילדים', 45, 8) returning id`,
      [ctx.orgId],
    );
    await q(
      `insert into levels (organization_id, program_id, code, name_he, ordinal) values ($1, $2, 'adv', 'מתקדמים', 1)`,
      [ctx.orgId, program],
    );
    existing = await owner((tx) =>
      createGroup(
        tx,
        ctx,
        TemplateInput.parse({
          name: 'שלישי אחה"צ',
          programId: program,
          venueId: venue,
          poolId: pool,
          weekday: 2,
          startsAt: '17:00',
          durationMin: 45,
          laneIds: lanes,
          admittedGender: 'mixed',
          capacity: 8,
          effectiveFrom: '2026-01-01',
        }),
      ),
    );
    const families = readSheetByRules(
      IMPORT_KINDS_BY_VERTICAL.swim,
      ['שם הילד', 'שם הורה', 'טלפון', 'קבוצה'],
      null,
    );
    const wednesday = readSheetByRules(
      IMPORT_KINDS_BY_VERTICAL.swim,
      ['שם הילד', 'שם הורה', 'טלפון'],
      null,
    );
    const sheets: SmartSheet[] = [
      {
        key: 's1',
        fileName: 'groups.xlsx',
        sheetName: 'כל הקבוצות',
        headers: ['שם הילד', 'שם הורה', 'טלפון', 'קבוצה'],
        rows: [
          ['אביב טל', 'שקד טל', '050-720-0001', "ג' 17:00 גבעת זאב"],
          ['בר טל', 'שקד טל', '050-720-0001', "ב' 18:00 בריכת אפרת מתקדמים"],
          ['גל רון', 'מאיה רון', '050-720-0002', 'דולפינים'],
        ],
        kind: families.kind,
        mapping: families.mapping,
        by: 'rules',
        why: null,
        matched: families.matched,
      },
      // A sheet named after its group, with no group column: it meets at the school's only place.
      {
        key: 's2',
        fileName: 'groups.xlsx',
        sheetName: 'רביעי 16.00',
        headers: ['שם הילד', 'שם הורה', 'טלפון'],
        // אביב is in the Tuesday group too: one child, placed in both (stage ב׳ 3).
        rows: [
          ['דור רון', 'מאיה רון', '050-720-0002'],
          ['אביב טל', 'שקד טל', '050-720-0001'],
        ],
        kind: wednesday.kind,
        mapping: wednesday.mapping,
        by: 'rules',
        why: null,
        matched: wednesday.matched,
      },
    ];
    id = await owner((tx) => createSmartDraft(tx, ctx, { fileNames: ['groups.xlsx'], sheets }));
  });

  it('finds the group the school has, plans the new ones and a new place, and leaves the unclear one', async () => {
    const { plan, setup } = await owner((tx) => previewSmartImport(tx, id));
    expect(setup?.groups.map((g) => [g.text, g.groupId, g.missing])).toEqual([
      ["ג' 17:00 גבעת זאב", existing, []],
      ["ב' 18:00 בריכת אפרת מתקדמים", null, []],
      ['דולפינים', null, ['day', 'time']],
      ['רביעי 16.00', null, []],
    ]);
    expect(setup?.groups[3]).toMatchObject({ venueId: venue, weekday: 3, startsAt: '16:00' });
    expect(setup?.venues).toEqual([{ name: 'בריכת אפרת', groups: 1 }]);
    const unknown = plan.issues.filter((i) => i.code === 'unknownGroup');
    expect(unknown.map((i) => i.value)).toEqual(['דולפינים']);
  });

  it('lets the owner leave a group closed, and open it again', async () => {
    const key = (await owner((tx) => previewSmartImport(tx, id))).setup?.groups[1]?.key as string;
    await owner((tx) =>
      setupChoice(tx, SetupChoiceInput.parse({ importId: id, key, choice: 'off' })),
    );
    const closed = await owner((tx) => previewSmartImport(tx, id));
    let { setup } = closed;
    const { plan } = closed;
    expect(setup?.groups[1]?.off).toBe(true);
    expect(setup?.venues).toEqual([]);
    expect(plan.issues.filter((i) => i.code === 'unknownGroup')).toHaveLength(2);
    await owner((tx) =>
      setupChoice(tx, SetupChoiceInput.parse({ importId: id, key, choice: 'on' })),
    );
    ({ setup } = await owner((tx) => previewSmartImport(tx, id)));
    expect(setup?.groups[1]?.off).toBe(false);
  });

  it('opens the groups and the place on saving, places the children, and takes it all back', async () => {
    await owner((tx) => commitSmartImport(tx, ctx, { importId: id, whatsappOptIn: false }, TEXTS));
    const run = await owner((tx) => getSmartImport(tx, id));
    expect(run?.stats).toMatchObject({ groupsOpened: 2, venuesOpened: 1 });
    const placed = await q(
      `select s.first_name, t.name, t.weekday, t.starts_at::text, v.name venue
       from enrollments e join students s on s.id = e.student_id
       join class_templates t on t.id = e.class_template_id join venues v on v.id = t.venue_id
       order by s.first_name, t.weekday`,
    );
    expect(placed).toEqual([
      {
        first_name: 'אביב',
        name: 'שלישי אחה"צ',
        weekday: 2,
        starts_at: '17:00:00',
        venue: 'גבעת זאב',
      },
      {
        first_name: 'אביב',
        name: 'רביעי 16.00',
        weekday: 3,
        starts_at: '16:00:00',
        venue: 'גבעת זאב',
      },
      {
        first_name: 'בר',
        name: "ב' 18:00 בריכת אפרת מתקדמים",
        weekday: 1,
        starts_at: '18:00:00',
        venue: 'בריכת אפרת',
      },
      {
        first_name: 'דור',
        name: 'רביעי 16.00',
        weekday: 3,
        starts_at: '16:00:00',
        venue: 'גבעת זאב',
      },
    ]);
    // Wednesday had no opening hours at that place: they were added for the group.
    const [{ n }] = await q(
      `select count(*)::int n from venue_operating_windows where venue_id = $1 and weekday = 3`,
      [venue],
    );
    expect(n).toBe(1);
    const r = await owner((tx) => undoSmartImport(tx, ctx, id));
    expect(r.kept).toBe(0);
    expect(await q(`select 1 from venues where name = 'בריכת אפרת'`)).toHaveLength(0);
    expect(await q(`select 1 from class_templates where name = 'רביעי 16.00'`)).toHaveLength(0);
    expect(await q(`select 1 from class_templates where id = $1`, [existing])).toHaveLength(1);
  });

  it('moves a child the sheet read again places in another group, and undo puts it back (stage ב׳ 4)', async () => {
    const early = await owner((tx) =>
      createGroup(
        tx,
        ctx,
        TemplateInput.parse({
          name: 'שלישי מוקדם',
          programId: program,
          venueId: venue,
          poolId: pool,
          weekday: 2,
          startsAt: '16:00',
          durationMin: 45,
          laneIds: lanes,
          admittedGender: 'mixed',
          capacity: 8,
          effectiveFrom: '2026-01-01',
        }),
      ),
    );
    const LINK = 'https://docs.google.com/spreadsheets/d/demo-moves/edit';
    const headers = ['שם הילד', 'שם הורה', 'טלפון', 'קבוצה'];
    const read = (group: string): SmartSheet[] => {
      const r = readSheetByRules(IMPORT_KINDS_BY_VERTICAL.swim, headers, null);
      return [
        {
          key: 's1',
          fileName: 'Google Sheets',
          sheetName: 'קבוצות',
          headers,
          rows: [['ליאור מור', 'אלה מור', '050-730-0001', group]],
          kind: r.kind,
          mapping: r.mapping,
          by: 'rules',
          why: null,
          matched: r.matched,
        },
      ];
    };
    const first = await owner((tx) =>
      createSmartDraft(tx, ctx, {
        fileNames: ['Google Sheets'],
        link: LINK,
        sheets: read('שלישי אחה"צ'),
      }),
    );
    await owner((tx) =>
      commitSmartImport(tx, ctx, { importId: first, whatsappOptIn: false }, TEXTS),
    );
    const seats = () =>
      q(
        `select t.name, e.status, e.ends_on is null as open from enrollments e
         join students s on s.id = e.student_id join class_templates t on t.id = e.class_template_id
         where s.first_name = 'ליאור' order by e.created_at`,
      );
    expect(await seats()).toEqual([{ name: 'שלישי אחה"צ', status: 'active', open: true }]);

    const again = await owner((tx) =>
      createSmartDraft(tx, ctx, {
        fileNames: ['Google Sheets'],
        link: LINK,
        syncOf: first,
        sheets: read('שלישי מוקדם'),
      }),
    );
    let { sync } = await owner((tx) => previewSmartImport(tx, again));
    expect(sync?.moves).toEqual([
      expect.objectContaining({
        key: 'move:2',
        firstName: 'ליאור',
        from: { groupId: existing, groupName: 'שלישי אחה"צ' },
        to: { groupId: early, groupName: 'שלישי מוקדם' },
      }),
    ]);
    // The owner keeps the child where it is, then lets the move stand again.
    await owner((tx) =>
      keepApart(tx, KeepApartInput.parse({ importId: again, key: 'move:2', choice: 'apart' })),
    );
    ({ sync } = await owner((tx) => previewSmartImport(tx, again)));
    expect(sync?.moves[0]?.off).toBe(true);
    await owner((tx) =>
      keepApart(tx, KeepApartInput.parse({ importId: again, key: 'move:2', choice: 'join' })),
    );
    await owner((tx) =>
      commitSmartImport(tx, ctx, { importId: again, whatsappOptIn: false }, TEXTS),
    );
    expect((await owner((tx) => getSmartImport(tx, again)))?.stats.moved).toBe(1);
    expect(await seats()).toEqual([
      { name: 'שלישי אחה"צ', status: 'completed', open: false },
      { name: 'שלישי מוקדם', status: 'active', open: true },
    ]);
    await owner((tx) => undoSmartImport(tx, ctx, again));
    expect(await seats()).toEqual([{ name: 'שלישי אחה"צ', status: 'active', open: true }]);
    await owner((tx) => undoSmartImport(tx, ctx, first));
  });
});

describe('standing orders already at the processor', () => {
  it('joins each to its family by phone, so nobody is asked to sign again, and undo takes them back', async () => {
    // A family already in the system, whose standing order is in the processor's list too.
    const [hh] = await q(
      `insert into households (organization_id, display_name) values ($1, 'משפחת רז (דמו)') returning id`,
      [ctx.orgId],
    );
    await q(
      `insert into guardians (organization_id, household_id, first_name, last_name, phone_e164)
       values ($1, $2, 'ליאת', 'רז', '+972507500001')`,
      [ctx.orgId, hh.id],
    );
    const sheet = (key: string, headers: string[], rows: string[][], name: string | null) => {
      const r = readSheetByRules(SMART_KINDS_BY_VERTICAL.swim, headers, name);
      return {
        key,
        fileName: 'grow.xlsx',
        sheetName: name,
        headers,
        rows,
        kind: r.kind,
        mapping: r.mapping,
        by: 'rules' as const,
        why: null,
        matched: r.matched,
      };
    };
    const sheets = [
      sheet(
        's1',
        ['שם הילד', 'שם הורה', 'טלפון'],
        [
          ['עידו אלמוג', 'נטע אלמוג', '050-750-0002'],
          ['יובל שחר', 'אסף שחר', '050-750-0003'],
        ],
        'תלמידים',
      ),
      sheet(
        's2',
        ['שם לקוח', 'טלפון', 'סכום חודשי', 'יום חיוב', '4 ספרות', 'מספר הוראה', 'סטטוס'],
        [
          ['ליאת רז', '050-750-0001', '320', '10', '**** 1111', 'GR-1', 'פעיל'],
          ['נטע אלמוג', '050-750-0002', '280', '1', '2222', 'GR-2', 'פעיל'],
          ['מישהי', '050-750-0099', '280', '1', '3333', 'GR-3', 'פעיל'],
          ['אסף שחר', '050-750-0003', '280', '1', '4444', 'GR-4', 'בוטל'],
        ],
        'הוראות קבע',
      ),
    ];
    expect(sheets[1]?.kind).toBe('mandates');
    const id = await owner((tx) => createSmartDraft(tx, ctx, { fileNames: ['grow.xlsx'], sheets }));
    const { plan } = await owner((tx) => previewSmartImport(tx, id));
    expect(plan.totals).toMatchObject({ families: 2, mandates: 2 });
    expect(plan.issues.map((i) => [i.sheet, i.row, i.code])).toEqual([
      ['s2', 4, 'mandateNoFamily'],
      ['s2', 5, 'mandateEnded'],
    ]);
    await owner((tx) => commitSmartImport(tx, ctx, { importId: id, whatsappOptIn: false }, TEXTS));
    const orders = await q(
      `select h.display_name, o.provider, o.mandate_id, o.card_last4, o.day_of_month, o.amount_agorot
       from standing_orders o join households h on h.id = o.household_id order by o.mandate_id`,
    );
    expect(orders).toEqual([
      {
        display_name: 'משפחת רז (דמו)',
        provider: 'imported',
        mandate_id: 'GR-1',
        card_last4: '1111',
        day_of_month: 10,
        amount_agorot: 32000,
      },
      expect.objectContaining({ mandate_id: 'GR-2', card_last4: '2222', amount_agorot: 28000 }),
    ]);
    // The new family with a standing order counts as signed; the other one still needs to sign.
    const states = await owner((tx) => importMandates(tx, id));
    expect(states.map((m) => [m.name, m.state]).sort()).toEqual(
      [
        ['אלמוג', 'signed'],
        ['שחר', 'none'],
      ].sort(),
    );
    const r = await owner((tx) => undoSmartImport(tx, ctx, id));
    expect(r.kept).toBe(0);
    expect(await q(`select 1 from standing_orders`)).toHaveLength(0);
    expect(await q(`select 1 from households where id = $1`, [hh.id])).toHaveLength(1);
  });
});

describe('places filled on saving (stage ב׳ 2)', () => {
  it('puts a child with no group on the waiting list with the days asked for, keeps the rest in the note, and undo takes it back', async () => {
    const [program] = await q(
      `select id from programs where organization_id = $1 and active order by created_at limit 1`,
      [ctx.orgId],
    );
    const programId =
      program?.id ??
      (
        await q(
          `insert into programs (organization_id, code, kind, name_he, default_duration_min, default_capacity)
           values ($1, 'wl', 'group', 'קבוצות (דמו)', 45, 8) returning id`,
          [ctx.orgId],
        )
      )[0].id;
    const headers = ['שם הילד', 'שם הורה', 'טלפון', 'רשימת המתנה', 'סוג מנוי'];
    const r = readSheetByRules(SMART_KINDS_BY_VERTICAL.swim, headers, 'נרשמים');
    const sheets: SmartSheet[] = [
      {
        key: 's1',
        fileName: 'signups.xlsx',
        sheetName: 'נרשמים',
        headers,
        rows: [['מאיה גל', 'רונית גל', '050-760-0001', 'מעדיפים שני או רביעי', 'כרטיסייה 10']],
        kind: r.kind,
        mapping: r.mapping,
        by: 'rules',
        why: null,
        matched: r.matched,
        rowFacts: { 0: [{ place: 'consent', text: 'מחכה להצהרת בריאות' }] },
        rowsRead: 1,
      },
    ];
    expect(sheets[0]?.kind).toBe('families');
    const id = await owner((tx) =>
      createSmartDraft(tx, ctx, { fileNames: ['signups.xlsx'], sheets }),
    );
    const { plan } = await owner((tx) => previewSmartImport(tx, id));
    expect(plan.totals.waitlist).toBe(1);
    await owner((tx) => commitSmartImport(tx, ctx, { importId: id, whatsappOptIn: false }, TEXTS));
    const waiting = await q(
      `select w.program_id, w.preferred_weekdays, w.notes, s.first_name
       from waitlist_entries w join students s on s.id = w.student_id`,
    );
    expect(waiting).toEqual([
      {
        program_id: programId,
        preferred_weekdays: [1, 3],
        notes: 'מעדיפים שני או רביעי',
        first_name: 'מאיה',
      },
    ]);
    const [hh] = await q(
      `select h.notes from households h join students s on s.household_id = h.id where s.first_name = 'מאיה'`,
    );
    expect(hh.notes).toBe(
      'רשימת המתנה: מעדיפים שני או רביעי\nסוג מנוי: כרטיסייה 10\nמחכה להצהרת בריאות',
    );
    await owner((tx) => undoSmartImport(tx, ctx, id));
    expect(await q(`select 1 from waitlist_entries`)).toHaveLength(0);
    expect(await q(`select 1 from students where first_name = 'מאיה'`)).toHaveLength(0);
  });
});

describe('reading the same sheet again (stage ב׳ 4)', () => {
  const LINK = 'https://docs.google.com/spreadsheets/d/demo-sync/edit';
  const headers = ['שם הילד', 'שם הורה', 'טלפון', 'הערה פנימית'];
  const read = (rows: string[][]): SmartSheet[] => {
    const r = readSheetByRules(SMART_KINDS_BY_VERTICAL.swim, headers, 'רשימה');
    return [
      {
        key: 's1',
        fileName: 'Google Sheets',
        sheetName: 'רשימה',
        headers,
        rows,
        kind: r.kind,
        mapping: r.mapping,
        by: 'rules',
        why: null,
        matched: r.matched,
      },
    ];
  };

  it('keeps the link and the owner’s columns, and the next read says what changed', async () => {
    const first = await owner((tx) =>
      createSmartDraft(tx, ctx, {
        fileNames: ['Google Sheets'],
        link: LINK,
        sheets: read([
          ['ליה שמש', 'רותם שמש', '050-780-0001', 'לא לשים בקבוצה'],
          ['איתי דגן', 'נגה דגן', '050-780-0002', ''],
        ]),
      }),
    );
    // The owner says the last column is nothing the system keeps.
    await owner((tx) =>
      saveSmartSheet(
        tx,
        SmartSheetInput.parse({
          importId: first,
          sheet: 's1',
          kind: 'families',
          edit: 'columns',
          col_0: 'childFullName',
          col_1: 'parentFullName',
          col_2: 'phone',
          col_3: '',
        }),
      ),
    );
    expect((await owner((tx) => getSmartImport(tx, first)))?.link).toBe(LINK);
    expect(await owner((tx) => previewSmartImport(tx, first))).toMatchObject({ sync: null });
    await owner((tx) =>
      commitSmartImport(tx, ctx, { importId: first, whatsappOptIn: false }, TEXTS),
    );
    const last = await owner((tx) => lastSheetImport(tx));
    expect(last).toMatchObject({ id: first, link: LINK, syncOf: null });
    expect((await owner((tx) => familiesFromLink(tx, LINK))).map((f) => f.name).sort()).toEqual([
      'דגן',
      'שמש',
    ]);

    // A week later: ליה has a brother, איתי left, and a new family signed up.
    const sheets = carryCorrections(
      read([
        ['ליה שמש', 'רותם שמש', '050-780-0001', 'לא לשים בקבוצה'],
        ['עידו שמש', 'רותם שמש', '050-780-0001', ''],
        ['תמר כהן', 'שירה כהן', '050-780-0003', ''],
      ]),
      last?.sheets ?? [],
    );
    expect(sheets[0]).toMatchObject({ by: 'owner', mapping: { 3: '' } });
    const again = await owner((tx) =>
      createSmartDraft(tx, ctx, {
        fileNames: ['Google Sheets'],
        link: LINK,
        syncOf: first,
        sheets,
      }),
    );
    const { run, sync } = await owner((tx) => previewSmartImport(tx, again));
    expect(run).toMatchObject({ link: LINK, syncOf: first });
    expect(sync).toMatchObject({
      newFamilies: 1,
      newFamilyChildren: 1,
      grownFamilies: 1,
      addedChildren: 1,
      stillThere: 1,
      gone: [expect.objectContaining({ name: 'דגן' })],
    });
    expect(sync?.since).toBeInstanceOf(Date);
    await owner((tx) =>
      commitSmartImport(tx, ctx, { importId: again, whatsappOptIn: false }, TEXTS),
    );
    const kids = await q(
      `select s.first_name from students s join households h on h.id = s.household_id
       where h.display_name = 'שמש' order by s.first_name`,
    );
    expect(kids.map((k) => k.first_name)).toEqual(['ליה', 'עידו']);
    // Nobody is removed: the family that left the sheet is still in, and the newest read is the one to repeat.
    expect(await q(`select 1 from households where display_name = 'דגן'`)).toHaveLength(1);
    expect((await owner((tx) => lastSheetImport(tx)))?.id).toBe(again);
    expect(await owner((tx) => familiesFromLink(tx, LINK))).toHaveLength(3);

    // A read that was taken back counts for nothing.
    await owner((tx) => undoSmartImport(tx, ctx, again));
    expect((await owner((tx) => familiesFromLink(tx, LINK))).map((f) => f.name).sort()).toEqual([
      'דגן',
      'שמש',
    ]);
    expect((await owner((tx) => lastSheetImport(tx)))?.id).toBe(first);
  });
  it('keeps a read of Arbox as its own source, which the sheet’s read-again never offers', async () => {
    expect(await owner((tx) => lastLinkImport(tx, ARBOX_LINK))).toBeNull();
    const arbox = await owner((tx) =>
      createSmartDraft(tx, ctx, {
        fileNames: ['Arbox'],
        link: ARBOX_LINK,
        sheets: read([['גיל אור', 'דנה אור', '050-780-0009', '']]),
      }),
    );
    await owner((tx) =>
      commitSmartImport(tx, ctx, { importId: arbox, whatsappOptIn: false }, TEXTS),
    );
    expect(await owner((tx) => lastLinkImport(tx, ARBOX_LINK))).toMatchObject({
      id: arbox,
      link: ARBOX_LINK,
    });
    expect((await owner((tx) => lastSheetImport(tx)))?.link).toBe(LINK);
    expect((await owner((tx) => lastLinkImport(tx, LINK)))?.link).toBe(LINK);
  });
  it('learns from what the owner corrected (stage ב׳ 5)', async () => {
    const learned = await owner((tx) => learnedFromImports(tx));
    expect(learned.columns.get('families')?.get('הערה פנימית')).toBe('');
    expect(learned.sheets.get('הערה פנימית|טלפון|שם הורה|שם הילד')).toBe('families');
  });
  it('shares the headers she gave a field with other schools, which see them once three schools agree (stage ב׳ 5b)', async () => {
    const sheets: SmartSheet[] = [
      {
        key: 's1',
        fileName: 'x.xlsx',
        sheetName: null,
        headers: ['נייד הורה', 'הערה פנימית'],
        rows: [],
        kind: 'families',
        mapping: { 0: 'phone', 1: '' },
        by: 'owner',
        why: null,
        matched: [],
      },
    ];
    expect(await owner((tx) => teachSharedHeaders(tx, sheets))).toBe(1);
    expect(await owner((tx) => teachSharedHeaders(tx, [{ ...sheets[0]!, by: 'rules' }]))).toBe(0);
    // One school is not enough.
    expect(await owner((tx) => sharedHeaders(tx))).toEqual([]);
  });
});
