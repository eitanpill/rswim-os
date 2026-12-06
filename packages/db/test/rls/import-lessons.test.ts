/**
 * The import brain's lessons across schools (stage ב׳ 5b): a school teaches only its own rows, nobody reads the
 * table, and a header is shared only once three schools taught it the same field.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../harness';
import { createOrgFixture, type OrgFixture } from '../fixtures';
import { sessions } from './session';

let t: TestDatabase;
let orgs: OrgFixture[];

beforeAll(async () => {
  t = await createTestDatabase();
  orgs = [];
  for (const label of ['org-a', 'org-b', 'org-c', 'org-d']) {
    orgs.push(await createOrgFixture(t.pool, label));
  }
});
afterAll(async () => {
  await t.drop();
});

const { as } = sessions(() => t.pool);
const org = (i: number) => orgs[i] as OrgFixture;

async function seed(lessons: [number, string, string, string][]) {
  await t.pool.query('delete from import_header_lessons');
  for (const [i, kind, header, field] of lessons) {
    await t.pool.query(
      `insert into import_header_lessons (organization_id, kind, header, field) values ($1, $2, $3, $4)`,
      [org(i).orgId, kind, header, field],
    );
  }
}

describe('import header lessons', () => {
  it('lets an owner or admin teach for her own school only', async () => {
    await as(org(0).users.owner, org(0).orgId, async (run) => {
      const [r] = await run<{ n: number }>(`select app.teach_import_headers($1::jsonb) as n`, [
        JSON.stringify([
          { kind: 'families', header: 'נייד אמא', field: 'guardianPhone' },
          { kind: 'families', header: 'נייד אמא', field: 'guardianPhone' },
        ]),
      ]);
      expect(r?.n).toBe(1);
      await expect(run(`select * from import_header_lessons`)).rejects.toThrow(/permission denied/);
      await expect(
        run(`insert into import_header_lessons values ($1, 'families', 'x', 'notes', now())`, [
          org(1).orgId,
        ]),
      ).rejects.toThrow(/permission denied/);
    });
    const rows = (await t.pool.query(`select organization_id from import_header_lessons`)).rows;
    expect(rows).toEqual([]);
    await as(org(0).users.admin, org(0).orgId, async (run) => {
      await expect(run(`select app.teach_import_headers('[]'::jsonb)`)).resolves.toBeDefined();
    });
    await as(org(0).users.instructor, org(0).orgId, async (run) => {
      await expect(
        run(
          `select app.teach_import_headers('[{"kind":"families","header":"a","field":"notes"}]')`,
        ),
      ).rejects.toThrow(/owner or admin/);
    });
    await as(org(0).users.owner, org(1).orgId, async (run) => {
      await expect(
        run(
          `select app.teach_import_headers('[{"kind":"families","header":"a","field":"notes"}]')`,
        ),
      ).rejects.toThrow(/owner or admin/);
    });
  });

  it('shares a header only when three schools agree, and only its top field', async () => {
    await seed([
      [0, 'families', 'נייד אמא', 'guardianPhone'],
      [1, 'families', 'נייד אמא', 'guardianPhone'],
      [2, 'families', 'נייד אמא', 'guardianPhone'],
      [3, 'families', 'נייד אמא', 'notes'],
      [0, 'families', 'שם הילד', 'childFirstName'],
      [1, 'families', 'שם הילד', 'childFirstName'],
      [0, 'staff', 'טלפון', 'phone'],
      [1, 'staff', 'טלפון', 'phone'],
      [2, 'staff', 'טלפון', 'phone'],
      [0, 'divers', 'הערות', 'notes'],
      [1, 'divers', 'הערות', 'notes'],
      [2, 'divers', 'הערות', 'notes'],
      [3, 'divers', 'הערות', 'medical'],
    ]);
    await as(org(3).users.owner, org(3).orgId, async (run) => {
      const shared = await run(
        `select kind, header, field from app.shared_import_headers() order by kind, header`,
      );
      expect(shared).toEqual([
        { kind: 'divers', header: 'הערות', field: 'notes' },
        { kind: 'families', header: 'נייד אמא', field: 'guardianPhone' },
        { kind: 'staff', header: 'טלפון', field: 'phone' },
      ]);
    });
    await as(org(3).users.parent, org(3).orgId, async (run) => {
      expect(await run(`select * from app.shared_import_headers()`)).toEqual([]);
    });
  });
});
