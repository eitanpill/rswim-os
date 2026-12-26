/**
 * Packs bought on their own (Pit 2026-12-26): any school's owner buys more assistant questions (growth, 100 for ₪49)
 * or more AI actions (every plan, 1,000 for ₪149) and pays once on the payment page, saved card or not. A pack
 * waits unpaid until the processor's verified callback; only then does it add to the month. The worker issues its
 * receipt. Run on the fake demo school.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, sql, type Tx } from '@rswim/db';
import { ingestPurchase } from '@rswim/domain-platform/card-intake';
import { DEMO_ORG, PERSONAS } from '@rswim/db/personas';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import {
  aiAllowance,
  copilotAllowance,
  issuePackDocument,
  packOffer,
  packsWithoutDocument,
  startPack,
} from '@rswim/domain-platform';
import { FakeInvoicingProvider, type PurchaseEvent } from '@rswim/integrations';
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
const sub = (set: string) =>
  q(`update org_subscriptions set ${set} where organization_id = $1`, [DEMO_ORG.id]);
const paid = (
  reference: string,
  amountAgorot: number,
  type: PurchaseEvent['type'] = 'purchase.paid',
) =>
  ingestPurchase(t.db, {
    eventId: randomUUID(),
    type,
    reference,
    amountAgorot,
    externalPaymentId: `fake-${reference.slice(0, 8)}`,
    occurredAt: new Date().toISOString(),
  });
const buy = (kind: 'questions' | 'actions') => as('owner', (tx) => startPack(tx, owner, kind));

beforeAll(async () => {
  t = await createTestDatabase();
  await seedDemo(t.pool, { masterKey: randomBytes(32) });
  // A growth school on a free trial with no saved card at all: it may still buy.
  await sub(
    `plan_code = 'growth', status = 'trialing', mandate_id = null, cancels_on = null, extras = '{}'`,
  );
}, 240_000);
afterAll(async () => {
  await t.drop();
});

describe('packs bought on their own, paid at once', () => {
  it('offers both packs to the owner alone, with no saved card, on a trial', async () => {
    expect(await as('owner', (tx) => packOffer(tx, 'questions'))).toEqual({
      buy: true,
      amount: 100,
      priceAgorot: 4900,
    });
    expect(await as('owner', (tx) => packOffer(tx, 'actions'))).toEqual({
      buy: true,
      amount: 1000,
      priceAgorot: 14900,
    });
    expect(await as('admin', (tx) => packOffer(tx, 'actions'))).toEqual({
      buy: false,
      reason: 'owner',
    });
    expect(
      await code(
        as('admin', (tx) =>
          startPack(tx, { ...owner, userId: PERSONAS.admin.userId }, 'questions'),
        ),
      ),
    ).toBe('platform.errors.pack.owner');
  });

  it('a started pack waits unpaid and adds nothing until the processor confirms it', async () => {
    const before = await as('owner', (tx) => copilotAllowance(tx));
    expect(before).toMatchObject({ questions: 300, left: 300 });
    const pack = await buy('questions');
    expect(pack).toMatchObject({ kind: 'questions', amount: 100, priceAgorot: 4900 });
    const [row] = await q(`select status, paid_at from copilot_packs where id = $1`, [pack.id]);
    expect(row).toEqual({ status: 'pending', paid_at: null });
    expect((await as('owner', (tx) => copilotAllowance(tx))).questions).toBe(300);

    expect(await paid(pack.id, 4900)).toBe('paid');
    expect(await as('owner', (tx) => copilotAllowance(tx))).toMatchObject({
      questions: 400,
      left: 400,
    });
    // The same callback again changes nothing.
    expect(await paid(pack.id, 4900)).toBe('done');
    expect((await as('owner', (tx) => copilotAllowance(tx))).questions).toBe(400);
  });

  it('a wrong amount or a declined payment leaves the pack unpaid', async () => {
    const short = await buy('questions');
    expect(await paid(short.id, 100)).toBe('mismatch');
    const declined = await buy('questions');
    expect(await paid(declined.id, 4900, 'purchase.failed')).toBe('failed');
    expect(
      await q(`select status, failure from copilot_packs where id = any($1) order by created_at`, [
        [short.id, declined.id],
      ]),
    ).toEqual([
      { status: 'failed', failure: 'amount 100' },
      { status: 'failed', failure: 'declined' },
    ]);
    expect((await as('owner', (tx) => copilotAllowance(tx))).questions).toBe(400);
    expect(await paid(randomUUID(), 4900)).toBe('unknown');
  });

  it('the AI actions pack raises the month cap once paid', async () => {
    const cap = (await as('owner', (tx) => aiAllowance(tx))).cap ?? 0;
    expect(cap).toBeGreaterThan(0);
    const pack = await buy('actions');
    expect((await as('owner', (tx) => aiAllowance(tx))).cap).toBe(cap);
    expect(await paid(pack.id, 14900)).toBe('paid');
    expect((await as('owner', (tx) => aiAllowance(tx))).cap).toBe(cap + 1000);
  });

  it('at most three a month, counting a page opened in the last hour', async () => {
    // One question pack paid; two more opened now (pending) make three.
    await buy('questions');
    await buy('questions');
    expect(await as('owner', (tx) => packOffer(tx, 'questions'))).toEqual({
      buy: false,
      reason: 'max',
    });
    expect(await code(buy('questions'))).toBe('platform.errors.pack.max');
    // A page left open for over an hour no longer holds a place.
    await q(
      `update copilot_packs set created_at = now() - interval '2 hours' where status = 'pending' and kind = 'questions'`,
    );
    expect(await as('owner', (tx) => packOffer(tx, 'questions'))).toMatchObject({ buy: true });
  });

  it('the database fills a pack from the plan and keeps it unpaid, whatever was sent', async () => {
    await as('owner', (tx) =>
      tx.execute(
        sql`insert into copilot_packs (organization_id, kind, period, questions, price_agorot, bought_by, status, paid_at, paid_agorot)
            values (${DEMO_ORG.id}, 'questions', '2000-01-01', 100000, 1, ${PERSONAS.owner.userId}, 'paid', now(), 1)`,
      ),
    ).then(
      () => null,
      () => null,
    );
    const [last] = await q(
      `select questions, price_agorot, status from copilot_packs order by created_at desc limit 1`,
    );
    expect(last).toEqual({ questions: 100, price_agorot: 4900, status: 'pending' });
    // The owner can't mark her own pack paid.
    const id = (
      await q(
        `select id from copilot_packs where status = 'pending' order by created_at desc limit 1`,
      )
    )[0].id as string;
    expect(
      await code(
        as('owner', (tx) =>
          tx.execute(
            sql`update copilot_packs set status = 'paid', paid_at = now(), paid_agorot = 4900 where id = ${id}`,
          ),
        ),
      ),
    ).not.toBeNull();
    // An admin may not insert a pack at all.
    expect(
      await code(
        as('admin', (tx) =>
          tx.execute(
            sql`insert into copilot_packs (organization_id, kind, period, questions, price_agorot, bought_by)
                values (${DEMO_ORG.id}, 'questions', '2000-01-01', 1, 1, ${PERSONAS.admin.userId})`,
          ),
        ),
      ),
    ).not.toBeNull();
  });

  it('a suspended or cancelled school may not buy', async () => {
    for (const status of ['suspended', 'cancelled']) {
      await sub(`status = '${status}'`);
      expect(await as('owner', (tx) => packOffer(tx, 'actions'))).toEqual({
        buy: false,
        reason: 'closed',
      });
      expect(await code(buy('actions'))).not.toBeNull();
    }
    await sub(`status = 'trialing'`);
  });

  it('a plan without a questions pack offers none', async () => {
    await sub(`plan_code = 'starter'`);
    expect(await as('owner', (tx) => packOffer(tx, 'questions'))).toEqual({
      buy: false,
      reason: 'none',
    });
    expect(await as('owner', (tx) => packOffer(tx, 'actions'))).toMatchObject({ buy: true });
    await sub(`plan_code = 'growth'`);
  });

  it('each paid pack gets one receipt', async () => {
    const docs = new FakeInvoicingProvider();
    const ids = await system((tx) => packsWithoutDocument(tx));
    expect(ids).toHaveLength(2);
    for (const id of ids) await system((tx) => issuePackDocument(tx, owner, id, docs));
    expect(docs.issued.map((d) => d.lines[0]?.amount).sort()).toEqual([14900, 4900]);
    expect(docs.issued[0]?.lines[0]?.description).toMatch(/נוספ/);
    expect(await system((tx) => packsWithoutDocument(tx))).toEqual([]);
    // Again: no second receipt.
    for (const id of ids) await system((tx) => issuePackDocument(tx, owner, id, docs));
    expect(docs.issued).toHaveLength(2);
  });
});
