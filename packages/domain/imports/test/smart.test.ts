/**
 * The smart import against a throwaway database, as the signed-in owner (RLS applies): a workbook with several sheets
 * read together, the owner's corrections, everything saved in one go and taken back. All names and phones are invented.
 */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IMPORT_KINDS_BY_VERTICAL } from '@rswim/contracts';
import { asUser, type Tx } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import {
  commitSmartImport,
  createSmartDraft,
  discardSmartImport,
  getSmartImport,
  importMandates,
  keepApart,
  KeepApartInput,
  listSmartImports,
  previewSmartImport,
  readSheetByRules,
  readSheets,
  saveSmartSheet,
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
      { sheetName: null, table: { headers: ['שם הילד', 'טלפון'], rows: [['דנה', '0501234567']] } },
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
    const r = await owner((tx) => undoSmartImport(tx, id));
    expect(r).toEqual({ removed: 3, kept: 0 });
    const [{ n }] = await q(`select count(*)::int n from households where organization_id = $1`, [
      ctx.orgId,
    ]);
    expect(n).toBe(0);
    expect(await code(owner((tx) => undoSmartImport(tx, id)))).toBe('imports.errors.undoClosed');
    expect(
      await code(owner((tx) => undoSmartImport(tx, '00000000-0000-0000-0000-000000000000'))),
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
    const r = await owner((tx) => undoSmartImport(tx, id));
    expect(r).toEqual({ removed: 2, kept: 0 });
    const [{ n }] = await q(`select count(*)::int n from households where id = $1`, [ghlFamily]);
    expect(n).toBe(1);
    expect(await q(`select 1 from students where household_id = $1`, [ghlFamily])).toHaveLength(0);
  });
});
