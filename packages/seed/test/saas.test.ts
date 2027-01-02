/**
 * Phase 10 SaaS on the fake demo database: a newcomer opens a school, installs the marketplace's regulations, catalog
 * and messages, brands it and verifies a domain; the plan holds its size; the platform bills it on the fake payment
 * provider (paid, then declined → past due → suspended after the grace days); and an owner's shared template waits
 * for a platform admin.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAnon, asUser, sql, type Tx } from '@rswim/db';
import { ACCOUNT_PERSONAS, DEMO_ORG, PERSONAS } from '@rswim/db/personas';
import { asPlatform, withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import {
  accountState,
  addDomain,
  billSchool,
  brandingForHost,
  cancelMySubscription,
  changeMyPlan,
  completeCardSetup,
  invoicesToRetry,
  listPlans,
  myStandingOrder,
  reportMyStandingOrder,
  setStandingOrderLink,
  StandingOrderLinkInput,
  openCardSetup,
  renewMySubscription,
  saveBillingDetails,
  createSchool,
  installTemplate,
  listDomains,
  listSchools,
  listSubmittedTemplates,
  listTemplates,
  myBranding,
  myFeatures,
  myPlanPage,
  onboardingStatus,
  provisionSchool,
  listSchoolOwners,
  listSchoolSetups,
  requestBilling,
  reviewTemplate,
  saveBranding,
  shareTemplate,
  subscriptionDailyStep,
  updateSchool,
  verifyDomain,
} from '@rswim/domain-platform';
import {
  addSessions,
  clubSetup,
  listFormTemplates,
  ProgramInput,
  saveProgram,
  saveSite,
  SessionsInput,
  SiteInput,
} from '@rswim/domain-dive';
import { createVenue } from '@rswim/domain-venues';
import { FakeDnsResolver, FakeInvoicingProvider, FakePaymentProvider } from '@rswim/integrations';
import { seedDemo } from '../src/demo';
import { TEMPLATE_NAMES } from '../src/saas-data';
import { addDays } from '../src/scheduling-data';

let t: TestDatabase;
let orgId = '';
const newcomer = ACCOUNT_PERSONAS.newcomer.userId;
const platform = ACCOUNT_PERSONAS.platform.userId;
const ctx = (): ServiceContext => ({ orgId, userId: newcomer });
const owner = <T>(fn: (tx: Tx) => Promise<T>) => asUser(t.db, { sub: newcomer, org_id: orgId }, fn);
const admin = <T>(fn: (tx: Tx) => Promise<T>) => asUser(t.db, { sub: platform, org_id: null }, fn);
const system = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(t.db, orgId, fn);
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
const venue = (name: string) => ({
  name,
  kind: 'country_club' as const,
  status: 'active' as const,
  address: null,
  city: null,
  parkingInstructions: null,
  entryInstructions: null,
  frontDeskScript: null,
  notes: null,
});

beforeAll(async () => {
  t = await createTestDatabase();
  await seedDemo(t.pool, { masterKey: randomBytes(32) });
}, 240_000);
afterAll(async () => {
  await t.drop();
});

describe('a new school', () => {
  it('signs up on a trial and gets the defaults as its new owner', async () => {
    orgId = await asUser(t.db, { sub: newcomer, org_id: null }, (tx) =>
      createSchool(tx, { name: 'גלים (דמו)', slug: 'galim-demo', plan: 'starter' }),
    );
    await owner((tx) => provisionSchool(tx, ctx()));
    const page = await owner((tx) => myPlanPage(tx));
    expect(page.subscription).toMatchObject({ planCode: 'starter', status: 'trialing' });
    expect(page.usage.map((u) => [u.limit, u.used, u.max])).toEqual([
      ['students', 0, 80],
      ['staff', 0, 3],
      ['venues', 0, 1],
    ]);
    expect(await owner((tx) => myFeatures(tx))).toMatchObject({ reports: false, copilot: false });
    // The starter kit: basic regulations from today, the common programs and a sample price list left as a draft.
    const steps = await owner((tx) => onboardingStatus(tx));
    expect(steps.ready).toBe(false);
    expect(steps.steps.filter((s) => s.done).map((s) => s.step)).toEqual(['regulations']);
    const kit = await owner((tx) =>
      tx.execute<{
        programs: number;
        levels: number;
        drafts: number;
        items: number;
        versions: number;
      }>(
        sql`select (select count(*)::int from programs) programs, (select count(*)::int from levels) levels,
                   (select count(*)::int from price_lists where status = 'draft') drafts,
                   (select count(*)::int from price_items) items, (select count(*)::int from policy_sets) versions`,
      ),
    );
    expect(kit.rows[0]).toEqual({ programs: 4, levels: 5, drafts: 1, items: 6, versions: 1 });
    // The health declaration is published at once, so parents are asked to sign it from their first visit.
    const health = await owner((tx) =>
      tx.execute<{ n: number; published: boolean; questions: number }>(
        sql`select count(*)::int n, bool_and(published_at is not null) published,
                   max(jsonb_array_length(questions))::int questions
              from form_templates where kind = 'health_declaration'`,
      ),
    );
    expect(health.rows[0]).toEqual({ n: 1, published: true, questions: 5 });
    // Opening it again adds nothing twice.
    await owner((tx) => provisionSchool(tx, ctx()));
    const again = await owner((tx) =>
      tx.execute<{ programs: number; versions: number }>(
        sql`select (select count(*)::int from programs) programs, (select count(*)::int from policy_sets) versions`,
      ),
    );
    expect(again.rows[0]).toEqual({ programs: 4, versions: 1 });
    expect(
      (
        await owner((tx) =>
          tx.execute<{ n: number }>(sql`select count(*)::int n from form_templates`),
        )
      ).rows[0],
    ).toEqual({ n: 1 });
    // The demo school sees nothing of it.
    expect(
      await asUser(t.db, { sub: PERSONAS.owner.userId, org_id: DEMO_ORG.id }, (tx) =>
        listDomains(tx),
      ),
    ).toEqual([]);
  });

  it('installs the regulations, catalog and messages from the marketplace', async () => {
    const list = await owner((tx) => listTemplates(tx));
    expect(list.map((x) => x.name).sort()).toEqual(Object.values(TEMPLATE_NAMES).sort());
    const id = (name: string) => list.find((x) => x.name === name)!.id;
    const reg = await owner((tx) => installTemplate(tx, ctx(), id(TEMPLATE_NAMES.regulations)));
    expect(reg).toHaveProperty('policySetId');
    const cat = (await owner((tx) => installTemplate(tx, ctx(), id(TEMPLATE_NAMES.catalog)))) as {
      programsAdded: string[];
      priceListId: string;
    };
    expect(cat.programsAdded).toContain('kids-group');
    const msgs = (await owner((tx) => installTemplate(tx, ctx(), id(TEMPLATE_NAMES.messages)))) as {
      templatesUpdated: string[];
    };
    expect(msgs.templatesUpdated.length).toBeGreaterThan(10);
    // Installing the catalog again adds no program twice.
    const again = (await owner((tx) => installTemplate(tx, ctx(), id(TEMPLATE_NAMES.catalog)))) as {
      programsAdded: string[];
    };
    expect(again.programsAdded).toEqual([]);
    expect((await owner((tx) => listTemplates(tx))).every((x) => x.installedAt !== null)).toBe(
      true,
    );
  });

  it('is held to its plan: one venue on the starter plan', async () => {
    await owner((tx) => createVenue(tx, ctx(), venue('בריכת גלים')));
    expect(await code(owner((tx) => createVenue(tx, ctx(), venue('בריכה שנייה'))))).toBe(
      'platform.errors.limit.venues',
    );
  });

  it('brands itself and proves a domain before the login page shows it', async () => {
    await owner((tx) =>
      saveBranding(tx, ctx(), { displayName: 'גלים - בית ספר לשחייה', hue: 'coral' }),
    );
    expect(await owner((tx) => myBranding(tx))).toMatchObject({ hue: 'coral', name: 'גלים (דמו)' });
    expect(await code(owner((tx) => addDomain(tx, ctx(), 'http://127.0.0.1')))).toBe(
      'platform.errors.host',
    );
    const domainId = await owner((tx) => addDomain(tx, ctx(), 'https://Galim.Example.co.il/'));
    expect(await code(owner((tx) => addDomain(tx, ctx(), 'galim.example.co.il')))).toBe(
      'platform.errors.hostTaken',
    );
    const [d] = await owner((tx) => listDomains(tx));
    expect(d).toMatchObject({
      host: 'galim.example.co.il',
      status: 'pending',
      record: '_rswim.galim.example.co.il',
    });
    expect(await asAnon(t.db, (tx) => brandingForHost(tx, 'galim.example.co.il'))).toBeNull();

    const dns = new FakeDnsResolver();
    expect(await system((tx) => verifyDomain(tx, domainId, dns))).toBe('pending');
    dns.set(d!.record, d!.value);
    expect(await system((tx) => verifyDomain(tx, domainId, dns))).toBe('verified');
    expect(await asAnon(t.db, (tx) => brandingForHost(tx, 'GALIM.example.co.il:443'))).toEqual({
      name: 'גלים (דמו)',
      slug: 'galim-demo',
      displayName: 'גלים - בית ספר לשחייה',
      hue: 'coral',
    });
    const steps = await owner((tx) => onboardingStatus(tx));
    expect(steps.steps.filter((s) => !s.done).map((s) => s.step)).toEqual(['catalog', 'staff']);
  });
});

describe('platform billing', () => {
  const payments = new FakePaymentProvider();
  /** The 1st of the month after the one a date falls in. */
  const nextMonth = (iso: string) => `${addDays(`${iso.slice(0, 7)}-01`, 31).slice(0, 7)}-01`;
  // The growth plan (399 ₪ a month before VAT) from the 15th to the end of the month, by the month's length, plus 18%
  // VAT: 19950, 20638, 21280 and 21881 before it.
  const GROWTH_FROM_THE_15TH: Record<string, number> = {
    28: 23541,
    29: 24353,
    30: 25110,
    31: 25820,
  };
  /** The month the school renewed in, which the platform admin sees as its last invoice. */
  let renewed = '';

  it('bills nothing during the trial, then the plan’s price once it ends', async () => {
    expect(
      await system((tx) => billSchool(tx, ctx(), '2026-11-01', payments, '2026-11-01')),
    ).toEqual({
      billed: false,
      reason: 'trialing',
    });
    expect(
      await code(
        owner((tx) =>
          updateSchool(tx, { organizationId: orgId, action: 'endTrial' }, '2026-10-06'),
        ),
      ),
    ).toBe('common.errors.forbidden');
    await admin((tx) =>
      updateSchool(tx, { organizationId: orgId, action: 'endTrial' }, '2026-10-06'),
    );
    // While the platform has no processor, the invoice waits: no card could have been saved, nothing is locked.
    expect(
      await system((tx) => billSchool(tx, ctx(), '2026-11-01', null, '2026-11-01')),
    ).toMatchObject({ billed: true, status: 'open', code: null });
    expect(await owner((tx) => accountState(tx))).toMatchObject({
      status: 'active',
      locked: false,
    });
    // No payment method yet: the invoice fails and the school is past due.
    expect(
      await system((tx) => billSchool(tx, ctx(), '2026-11-01', payments, '2026-11-01')),
    ).toMatchObject({
      billed: true,
      status: 'failed',
      code: 'platform.errors.noMandate',
    });
    expect(await owner((tx) => accountState(tx))).toMatchObject({
      status: 'past_due',
      locked: false,
    });
    await admin((tx) =>
      updateSchool(
        tx,
        { organizationId: orgId, action: 'mandate', mandateId: 'fake-mandate-galim' },
        '2026-11-02',
      ),
    );
    expect(
      await system((tx) => billSchool(tx, ctx(), '2026-11-01', payments, '2026-11-02')),
    ).toMatchObject({
      status: 'paid',
    });
    // Paid is final: billing the month again charges nothing.
    await system((tx) => billSchool(tx, ctx(), '2026-11-01', payments, '2026-11-03'));
    expect(payments.calls.filter((c) => c.op === 'charge')).toHaveLength(1);
    const page = await owner((tx) => myPlanPage(tx));
    expect(page.subscription).toMatchObject({ status: 'active', pastDueSince: null });
    expect(page.invoices).toMatchObject([
      { period: '2026-11-01', amountAgorot: 23482, vatAgorot: 3582, status: 'paid', attempts: 1 },
    ]);
  });

  it('marks a declined school past due and suspends it after the grace days', async () => {
    await admin((tx) =>
      updateSchool(
        tx,
        { organizationId: orgId, action: 'mandate', mandateId: 'fake-fail-galim' },
        '2026-12-01',
      ),
    );
    expect(
      await system((tx) => billSchool(tx, ctx(), '2026-12-01', payments, '2026-12-01')),
    ).toMatchObject({
      status: 'failed',
      code: 'platform.errors.declined',
    });
    expect(await system((tx) => subscriptionDailyStep(tx, ctx(), '2026-12-10'))).toMatchObject({
      changed: false,
    });
    expect(await system((tx) => subscriptionDailyStep(tx, ctx(), '2026-12-11'))).toMatchObject({
      status: 'suspended',
      changed: true,
    });
    expect(await owner((tx) => accountState(tx))).toMatchObject({
      status: 'suspended',
      locked: true,
    });
    await admin((tx) =>
      updateSchool(tx, { organizationId: orgId, action: 'reactivate' }, '2026-12-12'),
    );
    expect(await owner((tx) => accountState(tx))).toMatchObject({
      status: 'active',
      locked: false,
    });
  });

  it('retries a declined month on the plan’s schedule, takes a new card from its owner and invoices the payment', async () => {
    // December was declined on 2026-12-01: the starter plan retries every 3 days.
    expect(await system((tx) => invoicesToRetry(tx, '2026-12-03'))).toEqual([]);
    expect(await system((tx) => invoicesToRetry(tx, '2026-12-04'))).toEqual(['2026-12-01']);
    await owner((tx) =>
      saveBillingDetails(tx, {
        billingName: 'גלים בע״מ (דמו)',
        billingTaxId: '514000000',
        billingEmail: '',
      }),
    );
    const setup = await owner((tx) => openCardSetup(tx, { orgId, userId: newcomer }));
    await asPlatform(t.db, (tx) =>
      completeCardSetup(tx, {
        eventId: 'evt-1',
        type: 'card.saved',
        reference: setup,
        mandateId: 'fake-card-galim',
        cardLast4: '4242',
        occurredAt: '2026-12-04T08:00:00+02:00',
      }),
    );
    const docs = new FakeInvoicingProvider();
    expect(
      await system((tx) =>
        billSchool(tx, ctx(), '2026-12-01', payments, '2026-12-04', { invoicing: docs }),
      ),
    ).toMatchObject({ status: 'paid' });
    expect(docs.issued).toHaveLength(1);
    expect(docs.issued[0]).toMatchObject({
      client: { name: 'גלים בע״מ (דמו)', nationalId: '514000000' },
      // The plan's ₪199 before VAT, plus 18%: the charge and its tax invoice-receipt include the VAT.
      lines: [{ amount: 23482, quantity: 1 }],
    });
    const page = await owner((tx) => myPlanPage(tx));
    expect(page.subscription).toMatchObject({ cardLast4: '4242', status: 'active' });
    expect(page.invoices[0]).toMatchObject({
      period: '2026-12-01',
      status: 'paid',
      attempts: 2,
      documentNumber: '10001',
    });
  });

  it('lets its owner change plan, cancel to the end of the paid month, and renew', async () => {
    await owner((tx) => changeMyPlan(tx, { planCode: 'growth' }));
    expect((await owner((tx) => myPlanPage(tx))).plan?.code).toBe('growth');
    // The database refuses a last day that has passed by its own clock. So the owner cancels on 15 December 2026, in
    // the month the school has just paid for, or today when that day is behind us, and the months after it follow.
    const clock = await system((tx) =>
      tx.execute<{ today: string }>(sql`select app.today()::text as today`),
    );
    const today = clock.rows[0]!.today;
    const cancelDay = today > '2026-12-15' ? today : '2026-12-15';
    const unserved = nextMonth(cancelDay);
    expect(await owner((tx) => cancelMySubscription(tx, cancelDay))).toBe(addDays(unserved, -1));
    expect(await system((tx) => billSchool(tx, ctx(), unserved, payments, unserved))).toEqual({
      billed: false,
      reason: 'cancelled',
    });
    expect(await system((tx) => subscriptionDailyStep(tx, ctx(), unserved))).toMatchObject({
      status: 'cancelled',
      changed: true,
    });
    expect(await owner((tx) => accountState(tx))).toMatchObject({ locked: true });
    await owner((tx) => renewMySubscription(tx));
    expect(await owner((tx) => accountState(tx))).toMatchObject({
      status: 'active',
      cancelsOn: null,
      locked: false,
    });
    // A renewal mid-month bills the rest of it: in a February, from the 15th is 14 of 28 days, half the price.
    renewed = nextMonth(unserved);
    const from = `${renewed.slice(0, 8)}15`;
    expect(
      await system((tx) => billSchool(tx, ctx(), renewed, payments, from, { from })),
    ).toMatchObject({ status: 'paid' });
    const inv = (await owner((tx) => myPlanPage(tx))).invoices.find((i) => i.period === renewed);
    expect(inv).toMatchObject({
      coversFrom: from,
      amountAgorot: GROWTH_FROM_THE_15TH[addDays(nextMonth(renewed), -1).slice(8)],
      planCode: 'growth',
    });
  });

  it('lets the platform admin see every school, move plans within size, and queue a billing run', async () => {
    const schools = await admin((tx) => listSchools(tx));
    expect(schools.find((s) => s.slug === 'galim-demo')).toMatchObject({
      // The owner moved to growth and paid the month of the renewal in the tests above.
      planCode: 'growth',
      venues: 1,
      lastPeriod: renewed,
      lastStatus: 'paid',
    });
    expect(schools.find((s) => s.organizationId === DEMO_ORG.id)).toMatchObject({
      planCode: 'pro',
    });
    await admin((tx) =>
      updateSchool(
        tx,
        { organizationId: orgId, action: 'plan', planCode: 'starter' },
        '2026-12-12',
      ),
    );
    expect(await owner((tx) => myFeatures(tx))).toMatchObject({ reports: false });
    await admin((tx) =>
      updateSchool(tx, { organizationId: orgId, action: 'plan', planCode: 'growth' }, '2026-12-12'),
    );
    expect(await owner((tx) => myFeatures(tx))).toMatchObject({
      reports: true,
      copilot: true,
      institutions: false,
    });
    expect(
      await code(
        admin((tx) =>
          updateSchool(
            tx,
            { organizationId: DEMO_ORG.id, action: 'plan', planCode: 'starter' },
            '2026-12-12',
          ),
        ),
      ),
    ).toBe('platform.errors.tooBigForPlan');
    expect(await admin((tx) => requestBilling(tx, '2027-01-01'))).toBeGreaterThanOrEqual(3);
    expect(await code(owner((tx) => listSchools(tx)))).toBe('common.errors.forbidden');
    // The setup our team runs: ticked off from what the school has, with its owner's email for the request list.
    const setup = (await admin((tx) => listSchoolSetups(tx))).get(orgId);
    expect(setup).toMatchObject({ total: 11 });
    expect(setup?.ownerEmail).toContain('@');
    expect(Object.fromEntries(setup!.steps.map((x) => [x.step, x.state]))).toMatchObject({
      signup: 'done',
      health: 'done',
      payments: 'todo',
    });
    expect(await code(owner((tx) => listSchoolSetups(tx)))).toBe('common.errors.forbidden');
    // Who opened it: the owner's account, shown on the console beside the school.
    const opener = (await admin((tx) => listSchoolOwners(tx))).get(orgId);
    expect(opener?.email).toBe(setup?.ownerEmail);
    expect(opener?.signedUpAt).toBeInstanceOf(Date);
    expect(await code(owner((tx) => listSchoolOwners(tx)))).toBe('common.errors.forbidden');
  });

  it('turns an option kept for one business (the GHL bridge) on and off for that school alone', async () => {
    const extras = async () =>
      (await admin((tx) => listSchools(tx))).find((s) => s.organizationId === orgId)?.extras;
    expect(await extras()).toEqual([]);
    const set = (on: '0' | '1') =>
      admin((tx) =>
        updateSchool(
          tx,
          { organizationId: orgId, action: 'extra', extra: 'ghl_bridge', on },
          '2026-12-12',
        ),
      );
    await set('1');
    await set('1');
    expect(await extras()).toEqual(['ghl_bridge']);
    expect(
      (await admin((tx) => listSchools(tx))).find((s) => s.organizationId === DEMO_ORG.id)?.extras,
    ).toEqual([]);
    expect(
      await code(
        owner((tx) =>
          updateSchool(
            tx,
            { organizationId: orgId, action: 'extra', extra: 'ghl_bridge', on: '1' },
            '2026-12-12',
          ),
        ),
      ),
    ).toBe('common.errors.forbidden');
    expect(
      await code(
        admin((tx) => updateSchool(tx, { organizationId: orgId, action: 'extra' }, '2026-12-12')),
      ),
    ).toBe('platform.errors.extra');
    await set('0');
    expect(await extras()).toEqual([]);
  });

  it('bills a school that pays by hand without a card, never suspends it, and lets the admin mark the month paid', async () => {
    // Far from the months the tests above bill by today's clock (a renewal two months after today was 2027-03 on
    // 1 January 2027, and then this invoice was already paid).
    const period = '2029-03-01';
    const update = (raw: Parameters<typeof updateSchool>[1]) =>
      admin((tx) => updateSchool(tx, raw, '2029-03-02'));
    await update({ organizationId: orgId, action: 'mandate', mandateId: '' });
    expect(await code(update({ organizationId: orgId, action: 'markPaid', period }))).toBe(
      'platform.errors.notManual',
    );
    await update({ organizationId: orgId, action: 'extra', extra: 'manual_billing', on: '1' });
    expect(
      await system((tx) => billSchool(tx, ctx(), period, payments, '2029-03-01')),
    ).toMatchObject({ billed: true, status: 'open', code: null });
    expect(await system((tx) => invoicesToRetry(tx, '2029-03-20'))).toEqual([]);
    expect(await system((tx) => subscriptionDailyStep(tx, ctx(), '2029-03-30'))).toMatchObject({
      changed: false,
    });
    expect(await owner((tx) => accountState(tx))).toMatchObject({ locked: false });
    expect(
      await code(
        owner((tx) =>
          updateSchool(tx, { organizationId: orgId, action: 'markPaid', period }, '2029-03-02'),
        ),
      ),
    ).toBe('common.errors.forbidden');
    await update({ organizationId: orgId, action: 'markPaid', period });
    const school = (await admin((tx) => listSchools(tx))).find((x) => x.organizationId === orgId);
    expect(school).toMatchObject({ lastPeriod: period, lastStatus: 'paid' });
    expect(await code(update({ organizationId: orgId, action: 'markPaid', period }))).toBe(
      'platform.errors.noOpenInvoice',
    );
    await update({ organizationId: orgId, action: 'extra', extra: 'manual_billing', on: '0' });
  });

  it('opens no invoice for a school whose payment the platform arranges itself', async () => {
    const period = '2029-05-01';
    const update = (raw: Parameters<typeof updateSchool>[1]) =>
      admin((tx) => updateSchool(tx, raw, '2029-05-01'));
    await update({ organizationId: orgId, action: 'extra', extra: 'no_invoices', on: '1' });
    expect(await system((tx) => billSchool(tx, ctx(), period, payments, period))).toEqual({
      billed: false,
      reason: 'noInvoices',
    });
    expect(
      (await owner((tx) => myPlanPage(tx))).invoices.find((i) => i.period === period),
    ).toBeUndefined();
    await update({ organizationId: orgId, action: 'extra', extra: 'no_invoices', on: '0' });
  });

  it('asks the owner for the Morning standing order of her plan, again after a plan change, and lets the admin confirm it', async () => {
    const update = (raw: Parameters<typeof updateSchool>[1]) =>
      admin((tx) => updateSchool(tx, raw, '2027-04-02'));
    const school = async () =>
      (await admin((tx) => listSchools(tx))).find((x) => x.organizationId === orgId)!;
    const plansNow = await admin((tx) => listPlans(tx));
    const mine = (await school()).planCode!;
    const other = plansNow.find((p) => p.code !== mine)!.code;
    // No link yet: the card flow as before.
    expect(await owner((tx) => myStandingOrder(tx))).toEqual({ kind: 'off' });
    expect(await code(owner((tx) => reportMyStandingOrder(tx)))).toBe(
      'platform.errors.noStandingOrderLink',
    );
    expect(
      await code(
        owner((tx) => setStandingOrderLink(tx, { planCode: mine, url: 'https://x.test/a' })),
      ),
    ).toBe('common.errors.forbidden');
    // The console's form checks the link (runForm) before the service runs.
    expect(
      StandingOrderLinkInput.safeParse({ planCode: mine, url: 'http://x.test/a' }).error?.issues[0]
        ?.message,
    ).toBe('platform.errors.standingOrderUrl');
    for (const p of plansNow) {
      await admin((tx) =>
        setStandingOrderLink(tx, { planCode: p.code, url: `https://pay.example.test/${p.code}` }),
      );
    }
    expect(await owner((tx) => myStandingOrder(tx))).toEqual({
      kind: 'needed',
      url: `https://pay.example.test/${mine}`,
      previousPlan: null,
    });
    expect(await owner((tx) => accountState(tx))).toMatchObject({
      standingOrderUrl: `https://pay.example.test/${mine}`,
    });
    // The owner says she opened it; the admin sees it and confirms it.
    await owner((tx) => reportMyStandingOrder(tx));
    expect(await owner((tx) => myStandingOrder(tx))).toMatchObject({ kind: 'reported' });
    expect(await owner((tx) => accountState(tx))).toMatchObject({
      standingOrderUrl: null,
      hasCard: true,
    });
    expect(await school()).toMatchObject({
      standingOrderReportedPlan: mine,
      standingOrderPlan: null,
    });
    expect(
      await code(
        owner((tx) =>
          updateSchool(tx, { organizationId: orgId, action: 'standingOrder' }, '2027-04-02'),
        ),
      ),
    ).toBe('common.errors.forbidden');
    await update({ organizationId: orgId, action: 'standingOrder' });
    expect(await school()).toMatchObject({
      standingOrderPlan: mine,
      standingOrderSince: '2027-04-02',
      standingOrderReportedPlan: null,
    });
    expect((await school()).extras).toContain('manual_billing');
    expect(await owner((tx) => myStandingOrder(tx))).toEqual({ kind: 'active' });
    // Morning charges only on the 1st: the days from a trial's end to the next 1st are not billed.
    expect(
      await system((tx) =>
        billSchool(tx, ctx(), '2027-06-01', null, '2027-06-12', { from: '2027-06-12' }),
      ),
    ).toEqual({ billed: false, reason: 'standingOrderFromFirst' });
    // A plan change: the link of the new plan, and the old order to cancel by hand.
    await owner((tx) => changeMyPlan(tx, { planCode: other }));
    expect(await owner((tx) => myStandingOrder(tx))).toEqual({
      kind: 'needed',
      url: `https://pay.example.test/${other}`,
      previousPlan: mine,
    });
    await update({ organizationId: orgId, action: 'standingOrder' });
    expect(await owner((tx) => myStandingOrder(tx))).toEqual({ kind: 'active' });
    // Cancelled in Morning: asked again. Clearing the links turns the whole thing off.
    await update({ organizationId: orgId, action: 'standingOrderClear' });
    expect(await owner((tx) => myStandingOrder(tx))).toMatchObject({ kind: 'needed' });
    for (const p of plansNow) {
      await admin((tx) => setStandingOrderLink(tx, { planCode: p.code, url: '' }));
    }
    expect(await owner((tx) => myStandingOrder(tx))).toEqual({ kind: 'off' });
    await owner((tx) => changeMyPlan(tx, { planCode: mine }));
    await update({ organizationId: orgId, action: 'extra', extra: 'manual_billing', on: '0' });
  });
});

describe('sharing a template', () => {
  it('waits for a platform admin before other schools see it', async () => {
    const demo = { orgId: DEMO_ORG.id, userId: PERSONAS.owner.userId };
    const asDemo = <T>(fn: (tx: Tx) => Promise<T>) =>
      asUser(t.db, { sub: PERSONAS.owner.userId, org_id: DEMO_ORG.id }, fn);
    await asDemo((tx) =>
      shareTemplate(tx, demo, { kind: 'messages', name: 'ההודעות של רעות', description: '' }),
    );
    expect((await owner((tx) => listTemplates(tx))).some((x) => x.name === 'ההודעות של רעות')).toBe(
      false,
    );
    const [submitted] = await admin((tx) => listSubmittedTemplates(tx));
    expect(submitted).toMatchObject({ name: 'ההודעות של רעות', sourceOrganizationId: DEMO_ORG.id });
    await admin((tx) => reviewTemplate(tx, { userId: platform }, submitted!.id, 'published'));
    expect((await owner((tx) => listTemplates(tx))).some((x) => x.name === 'ההודעות של רעות')).toBe(
      true,
    );
    expect(
      await code(
        admin((tx) => reviewTemplate(tx, { userId: platform }, submitted!.id, 'rejected')),
      ),
    ).toBe('platform.errors.notSubmitted');
  });
});

describe('a new freediving club', () => {
  let clubId = '';
  const cctx = (): ServiceContext => ({ orgId: clubId, userId: newcomer });
  const clubOwner = <T>(fn: (tx: Tx) => Promise<T>) =>
    asUser(t.db, { sub: newcomer, org_id: clubId }, fn);
  const site = (name: string) => ({
    name,
    kind: 'shore',
    maxDepthM: '30',
    hasLine: 'on',
    meetingPoint: '',
    active: 'on',
  });

  it('opens with the starter kit: the common programs and its forms as drafts', async () => {
    clubId = await asUser(t.db, { sub: newcomer, org_id: null }, (tx) =>
      createSchool(tx, {
        name: 'מועדון כחול (דמו)',
        slug: 'blue-demo',
        plan: 'starter',
        vertical: 'freediving',
      }),
    );
    await clubOwner((tx) => provisionSchool(tx, cctx()));
    await clubOwner((tx) => provisionSchool(tx, cctx()));
    const setup = await clubOwner((tx) => clubSetup(tx));
    expect(setup.programs.map((p) => p.code).sort()).toEqual([
      'course1',
      'discover',
      'line',
      'pool',
    ]);
    expect(setup.sites).toEqual([]);
    expect(setup.publishedForms).toBe(0);
    expect(setup.steps.filter((s) => s.done).map((s) => s.key)).toEqual([]);
    const forms = await clubOwner((tx) => listFormTemplates(tx));
    expect(forms.map((f) => [f.kind, f.publishedAt])).toEqual(
      expect.arrayContaining([
        ['health', null],
        ['waiver', null],
        ['insurance', null],
      ]),
    );
    expect(forms).toHaveLength(3);
  });

  it('adds its site, sets a price and puts a weekly session on the calendar', async () => {
    const siteId = await clubOwner((tx) => saveSite(tx, cctx(), SiteInput.parse(site('חוף הדמו'))));
    // The starter plan has one place: a second open site is refused.
    expect(
      await code(clubOwner((tx) => saveSite(tx, cctx(), SiteInput.parse(site('אתר שני'))))),
    ).toBe('platform.errors.limit.sites');
    const line = (await clubOwner((tx) => clubSetup(tx))).programs.find((p) => p.code === 'line')!;
    await clubOwner((tx) =>
      saveProgram(
        tx,
        cctx(),
        ProgramInput.parse({ ...line, id: line.id, price: '200', active: 'on' }),
      ),
    );
    const added = await clubOwner((tx) =>
      addSessions(
        tx,
        cctx(),
        SessionsInput.parse({
          programId: line.id,
          siteId,
          date: '2099-01-05',
          time: '07:30',
          capacity: '6',
          leadStaffId: '',
          weeks: '4',
        }),
      ),
    );
    expect(added).toBe(4);
    const setup = await clubOwner((tx) => clubSetup(tx));
    expect(setup.programs.find((p) => p.code === 'line')?.priceAgorot).toBe(20000);
    expect(setup.upcomingSessions).toBe(4);
    expect(setup.steps.filter((s) => s.done).map((s) => s.key)).toEqual([
      'site',
      'programs',
      'session',
    ]);
    // A date in the past is refused.
    expect(
      await code(
        clubOwner((tx) =>
          addSessions(
            tx,
            cctx(),
            SessionsInput.parse({
              programId: line.id,
              siteId,
              date: '2020-01-05',
              time: '07:30',
              capacity: '6',
              weeks: '',
            }),
          ),
        ),
      ),
    ).toBe('dive.setup.errors.past');
  });

  it('is held to its plan: its divers count as the plan’s customers', async () => {
    const page = await clubOwner((tx) => myPlanPage(tx));
    expect(page.usage.map((u) => [u.limit, u.used])).toEqual([
      ['students', 0],
      ['staff', 0],
      ['venues', 1],
    ]);
  });
});
