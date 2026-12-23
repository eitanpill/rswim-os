/**
 * More questions for the owner's assistant (Pit 2026-12-23: 100 questions for ₪49, on the next monthly invoice), on
 * the fake demo school moved to the growth plan. Only a school we charge by its saved card may buy; the database
 * fills the pack from the plan and refuses the rest; next month's invoice carries the price.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, sql, type Tx } from '@rswim/db';
import { DEMO_ORG, PERSONAS } from '@rswim/db/personas';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import {
  billingPeriod,
  billSchool,
  buyCopilotPack,
  copilotAllowance,
  copilotPackOffer,
  issuePlatformDocument,
} from '@rswim/domain-platform';
import { FakeInvoicingProvider, FakePaymentProvider } from '@rswim/integrations';
import { seedDemo } from '../src/demo';

let t: TestDatabase;
const owner: ServiceContext = { orgId: DEMO_ORG.id, userId: PERSONAS.owner.userId };
const as = <T>(who: keyof typeof PERSONAS, fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: PERSONAS[who].userId, org_id: DEMO_ORG.id }, fn);
const system = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(t.db, DEMO_ORG.id, fn);
const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const code = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => toDomainError(e)?.code ?? 'db',
  );
/** A pack written straight to the table as the owner, past the service: the database must still decide. */
const rawInsert = (who: keyof typeof PERSONAS, price = 1) =>
  as(who, (tx) =>
    tx.execute(
      sql`insert into copilot_packs (organization_id, period, questions, price_agorot, bought_by)
          values (${DEMO_ORG.id}, '2000-01-01', 100000, ${price}, ${PERSONAS[who].userId})`,
    ),
  );
const sub = (set: string) =>
  q(`update org_subscriptions set ${set} where organization_id = $1`, [DEMO_ORG.id]);

let period = '';
let next = '';

beforeAll(async () => {
  t = await createTestDatabase();
  await seedDemo(t.pool, { masterKey: randomBytes(32) });
  // The demo school pays for growth by its saved card, with no Morning standing order and no manual billing.
  await q(`update plans set standing_order_url = null`);
  await sub(
    `plan_code = 'growth', status = 'active', mandate_id = 'fake-mandate-demo', cancels_on = null, extras = '{}'`,
  );
  const [r] = await q(
    `select to_char(date_trunc('month', now() at time zone 'Asia/Jerusalem'), 'YYYY-MM-DD') period,
            to_char(date_trunc('month', now() at time zone 'Asia/Jerusalem') + interval '1 month', 'YYYY-MM-DD') next`,
  );
  period = r.period;
  next = r.next;
  await q(`delete from platform_invoices where organization_id = $1 and period >= $2`, [
    DEMO_ORG.id,
    next,
  ]);
}, 240_000);
afterAll(async () => {
  await t.drop();
});

describe("packs of questions for the owner's assistant", () => {
  it('growth offers 100 questions for ₪49, to the owner alone', async () => {
    expect(await as('owner', (tx) => copilotPackOffer(tx))).toEqual({
      buy: true,
      questions: 100,
      priceAgorot: 4900,
    });
    expect(await as('admin', (tx) => copilotPackOffer(tx))).toEqual({
      buy: false,
      reason: 'owner',
    });
    expect(
      await code(
        as('admin', (tx) => buyCopilotPack(tx, { ...owner, userId: PERSONAS.admin.userId })),
      ),
    ).toBe('platform.errors.copilotPack.owner');
    // Past the service, the table refuses anyone but the owner.
    expect(await code(rawInsert('admin'))).not.toBeNull();
  });

  it('a pack adds its questions and cost to this month at once', async () => {
    expect(await as('owner', (tx) => copilotAllowance(tx))).toMatchObject({
      questions: 300,
      left: 300,
    });
    expect(await as('owner', (tx) => buyCopilotPack(tx, owner))).toEqual({
      questions: 100,
      priceAgorot: 4900,
    });
    expect(await as('owner', (tx) => copilotAllowance(tx))).toMatchObject({
      questions: 400,
      left: 400,
      state: 'ok',
    });
    const [pack] = await q(
      `select to_char(period, 'YYYY-MM-DD') period, micros, invoice_id from copilot_packs`,
    );
    expect(pack).toMatchObject({ period, invoice_id: null });
    expect(Number(pack.micros)).toBe(10_000_000);
  });

  it('the database fills a pack from the plan, whatever was sent', async () => {
    await rawInsert('owner', 1);
    const rows = await q(
      `select questions, price_agorot, to_char(period, 'YYYY-MM-DD') period from copilot_packs order by created_at`,
    );
    expect(rows[1]).toEqual({ questions: 100, price_agorot: 4900, period });
  });

  it('at most three a month', async () => {
    await as('owner', (tx) => buyCopilotPack(tx, owner));
    expect(await as('owner', (tx) => copilotPackOffer(tx))).toEqual({ buy: false, reason: 'max' });
    expect(await code(as('owner', (tx) => buyCopilotPack(tx, owner)))).toBe(
      'platform.errors.copilotPack.max',
    );
    expect(await code(rawInsert('owner'))).not.toBeNull();
    expect((await as('owner', (tx) => copilotAllowance(tx))).questions).toBe(600);
  });

  it('nobody we cannot charge by card may buy: standing order, paying by hand, trial, leaving, no card', async () => {
    await q(
      `delete from copilot_packs where invoice_id is null and created_at = (select max(created_at) from copilot_packs)`,
    );
    const refused = async () => {
      expect(await as('owner', (tx) => copilotPackOffer(tx))).toEqual({
        buy: false,
        reason: 'notCharged',
      });
      expect(await code(rawInsert('owner'))).not.toBeNull();
    };
    await q(
      `update plans set standing_order_url = 'https://example.test/so' where code = 'growth'`,
    );
    await refused();
    await q(`update plans set standing_order_url = null`);
    for (const [set, undo] of [
      [`extras = '{manual_billing}'`, `extras = '{}'`],
      [`status = 'trialing'`, `status = 'active'`],
      [`status = 'past_due'`, `status = 'active'`],
      [`cancels_on = current_date + 3`, `cancels_on = null`],
      [`mandate_id = null`, `mandate_id = 'fake-mandate-demo'`],
    ] as const) {
      await sub(set);
      await refused();
      await sub(undo);
    }
    expect(await as('owner', (tx) => copilotPackOffer(tx))).toMatchObject({ buy: true });
  });

  it("next month's invoice carries the packs, charged with the plan, with a line of their own", async () => {
    const payments = new FakePaymentProvider();
    const docs = new FakeInvoicingProvider();
    expect(billingPeriod(next)).toBe(next);
    // This month's invoice does not take the packs bought in it.
    await q(`delete from platform_invoices where organization_id = $1 and period = $2`, [
      DEMO_ORG.id,
      period,
    ]);
    await system((tx) => billSchool(tx, owner, period, null, period));
    const [now] = await q(
      `select amount_agorot, packs_agorot from platform_invoices where period = $1`,
      [period],
    );
    expect(now).toEqual({ amount_agorot: 39900, packs_agorot: 0 });

    const out = await system((tx) =>
      billSchool(tx, { orgId: DEMO_ORG.id, userId: null }, next, payments, next, {
        invoicing: docs,
      }),
    );
    expect(out).toMatchObject({ billed: true, status: 'paid' });
    const [inv] = await q(
      `select id, amount_agorot, packs_agorot from platform_invoices where period = $1`,
      [next],
    );
    expect(inv).toMatchObject({ amount_agorot: 39900 + 2 * 4900, packs_agorot: 9800 });
    expect(payments.calls.at(-1)).toMatchObject({ req: { amount: 49700 } });
    expect(await q(`select invoice_id from copilot_packs`)).toEqual([
      { invoice_id: inv.id },
      { invoice_id: inv.id },
    ]);
    expect(docs.issued[0]?.lines.map((l) => l.amount)).toEqual([39900, 9800]);
    // Billing the month again adds nothing; the packs are on one invoice only.
    await system((tx) => issuePlatformDocument(tx, owner, inv.id, docs));
    expect(docs.issued).toHaveLength(1);
  });
});
