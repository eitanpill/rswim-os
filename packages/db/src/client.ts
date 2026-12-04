import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  // An idle connection the server dropped (a restart, the pooler, the live demo's nightly reset) must not crash the
  // process: the pool discards it and the next query opens a fresh one.
  pool.on('error', (err) => console.error('idle database connection lost:', err.message));
  pool.on('connect', serializeQueries);
  return pool;
}

/**
 * One connection runs one query at a time. A page that reads several things at once in one transaction
 * (`Promise.all` over the same `tx`) used to lean on pg's own queue, which pg 9 removes; this queue keeps the order
 * the queries were asked in, so those pages stay as they are.
 */
function serializeQueries(client: pg.PoolClient): void {
  const query = client.query.bind(client) as (...args: unknown[]) => unknown;
  let tail: Promise<unknown> = Promise.resolve();
  (client as unknown as { query: (...args: unknown[]) => unknown }).query = (
    ...args: unknown[]
  ) => {
    const first = args[0] as { submit?: unknown } | undefined;
    // Callback calls (the pool's own) and submittables (cursors, streams) go straight through.
    if (typeof args[args.length - 1] === 'function' || typeof first?.submit === 'function')
      return query(...args);
    const run = tail.then(() => query(...args));
    tail = run.catch(() => undefined);
    return run;
  };
}

export function createDb(pool: pg.Pool | pg.PoolClient): Db {
  return drizzle(pool, { schema });
}

/** The subset of JWT claims the database reads. Role and permissions are re-read live from memberships. */
export interface DbClaims {
  sub: string;
  org_id: string | null;
  [k: string]: unknown;
}

/**
 * Limits on one request's transaction (fix plan, stage 8): a runaway query or a transaction left open gives its
 * connection back instead of holding it.
 */
const requestLimits = sql`select set_config('statement_timeout', '60s', true),
                                 set_config('idle_in_transaction_session_timeout', '120s', true)`;

/**
 * Runs `fn` as a signed-in user: `authenticated` role + JWT claims, inside one transaction.
 * This is exactly what Supabase/PostgREST does per request, so RLS applies in full.
 */
export async function asUser<T>(db: Db, claims: DbClaims, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`);
    await tx.execute(requestLimits);
    await tx.execute(sql`set local role authenticated`);
    return fn(tx);
  });
}

/** Runs `fn` with no user at all (`anon`), for the few public reads before sign-in (a domain's branding). */
export async function asAnon<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(requestLimits);
    await tx.execute(sql`set local role anon`);
    return fn(tx);
  });
}
