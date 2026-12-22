/**
 * Another system the business connects for the import (Arbox first, docs/imports/ARBOX.md), against a real database
 * with RLS: the owner connects with a key that is checked and sealed; a wrong key is never saved; the office sees the
 * connection but cannot open the key; checking again and disconnecting. Every key is fake.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, type Tx } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { createDataKey, DomainError, type ServiceContext } from '@rswim/domain-core';
import type { ImportConnectionSummary } from '@rswim/contracts';
import {
  checkImportSystem,
  connectImportSystem,
  disconnectImportSystem,
  failureOf,
  listImportConnections,
  openImportKey,
  type SurveyConnection,
} from '../src';

let t: TestDatabase;
let ctx: ServiceContext;
let admin = '';

const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const as = <T>(user: string, fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: user, org_id: ctx.orgId }, fn);
const owner = <T>(fn: (tx: Tx) => Promise<T>) => as(ctx.userId as string, fn);
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return null;
};

const KEY = 'demo-arbox-key-not-real-7788';
const SUMMARY: ImportConnectionSummary = {
  locations: ['בריכת דמו'],
  clients: 12,
  staff: 2,
  plans: 3,
  leads: 4,
};
const seen: string[] = [];
const works: SurveyConnection = async (_p, key) => {
  seen.push(key);
  return SUMMARY;
};
const fails =
  (reason: string): SurveyConnection =>
  async () => {
    throw Object.assign(new Error('arbox'), { reason });
  };

beforeAll(async () => {
  t = await createTestDatabase();
  const master = Buffer.alloc(32, 9);
  process.env.RSWIM_MASTER_KEY = master.toString('base64');
  const [org] = await q(
    `insert into organizations (slug, name) values ('arbox', 'בית ספר ארבוקס (דמו)') returning id`,
  );
  await q(`insert into org_keys (organization_id, wrapped_dek) values ($1, $2)`, [
    org.id,
    createDataKey(master, org.id).wrapped,
  ]);
  const user = async (email: string, role: string) => {
    const [u] = await q(`insert into auth.users (email) values ($1) returning id`, [email]);
    await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, $3)`, [
      org.id,
      u.id,
      role,
    ]);
    return u.id as string;
  };
  ctx = { orgId: org.id, userId: await user('owner@arbox.test', 'owner') };
  admin = await user('admin@arbox.test', 'admin');
});
afterAll(async () => {
  await t.drop();
});

describe('connecting another system for the import', () => {
  it('never saves a key the system refuses, and keeps one the system did not answer for', async () => {
    expect(
      await codeOf(
        owner((tx) =>
          connectImportSystem(
            tx,
            ctx,
            { provider: 'arbox', key: KEY },
            { survey: fails('badKey') },
          ),
        ),
      ),
    ).toBe('imports.connect.errors.badKey');
    expect(await owner((tx) => listImportConnections(tx))).toEqual([]);

    const down = await owner((tx) =>
      connectImportSystem(
        tx,
        ctx,
        { provider: 'arbox', key: KEY },
        { survey: fails('unreachable') },
      ),
    );
    expect(down).toMatchObject({ status: 'failed', error: 'unreachable', summary: null });
    expect(failureOf(new Error('x'))).toBe('failed');
    expect(failureOf(null)).toBe('failed');
  });

  it('connects with a working key, seals it, and shows the office only that it is there', async () => {
    const r = await owner((tx) =>
      connectImportSystem(tx, ctx, { provider: 'arbox', key: ` ${KEY} ` }, { survey: works }),
    );
    expect(r).toMatchObject({ status: 'connected', error: null, summary: SUMMARY });
    expect(seen.at(-1)).toBe(KEY);
    const [row] = await q(`select enc_key, key_hint from import_connections`);
    expect(row.key_hint).toBe('7788');
    expect(Buffer.from(row.enc_key).toString('utf8')).not.toContain(KEY);
    expect(await owner((tx) => openImportKey(tx, ctx, 'arbox'))).toBe(KEY);

    const view = await as(admin, (tx) => listImportConnections(tx));
    expect(view).toEqual([
      expect.objectContaining({
        provider: 'arbox',
        status: 'connected',
        keyHint: '7788',
        summary: SUMMARY,
      }),
    ]);
    expect(
      await as(admin, (tx) => openImportKey(tx, { ...ctx, userId: admin }, 'arbox')),
    ).toBeNull();
    expect(
      await codeOf(
        as(admin, (tx) =>
          connectImportSystem(
            tx,
            { ...ctx, userId: admin },
            { provider: 'arbox', key: 'other-key-0000' },
            { survey: works },
          ),
        ),
      ),
    ).toBe('imports.connect.errors.ownerOnly');
  });

  it('checks the saved key again and disconnects', async () => {
    const again = await owner((tx) =>
      checkImportSystem(tx, ctx, { provider: 'arbox' }, { survey: fails('rateLimited') }),
    );
    expect(again).toEqual({ status: 'failed', error: 'rateLimited', summary: null });
    // The counts of the last good check stay.
    expect((await owner((tx) => listImportConnections(tx)))[0]).toMatchObject({
      status: 'failed',
      checkError: 'rateLimited',
      summary: SUMMARY,
    });
    expect(
      await owner((tx) => checkImportSystem(tx, ctx, { provider: 'arbox' }, { survey: works })),
    ).toMatchObject({
      status: 'connected',
    });
    expect(await codeOf(as(admin, (tx) => disconnectImportSystem(tx, { provider: 'arbox' })))).toBe(
      'imports.connect.errors.notConnected',
    );
    await owner((tx) => disconnectImportSystem(tx, { provider: 'arbox' }));
    expect(await q(`select id from import_connections`)).toEqual([]);
    expect(
      await codeOf(
        owner((tx) => checkImportSystem(tx, ctx, { provider: 'arbox' }, { survey: works })),
      ),
    ).toBe('imports.connect.errors.notConnected');
    expect(await codeOf(owner((tx) => disconnectImportSystem(tx, { provider: 'arbox' })))).toBe(
      'imports.connect.errors.notConnected',
    );
  });
});
