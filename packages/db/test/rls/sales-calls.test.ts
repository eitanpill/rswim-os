/**
 * The sales page's call requests (migration 0127): a visitor adds one only through public.request_sales_call, nobody
 * reads the table directly but the platform's admins, and a school's people see none of them.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../harness';
import { createOrgFixture, type OrgFixture } from '../fixtures';
import { sessions } from './session';

let t: TestDatabase;
let A: OrgFixture;
let platformAdmin: string;

const { as } = sessions(() => t.pool);

beforeAll(async () => {
  t = await createTestDatabase();
  A = await createOrgFixture(t.pool, 'calls-a');
  platformAdmin = randomUUID();
  await t.pool.query(`insert into auth.users (id, email) values ($1, $2)`, [
    platformAdmin,
    `platform-${platformAdmin.slice(0, 8)}@example.test`,
  ]);
  await t.pool.query(`insert into platform_admins (user_id) values ($1)`, [platformAdmin]);
});
afterAll(async () => {
  await t.drop();
});

async function asAnon<T>(
  fn: (q: (text: string, params?: unknown[]) => Promise<unknown[]>) => Promise<T>,
) {
  const c = await t.pool.connect();
  try {
    await c.query('begin');
    await c.query('set local role anon');
    return await fn(async (text, params) => (await c.query(text, params)).rows);
  } finally {
    await c.query('rollback');
    c.release();
  }
}

describe('sales call requests', () => {
  it('lets a visitor leave a request but read none', async () => {
    await asAnon(async (q) => {
      const rows = (await q(`select public.request_sales_call($1, $2, $3, $4) as id`, [
        ' דנה בדיקה ',
        '+972500000001',
        '',
        'utm_source=meta',
      ])) as { id: string }[];
      expect(rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    });
    await asAnon(async (q) => {
      await expect(q(`select * from sales_call_requests`)).rejects.toThrow(/permission denied/);
    });
    await asAnon(async (q) => {
      await expect(
        q(`insert into sales_call_requests (name, phone) values ('x y', '+972500000002')`),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it('refuses a name or phone out of bounds', async () => {
    await asAnon(async (q) => {
      await expect(
        q(`select public.request_sales_call('x', '+972500000001', null, null)`),
      ).rejects.toThrow(/sales_call_requests_size_check/);
    });
  });

  it('shows the requests to platform admins only', async () => {
    await t.pool.query(
      `insert into sales_call_requests (name, phone, school) values ('דנה בדיקה', '+972500000001', 'בריכת הדמו')`,
    );
    await as(A.users.owner, A.orgId, async (run) => {
      expect(await run(`select * from sales_call_requests`)).toEqual([]);
      await expect(run(`update sales_call_requests set name = 'אחר'`)).rejects.toThrow(
        /permission denied/,
      );
    });
    await as(platformAdmin, null, async (run) => {
      const rows = await run<{ name: string; school: string }>(
        `select name, school from sales_call_requests`,
      );
      expect(rows).toEqual([{ name: 'דנה בדיקה', school: 'בריכת הדמו' }]);
    });
  });
});
