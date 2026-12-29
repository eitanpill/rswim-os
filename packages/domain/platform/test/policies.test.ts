import { describe, expect, it } from 'vitest';
import { BRAND_HUE_KEYS, DEFAULT_ORG_RULES } from '@rswim/contracts';
import { contrast, over, parseColor, type Rgb } from '@rswim/ui/contrast';
import {
  aiBudget,
  copilotBudget,
  mayBuyPack,
  packPaymentOutcome,
  withPacks,
  billingPeriod,
  brandPalette,
  catalogProblems,
  chargeDecision,
  dnsVerified,
  featureEnabled,
  invoiceFor,
  vatOf,
  vatRateFor,
  lastDayOnCancel,
  prorate,
  retryDue,
  standingOrderState,
  normalizeHost,
  onboardingChecklist,
  setupProgress,
  type SchoolSetupFacts,
  parseTemplate,
  planChangeCheck,
  subscriptionAfterCharge,
  subscriptionOnDay,
  trialPreview,
  trialTimeline,
  usageOf,
  verificationRecord,
  type PlanFacts,
  type SubscriptionFacts,
} from '../src/policies';

const starter: PlanFacts = {
  code: 'starter',
  priceAgorot: 14900,
  maxStudents: 60,
  maxStaff: 3,
  maxVenues: 1,
  features: ['reports'],
  graceDays: 10,
  retryEveryDays: 3,
  maxChargeAttempts: 4,
};
const pro: PlanFacts = {
  ...starter,
  code: 'pro',
  maxStudents: null,
  maxStaff: null,
  maxVenues: null,
};
const sub = (s: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({
  planCode: 'starter',
  status: 'active',
  trialEndsOn: null,
  mandateId: 'm-1',
  pastDueSince: null,
  cancelsOn: null,
  ...s,
});

describe('usage and features', () => {
  it('measures each limit, with none for an unlimited plan or no plan', () => {
    expect(usageOf({ students: 30, staff: 3, venues: 0 }, starter)).toEqual([
      { limit: 'students', used: 30, max: 60, pct: 50, full: false },
      { limit: 'staff', used: 3, max: 3, pct: 100, full: true },
      { limit: 'venues', used: 0, max: 1, pct: 0, full: false },
    ]);
    expect(
      usageOf({ students: 5, staff: 9, venues: 2 }, { ...starter, maxVenues: 0, maxStaff: 4 }),
    ).toMatchObject([{}, { pct: 100, full: true }, { pct: 100, full: true }]);
    expect(usageOf({ students: 999, staff: 0, venues: 0 }, pro)[0]).toEqual({
      limit: 'students',
      used: 999,
      max: null,
      pct: null,
      full: false,
    });
    expect(usageOf({ students: 1, staff: 1, venues: 1 }, null).every((l) => l.max === null)).toBe(
      true,
    );
  });

  it('turns features on by plan, with the school’s own flags winning', () => {
    expect(featureEnabled(['reports'], [], 'reports')).toBe(true);
    expect(featureEnabled(['reports'], [], 'copilot')).toBe(false);
    expect(
      featureEnabled(['reports'], [{ key: 'feature.copilot', enabled: true }], 'copilot'),
    ).toBe(true);
    expect(
      featureEnabled(['reports'], [{ key: 'feature.reports', enabled: false }], 'reports'),
    ).toBe(false);
    expect(featureEnabled(null, [], 'institutions')).toBe(true);
  });

  it('refuses a plan smaller than what the school already uses', () => {
    expect(planChangeCheck({ students: 10, staff: 1, venues: 1 }, starter)).toEqual({ ok: true });
    expect(planChangeCheck({ students: 10, staff: 1, venues: 2 }, starter)).toEqual({
      ok: false,
      code: 'platform.errors.tooBigForPlan',
      params: { limit: 'venues', used: 2, max: 1 },
    });
  });
});

describe('the subscription over time', () => {
  it('ends a cancelled subscription the day after its last day, before anything else', () => {
    const c = sub({ status: 'trialing', trialEndsOn: '2026-11-20', cancelsOn: '2026-11-20' });
    expect(subscriptionOnDay(c, starter, '2026-11-20').changed).toBe(false);
    expect(subscriptionOnDay(c, starter, '2026-11-21')).toEqual({
      status: 'cancelled',
      pastDueSince: null,
      changed: true,
      reason: 'cancelled',
    });
    expect(
      subscriptionOnDay(
        sub({ status: 'cancelled', cancelsOn: '2026-11-20' }),
        starter,
        '2026-12-01',
      ).changed,
    ).toBe(false);
  });

  it('ends a trial the day after it runs out', () => {
    const t = sub({ status: 'trialing', trialEndsOn: '2026-10-20' });
    expect(subscriptionOnDay(t, starter, '2026-10-20').changed).toBe(false);
    expect(subscriptionOnDay(t, starter, '2026-10-21')).toEqual({
      status: 'active',
      pastDueSince: null,
      changed: true,
      reason: 'trialEnded',
    });
    expect(subscriptionOnDay(sub({ status: 'trialing' }), starter, '2030-01-01').changed).toBe(
      false,
    );
  });

  it('suspends a school past due for the grace days', () => {
    const late = sub({ status: 'past_due', pastDueSince: '2026-11-01' });
    expect(subscriptionOnDay(late, starter, '2026-11-10').status).toBe('past_due');
    expect(subscriptionOnDay(late, starter, '2026-11-11')).toMatchObject({
      status: 'suspended',
      reason: 'graceOver',
    });
    expect(subscriptionOnDay(sub({ status: 'past_due' }), starter, '2030-01-01').changed).toBe(
      false,
    );
  });

  it('clears arrears on payment and starts the grace clock on a decline', () => {
    expect(subscriptionAfterCharge(sub(), 'paid', '2026-11-01')).toEqual({
      status: 'active',
      pastDueSince: null,
      changed: false,
      reason: null,
    });
    expect(
      subscriptionAfterCharge(
        sub({ status: 'suspended', pastDueSince: '2026-10-01' }),
        'paid',
        '2026-11-01',
      ),
    ).toMatchObject({ status: 'active', pastDueSince: null, changed: true, reason: 'paid' });
    expect(subscriptionAfterCharge(sub(), 'failed', '2026-11-01')).toEqual({
      status: 'past_due',
      pastDueSince: '2026-11-01',
      changed: true,
      reason: 'declined',
    });
    expect(
      subscriptionAfterCharge(
        sub({ status: 'past_due', pastDueSince: '2026-10-25' }),
        'failed',
        '2026-11-01',
      ),
    ).toMatchObject({ pastDueSince: '2026-10-25', changed: false });
    expect(
      subscriptionAfterCharge(
        sub({ status: 'suspended', pastDueSince: '2026-10-01' }),
        'failed',
        '2026-11-01',
      ),
    ).toMatchObject({ status: 'suspended', changed: false });
  });
});

describe('billing', () => {
  it('bills the plan’s price in advance once the trial is over', () => {
    const P = '2026-11-01';
    expect(billingPeriod('2026-11-17')).toBe(P);
    expect(invoiceFor(sub(), starter, P)).toEqual({
      bill: true,
      amountAgorot: 14900,
      vatAgorot: 0,
      planCode: 'starter',
      coversFrom: P,
    });
    expect(invoiceFor(sub({ status: 'past_due' }), starter, P).bill).toBe(true);
    expect(invoiceFor(sub({ status: 'trialing' }), starter, P)).toEqual({
      bill: false,
      reason: 'trialing',
    });
    expect(invoiceFor(sub({ status: 'suspended' }), starter, P)).toEqual({
      bill: false,
      reason: 'suspended',
    });
    expect(invoiceFor(sub({ status: 'cancelled' }), starter, P)).toEqual({
      bill: false,
      reason: 'cancelled',
    });
    expect(invoiceFor(sub(), { ...starter, priceAgorot: 0 }, P)).toEqual({
      bill: false,
      reason: 'free',
    });
  });

  it('prorates a month that starts after the 1st, and bills nothing after the last day', () => {
    // November has 30 days: from the 16th is 15 days, half the price.
    expect(prorate(14900, '2026-11-01', '2026-11-16')).toBe(7450);
    expect(prorate(19900, '2026-02-01', '2026-02-01')).toBe(19900);
    expect(prorate(19900, '2026-02-01', '2026-02-28')).toBe(711);
    expect(invoiceFor(sub(), starter, '2026-11-01', '2026-11-16')).toEqual({
      bill: true,
      amountAgorot: 7450,
      vatAgorot: 0,
      planCode: 'starter',
      coversFrom: '2026-11-16',
    });
    // A start date from another month bills the whole month.
    expect(invoiceFor(sub(), starter, '2026-12-01', '2026-11-16')).toMatchObject({
      amountAgorot: 14900,
      coversFrom: '2026-12-01',
    });
    expect(invoiceFor(sub({ cancelsOn: '2026-11-30' }), starter, '2026-12-01')).toEqual({
      bill: false,
      reason: 'cancelled',
    });
    expect(invoiceFor(sub({ cancelsOn: '2026-11-30' }), starter, '2026-11-01').bill).toBe(true);
  });

  it('adds VAT to a plan priced before it, unless the school keeps a price with VAT included', () => {
    const P = '2026-11-01';
    const beforeVat = { ...starter, priceAgorot: 19900, vatBasisPoints: 1800 };
    expect(vatOf(19900, 1800)).toBe(3582);
    expect(vatOf(7450, 1800)).toBe(1341);
    expect(invoiceFor(sub(), beforeVat, P)).toEqual({
      bill: true,
      amountAgorot: 23482,
      vatAgorot: 3582,
      planCode: 'starter',
      coversFrom: P,
    });
    // A prorated month gets VAT on what it covers: 15 of 30 days is 9950, plus 1791.
    expect(invoiceFor(sub(), beforeVat, P, '2026-11-16')).toMatchObject({
      amountAgorot: 11741,
      vatAgorot: 1791,
    });
    expect(invoiceFor(sub({ vatIncluded: true }), beforeVat, P)).toMatchObject({
      amountAgorot: 19900,
      vatAgorot: 0,
    });
    expect(vatRateFor(null, beforeVat)).toBe(1800);
    expect(vatRateFor({ vatIncluded: true }, beforeVat)).toBe(0);
    expect(vatRateFor({}, starter)).toBe(0);
  });

  it('retries a declined invoice every few days, up to the plan’s attempts', () => {
    const inv = (
      o: Partial<{ status: string; attempts: number; lastAttemptOn: string | null }>,
    ) => ({
      status: 'failed',
      attempts: 1,
      lastAttemptOn: '2026-11-01',
      ...o,
    });
    expect(retryDue(inv({}), starter, '2026-11-03')).toBe(false);
    expect(retryDue(inv({}), starter, '2026-11-04')).toBe(true);
    expect(retryDue(inv({ lastAttemptOn: null }), starter, '2026-11-01')).toBe(true);
    expect(retryDue(inv({ attempts: 4 }), starter, '2026-12-01')).toBe(false);
    expect(retryDue(inv({ status: 'paid' }), starter, '2026-12-01')).toBe(false);
  });

  it('serves a cancelled school to the end of its trial or of the paid month', () => {
    expect(lastDayOnCancel({ status: 'trialing', trialEndsOn: '2026-11-20' }, '2026-11-10')).toBe(
      '2026-11-20',
    );
    expect(lastDayOnCancel({ status: 'active', trialEndsOn: '2026-10-20' }, '2026-11-10')).toBe(
      '2026-11-30',
    );
    expect(lastDayOnCancel({ status: 'trialing', trialEndsOn: '2026-11-01' }, '2026-11-10')).toBe(
      '2026-11-30',
    );
    expect(lastDayOnCancel({ status: 'active', trialEndsOn: null }, '2028-02-03')).toBe(
      '2028-02-29',
    );
  });

  it('never charges a paid invoice again, nor without a payment method', () => {
    expect(chargeDecision({ status: 'open' }, 'm-1')).toEqual({ charge: true });
    expect(chargeDecision({ status: 'failed' }, 'm-1')).toEqual({ charge: true });
    expect(chargeDecision({ status: 'paid' }, 'm-1')).toEqual({ charge: false, code: null });
    expect(chargeDecision({ status: 'void' }, 'm-1')).toEqual({ charge: false, code: null });
    expect(chargeDecision({ status: 'open' }, null)).toEqual({
      charge: false,
      code: 'platform.errors.noMandate',
    });
  });

  it('never charges or declines a school that pays by hand', () => {
    expect(chargeDecision({ status: 'open' }, null, true)).toEqual({ charge: false, code: null });
    expect(chargeDecision({ status: 'failed' }, 'm-1', true)).toEqual({
      charge: false,
      code: null,
    });
  });
});

describe('onboarding', () => {
  it('is ready once every required step is done; domain and staff are optional', () => {
    const blank = {
      regulations: false,
      venues: 0,
      programs: 0,
      publishedPriceLists: 0,
      branded: false,
      verifiedDomains: 0,
      messages: false,
      staff: 0,
    };
    const empty = onboardingChecklist(blank);
    expect(empty.ready).toBe(false);
    expect(empty.doneCount).toBe(0);
    expect(empty.steps.find((s) => s.step === 'domain')).toEqual({
      step: 'domain',
      done: false,
      optional: true,
    });
    const full = onboardingChecklist({
      ...blank,
      regulations: true,
      venues: 1,
      programs: 3,
      publishedPriceLists: 1,
      branded: true,
      messages: true,
    });
    expect(full.ready).toBe(true);
    expect(full.doneCount).toBe(5);
    expect(onboardingChecklist({ ...blank, programs: 2 }).steps[2]).toMatchObject({ done: false });
  });
});

describe('brand and domains', () => {
  it('builds the colour scale from a hue, keeping the default theme otherwise', () => {
    expect(brandPalette('coral')).toMatchObject({ '--color-brand-600': 'oklch(53% 0.13 25)' });
    expect(Object.keys(brandPalette('sea'))).toHaveLength(6);
    expect(brandPalette(undefined)).toEqual({});
    expect(brandPalette(null)).toEqual({});
  });

  // Every school's colour, in light and dark mode: selected chips/tabs (brand-50/100 under ink), brand text, and
  // white on the filled buttons. Surfaces and ink as in @rswim/ui styles.css.
  it.each(
    BRAND_HUE_KEYS.flatMap((hue) =>
      (['light', 'dark'] as const).map((scheme) => [hue, scheme] as const),
    ),
  )('keeps text readable for the %s brand in %s mode', (hue, scheme) => {
    const p = brandPalette(hue);
    const c = (k: string) => parseColor(p[k]!, scheme);
    const ink = parseColor(
      scheme === 'light' ? 'oklch(22% 0.02 240)' : 'oklch(95% 0.01 240)',
      scheme,
    );
    const muted = parseColor(
      scheme === 'light' ? 'oklch(48% 0.02 240)' : 'oklch(72% 0.02 240)',
      scheme,
    );
    const card = parseColor(scheme === 'light' ? 'oklch(100% 0 0)' : 'oklch(23% 0.02 240)', scheme);
    const page = parseColor(
      scheme === 'light' ? 'oklch(98.5% 0.005 220)' : 'oklch(18% 0.02 240)',
      scheme,
    );
    const white: Rgb = [1, 1, 1];
    const grounds = [
      c('--color-brand-50'),
      c('--color-brand-100'),
      over(c('--color-brand-50'), 0.6, card),
      card,
      page,
    ];
    for (const g of grounds) {
      expect(contrast(ink, g)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(muted, g)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c('--color-brand-ink'), g)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(white, c('--color-brand-600'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(white, c('--color-brand-700'))).toBeGreaterThanOrEqual(4.5);
  });

  it('normalizes a typed host and refuses addresses, junk and the platform’s own domains', () => {
    expect(normalizeHost(' https://Swim.Example.co.il/login?x=1 ')).toEqual({
      ok: true,
      host: 'swim.example.co.il',
    });
    expect(normalizeHost('galim.localhost:3100')).toEqual({ ok: true, host: 'galim.localhost' });
    expect(normalizeHost('example.com.')).toEqual({ ok: true, host: 'example.com' });
    expect(normalizeHost('localhost')).toEqual({ ok: false, code: 'platform.errors.host' });
    expect(normalizeHost('10.0.0.1')).toEqual({ ok: false, code: 'platform.errors.host' });
    expect(normalizeHost('a'.repeat(250) + '.com')).toEqual({
      ok: false,
      code: 'platform.errors.host',
    });
    expect(normalizeHost('x.rswim.app', ['rswim.app'])).toEqual({
      ok: false,
      code: 'platform.errors.hostReserved',
    });
    expect(normalizeHost('rswim.app', ['rswim.app'])).toMatchObject({ ok: false });
  });

  it('accepts the TXT record that carries the token, even split into chunks', () => {
    expect(verificationRecord('swim.example.com')).toBe('_rswim.swim.example.com');
    expect(dnsVerified([['other'], ['rswim-verify=', 'abc']], 'abc')).toBe(true);
    expect(dnsVerified([['rswim-verify=abd']], 'abc')).toBe(false);
    expect(dnsVerified([], 'abc')).toBe(false);
  });
});

describe('templates', () => {
  it('validates each kind and refuses what does not fit', () => {
    expect(parseTemplate('regulations', { rules: DEFAULT_ORG_RULES }).ok).toBe(true);
    expect(parseTemplate('regulations', { rules: { nope: 1 } })).toEqual({
      ok: false,
      code: 'platform.errors.badTemplate',
    });
    const catalog = parseTemplate('catalog', {
      programs: [
        {
          code: 'kids',
          kind: 'group_kids',
          nameHe: 'ילדים',
          defaultDurationMin: 45,
          defaultCapacity: 6,
          levels: [{ code: 'l1', nameHe: 'צב' }],
        },
      ],
      prices: [
        { program: 'kids', kind: 'monthly', amountAgorot: 32000 },
        { program: 'adults', kind: 'monthly', amountAgorot: 30000 },
      ],
    });
    expect(catalog.ok).toBe(true);
    if (catalog.ok) {
      expect(catalog.payload.programs[0]?.nameEn).toBeNull();
      expect(catalogProblems(catalog.payload)).toEqual(['adults']);
    }
    expect(
      parseTemplate('messages', {
        messages: [{ key: 'trial_confirmation', locale: 'he', body: 'היי' }],
      }).ok,
    ).toBe(true);
    expect(parseTemplate('messages', { messages: [] }).ok).toBe(false);
  });
});

describe('aiBudget', () => {
  it('has no limit without a cap', () => {
    expect(aiBudget(null, 5000, 80)).toEqual({
      state: 'unlimited',
      percent: null,
      used: 5000,
      cap: null,
    });
  });
  it('is ok, warns from the warn share, and is over at the cap', () => {
    expect(aiBudget(300, 150, 80)).toMatchObject({ state: 'ok', percent: 50 });
    expect(aiBudget(300, 240, 80)).toMatchObject({ state: 'warn', percent: 80 });
    expect(aiBudget(300, 300, 80)).toMatchObject({ state: 'over', percent: 100 });
    expect(aiBudget(0, 0, 80)).toMatchObject({ state: 'over', cap: 0 });
  });
});

describe('copilotBudget', () => {
  const q = (questions: number | null, micros: number | null) => ({ questions, micros });
  it('has no limit of its own when the plan sets neither', () => {
    expect(copilotBudget(q(null, null), { asked: 900, micros: 9e9 }, 80)).toEqual({
      state: 'unlimited',
      asked: 900,
      questions: null,
      left: null,
      byCost: false,
    });
  });
  it('counts the questions left, warns from the warn share and stops at the number', () => {
    expect(copilotBudget(q(150, null), { asked: 30, micros: 0 }, 80)).toMatchObject({
      state: 'ok',
      left: 120,
    });
    expect(copilotBudget(q(150, null), { asked: 120, micros: 0 }, 80)).toMatchObject({
      state: 'warn',
      left: 30,
    });
    expect(copilotBudget(q(150, null), { asked: 150, micros: 0 }, 80)).toMatchObject({
      state: 'over',
      left: 0,
      byCost: false,
    });
  });
  it('stops when the questions cost what the plan allows, even with questions left', () => {
    expect(copilotBudget(q(150, 10_000_000), { asked: 10, micros: 8_500_000 }, 80)).toMatchObject({
      state: 'warn',
      left: 140,
    });
    expect(copilotBudget(q(150, 10_000_000), { asked: 10, micros: 10_000_000 }, 80)).toMatchObject({
      state: 'over',
      left: 0,
      byCost: true,
    });
    expect(copilotBudget(q(null, 10_000_000), { asked: 3, micros: 100 }, 80)).toMatchObject({
      state: 'ok',
      left: null,
    });
  });
});

describe('the free trial as the owner sees it', () => {
  it('counts the free days left and dates the first charge the day after the last free day', () => {
    expect(trialTimeline('2026-12-02', '2026-11-18', 3)).toEqual({
      endsOn: '2026-12-02',
      firstChargeOn: '2026-12-03',
      remindFrom: '2026-11-30',
      daysLeft: 15,
      reminding: false,
    });
  });

  it('reminds the owner in the last days before the first charge, and not after the trial', () => {
    expect(trialTimeline('2026-12-02', '2026-11-29', 3).reminding).toBe(false);
    expect(trialTimeline('2026-12-02', '2026-11-30', 3)).toMatchObject({
      daysLeft: 3,
      reminding: true,
    });
    expect(trialTimeline('2026-12-02', '2026-12-02', 3)).toMatchObject({
      daysLeft: 1,
      reminding: true,
    });
    expect(trialTimeline('2026-12-02', '2026-12-03', 3)).toMatchObject({
      daysLeft: 0,
      reminding: false,
    });
    expect(trialTimeline('2026-12-02', '2026-11-18', 0).reminding).toBe(false);
  });

  it('previews a trial that starts today the way the database sets it', () => {
    expect(trialPreview('2026-11-18', 14, 3)).toMatchObject({
      endsOn: '2026-12-02',
      firstChargeOn: '2026-12-03',
      remindFrom: '2026-11-30',
    });
  });
});

describe('standing orders in Morning', () => {
  const url = 'https://app.greeninvoice.co.il/payments/links/abc';
  it('is off when the plan has no link', () => {
    expect(
      standingOrderState({ planCode: 'growth', url: null, activePlan: null, reportedPlan: null }),
    ).toEqual({ kind: 'off' });
  });
  it('asks the owner to open the order of her plan', () => {
    expect(
      standingOrderState({ planCode: 'growth', url, activePlan: null, reportedPlan: null }),
    ).toEqual({ kind: 'needed', url, previousPlan: null });
  });
  it('waits for the admin once the owner said she opened it', () => {
    expect(
      standingOrderState({ planCode: 'growth', url, activePlan: null, reportedPlan: 'growth' }),
    ).toEqual({ kind: 'reported', url, previousPlan: null });
  });
  it('is active once confirmed for the plan, link or not', () => {
    expect(
      standingOrderState({ planCode: 'growth', url, activePlan: 'growth', reportedPlan: null }),
    ).toEqual({ kind: 'active' });
    expect(
      standingOrderState({
        planCode: 'growth',
        url: null,
        activePlan: 'growth',
        reportedPlan: null,
      }),
    ).toEqual({ kind: 'active' });
  });
  it('after a plan change asks for the new order and names the old one to cancel', () => {
    expect(
      standingOrderState({ planCode: 'pro', url, activePlan: 'growth', reportedPlan: 'growth' }),
    ).toEqual({ kind: 'needed', url, previousPlan: 'growth' });
    expect(
      standingOrderState({ planCode: 'pro', url, activePlan: 'growth', reportedPlan: 'pro' }),
    ).toEqual({ kind: 'reported', url, previousPlan: 'growth' });
  });
});

describe('setupProgress', () => {
  const blank: SchoolSetupFacts = {
    households: 0,
    groups: 0,
    placed: 0,
    publishedPriceLists: 0,
    healthForm: false,
    instructors: 0,
    pendingInvites: 0,
    payments: 'none',
    whatsapp: false,
    bot: null,
    optedIn: 0,
    parents: 0,
    subscription: 'none',
  };
  const stateOf = (f: SchoolSetupFacts) =>
    Object.fromEntries(setupProgress(f).steps.map((s) => [s.step, s.state]));

  it('starts with only the sign-up done', () => {
    const p = setupProgress(blank);
    expect(p).toMatchObject({ done: 1, total: 11, next: 'import' });
    expect(stateOf(blank)).toMatchObject({ signup: 'done', groups: 'todo', bot: 'todo' });
  });

  it('marks steps begun as partial', () => {
    expect(
      stateOf({
        ...blank,
        groups: 3,
        pendingInvites: 1,
        payments: 'test',
        bot: 'suggest',
        optedIn: 5,
        subscription: 'reported',
      }),
    ).toMatchObject({
      groups: 'partial',
      instructors: 'partial',
      payments: 'partial',
      bot: 'partial',
      parents: 'partial',
      subscription: 'partial',
    });
    expect(stateOf({ ...blank, parents: 2, bot: 'off' })).toMatchObject({
      parents: 'partial',
      bot: 'todo',
    });
  });

  it('is complete when every step is done', () => {
    const p = setupProgress({
      households: 10,
      groups: 2,
      placed: 12,
      publishedPriceLists: 1,
      healthForm: true,
      instructors: 2,
      pendingInvites: 0,
      payments: 'live',
      whatsapp: true,
      bot: 'live',
      optedIn: 8,
      parents: 4,
      subscription: 'active',
    });
    expect(p).toMatchObject({ done: 11, next: null });
  });
});

describe('packs bought on their own', () => {
  const open = {
    pack: { amount: 100, priceAgorot: 4900, max: 3 },
    owner: true,
    status: 'active' as const,
    ownDatabase: false,
    boughtThisMonth: 0,
  };
  it('the owner of a school still served buys up to the month’s packs, card or no card', () => {
    expect(mayBuyPack(open)).toEqual({ buy: true, amount: 100, priceAgorot: 4900 });
    expect(mayBuyPack({ ...open, status: 'trialing' })).toMatchObject({ buy: true });
    expect(mayBuyPack({ ...open, status: 'past_due' })).toMatchObject({ buy: true });
    expect(mayBuyPack({ ...open, boughtThisMonth: 3 })).toEqual({ buy: false, reason: 'max' });
    expect(mayBuyPack({ ...open, pack: null })).toEqual({ buy: false, reason: 'none' });
    expect(mayBuyPack({ ...open, owner: false })).toEqual({ buy: false, reason: 'owner' });
  });
  it('not a school that is not served, or on its own database', () => {
    for (const f of [
      { status: 'suspended' as const },
      { status: 'cancelled' as const },
      { status: null },
      { ownDatabase: true },
    ])
      expect(mayBuyPack({ ...open, ...f })).toEqual({ buy: false, reason: 'closed' });
  });
  it('a pack is paid only when exactly its price was charged, once', () => {
    const pending = { status: 'pending', priceAgorot: 4900 };
    expect(packPaymentOutcome(pending, { paid: true, amountAgorot: 4900 })).toBe('paid');
    expect(packPaymentOutcome(pending, { paid: true, amountAgorot: 100 })).toBe('mismatch');
    expect(packPaymentOutcome(pending, { paid: false, amountAgorot: 0 })).toBe('failed');
    expect(
      packPaymentOutcome({ ...pending, status: 'paid' }, { paid: true, amountAgorot: 4900 }),
    ).toBe('done');
  });
  it('a pack raises the limits the plan sets, and leaves an unset one unset', () => {
    expect(withPacks({ questions: 300, micros: 30 }, { questions: 200, micros: 20 })).toEqual({
      questions: 500,
      micros: 50,
    });
    expect(withPacks({ questions: null, micros: null }, { questions: 100, micros: 10 })).toEqual({
      questions: null,
      micros: null,
    });
  });
});
