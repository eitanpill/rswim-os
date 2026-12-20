/**
 * The WhatsApp scan's runs against a throwaway database: the owner asks (once at a time), an automatic one only for a
 * business that never had one, and the worker's result becomes an import draft. All names and phones are invented.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, type Tx } from '@rswim/db';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import {
  failWhatsappScan,
  finishWhatsappScan,
  getSmartImport,
  getWhatsappScan,
  latestWhatsappScan,
  requestWhatsappScan,
  startWhatsappScan,
  WHATSAPP_SCAN_REQUESTED,
} from '../src';

let t: TestDatabase;
let ctx: ServiceContext;

const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: ctx.userId as string, org_id: ctx.orgId }, fn);
const worker = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(t.db, ctx.orgId, fn);
const sys = () => ({ orgId: ctx.orgId, userId: null });

beforeAll(async () => {
  t = await createTestDatabase();
  const [org] = await q(
    `insert into organizations (slug, name) values ('scan', 'בית ספר לסריקה (דמו)') returning id`,
  );
  await q(`insert into org_settings (organization_id) values ($1)`, [org.id]);
  const [u] = await q(`insert into auth.users (email) values ('scan@example.test') returning id`);
  await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')`, [
    org.id,
    u.id,
  ]);
  ctx = { orgId: org.id, userId: u.id };
});

afterAll(async () => {
  await t?.drop();
});

describe('the WhatsApp scan', () => {
  it('starts by itself once, and the owner asks again whenever none is running', async () => {
    expect(await owner((tx) => latestWhatsappScan(tx))).toBeNull();
    const first = await worker((tx) => requestWhatsappScan(tx, sys(), { auto: true }));
    expect(first).toBeTruthy();
    const [ev] = await q(`select payload from outbox where event_type = $1`, [
      WHATSAPP_SCAN_REQUESTED,
    ]);
    expect(ev.payload).toEqual({ scanId: first });
    // Still running: another automatic one is not needed, and the owner is told it runs.
    expect(await worker((tx) => requestWhatsappScan(tx, sys(), { auto: true }))).toBeNull();
    let why: string | null = null;
    try {
      await owner((tx) => requestWhatsappScan(tx, ctx, { auto: false }));
    } catch (e) {
      why = toDomainError(e)?.code ?? null;
    }
    expect(why).toBe('whatsappScan.errors.running');

    await worker((tx) => startWhatsappScan(tx, first as string, 'ghl'));
    await worker((tx) => failWhatsappScan(tx, first as string, 'no_whatsapp'));
    const failed = await owner((tx) => latestWhatsappScan(tx));
    expect(failed).toMatchObject({
      status: 'failed',
      auto: true,
      from: 'ghl',
      error: 'no_whatsapp',
    });
    // A failed scan does not count: the next connection starts one by itself again.
    const second = await worker((tx) => requestWhatsappScan(tx, sys(), { auto: true }));
    expect(second).toBeTruthy();

    const draftId = await worker((tx) =>
      finishWhatsappScan(tx, sys(), second as string, {
        business: 'swim',
        children: [
          {
            ref: 0,
            firstName: 'נועה',
            lastName: 'דמו',
            parentName: null,
            status: 'enrolled',
            day: 'ראשון',
            time: '16:20',
            place: 'אפרת',
            private: false,
          },
          {
            ref: 1,
            firstName: 'גיא',
            lastName: null,
            parentName: null,
            status: 'lead',
            day: null,
            time: null,
            place: null,
            private: false,
          },
        ],
        chats: new Map([
          [0, { phone: '+972500000101', name: 'דנה דמו' }],
          [1, { phone: '+972500000102', name: 'משה דמו' }],
        ]),
        stats: { chats: 2, read: 2, answers: 3 },
      }),
    );
    expect(draftId).toBeTruthy();
    const done = await owner((tx) => getWhatsappScan(tx, second as string));
    expect(done).toMatchObject({
      status: 'succeeded',
      draftId,
      stats: { chats: 2, read: 2, answers: 3, rows: 1, groups: 1, leads: 1 },
    });
    const draft = await owner((tx) => getSmartImport(tx, draftId as string));
    expect(draft?.status).toBe('draft');
    // Done again (a retried step) changes nothing.
    expect(
      await worker((tx) =>
        finishWhatsappScan(tx, sys(), second as string, {
          business: 'swim',
          children: [],
          chats: new Map(),
          stats: {},
        }),
      ),
    ).toBe(draftId);
    expect(await worker((tx) => requestWhatsappScan(tx, sys(), { auto: true }))).toBeNull();

    // The owner asks again; a club's scan or one with nobody to seat makes no draft.
    const third = await owner((tx) => requestWhatsappScan(tx, ctx, { auto: false }));
    expect(
      await worker((tx) =>
        finishWhatsappScan(tx, sys(), third as string, {
          business: 'freediving',
          children: [],
          chats: new Map(),
          stats: {},
        }),
      ),
    ).toBeNull();
    expect(
      await owner((tx) => getWhatsappScan(tx, '00000000-0000-4000-8000-000000000000')),
    ).toBeNull();
  });
});
