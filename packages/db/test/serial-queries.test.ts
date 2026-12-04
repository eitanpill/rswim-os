import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { createDb, createPool } from '../src';
import { ADMIN_URL } from './harness';

const pool = createPool(ADMIN_URL, 2);
afterAll(() => pool.end());

it('runs queries asked at once in one transaction one after another, in the order asked', async () => {
  const warnings: string[] = [];
  const onWarning = (w: Error) => warnings.push(w.message);
  process.on('warning', onWarning);
  const rows = await createDb(pool).transaction((tx) =>
    Promise.all([1, 2, 3, 4].map((n) => tx.execute(sql`select pg_sleep(0.01), ${n}::int as n`))),
  );
  await new Promise((r) => setTimeout(r, 20));
  process.off('warning', onWarning);
  expect(rows.map((r) => r.rows[0]?.n)).toEqual([1, 2, 3, 4]);
  expect(warnings.filter((m) => m.includes('already executing a query'))).toEqual([]);
});
