/**
 * Pure SaaS rules (docs/POLICIES.md §18): what a plan allows, how a subscription moves with the calendar and with
 * each charge, what a school is billed, how far its onboarding is, its brand colours, its host name and the shape
 * of a template. No literals of price or limits here: those live in the `plans` rows.
 */
import {
  BRAND_HUES,
  PLAN_LIMITS,
  TEMPLATE_PAYLOADS,
  type BrandHueKey,
  type PlanFeature,
  type PlanLimit,
  type SubscriptionStatus,
  type TemplateKind,
  type TemplatePayload,
} from '@rswim/contracts';

export interface PlanFacts {
  code: string;
  priceAgorot: number;
  maxStudents: number | null;
  maxStaff: number | null;
  maxVenues: number | null;
  features: string[];
  graceDays: number;
  /** A declined charge is retried every this many days, at most `maxChargeAttempts` attempts in all. */
  retryEveryDays: number;
  maxChargeAttempts: number;
  /**
   * The VAT added on top of the price, in hundredths of a percent (1800 = 18%); 0 or absent = the price already
   * includes it. Plan prices are before VAT since Pit 2026-12-29.
   */
  vatBasisPoints?: number;
}

export interface SubscriptionFacts {
  planCode: string;
  status: SubscriptionStatus;
  trialEndsOn: string | null;
  mandateId: string | null;
  pastDueSince: string | null;
  /** The last day served after the owner cancelled; null = renews. */
  cancelsOn: string | null;
  /** The school keeps the price it signed up with, VAT included (option `vat_included`): no VAT is added. */
  vatIncluded?: boolean;
}

export type Usage = Record<PlanLimit, number>;

// ─── Limits and features ────────────────────────────────────────────────────

export interface UsageLine {
  limit: PlanLimit;
  used: number;
  max: number | null;
  /** 0–100, null when unlimited. */
  pct: number | null;
  full: boolean;
}

const maxOf = (plan: PlanFacts, l: PlanLimit) =>
  l === 'students' ? plan.maxStudents : l === 'staff' ? plan.maxStaff : plan.maxVenues;

/** How much of each limit a school uses. No plan (a school without a subscription) means no limits. */
export function usageOf(usage: Usage, plan: PlanFacts | null): UsageLine[] {
  return PLAN_LIMITS.map((limit) => {
    const max = plan ? maxOf(plan, limit) : null;
    const used = usage[limit];
    return {
      limit,
      used,
      max,
      pct: max === null ? null : max === 0 ? 100 : Math.min(100, Math.round((used * 100) / max)),
      full: max !== null && used >= max,
    };
  });
}

/**
 * Whether a surface is on for a school: its plan's features, overridden by the school's own feature flags (set by the
 * platform for a pilot or a custom deal). A school without a subscription has every feature.
 */
export function featureEnabled(
  planFeatures: readonly string[] | null,
  flags: readonly { key: string; enabled: boolean }[],
  feature: PlanFeature,
): boolean {
  const flag = flags.find((f) => f.key === `feature.${feature}`);
  if (flag) return flag.enabled;
  return planFeatures === null || planFeatures.includes(feature);
}

/** A plan change the school's current size allows; a downgrade below what it already uses is refused. */
export function planChangeCheck(
  usage: Usage,
  plan: PlanFacts,
):
  | { ok: true }
  | { ok: false; code: string; params: { limit: PlanLimit; used: number; max: number } } {
  for (const line of usageOf(usage, plan)) {
    if (line.max !== null && line.used > line.max) {
      return {
        ok: false,
        code: 'platform.errors.tooBigForPlan',
        params: { limit: line.limit, used: line.used, max: line.max },
      };
    }
  }
  return { ok: true };
}

// ─── The subscription over time ─────────────────────────────────────────────

export type SubscriptionChange = Pick<SubscriptionFacts, 'status' | 'pastDueSince'> & {
  changed: boolean;
  reason: string | null;
};

const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The daily step: a cancelled subscription ends the day after its last day; a trial ends the day after `trialEndsOn`
 * (the worker then bills the rest of the month); a school past due for `graceDays` is suspended. Everything else
 * stays as it is.
 */
export function subscriptionOnDay(
  sub: SubscriptionFacts,
  plan: PlanFacts,
  today: string,
): SubscriptionChange {
  const same = { status: sub.status, pastDueSince: sub.pastDueSince, changed: false, reason: null };
  if (sub.status !== 'cancelled' && sub.cancelsOn !== null && today > sub.cancelsOn) {
    return { status: 'cancelled', pastDueSince: null, changed: true, reason: 'cancelled' };
  }
  if (sub.status === 'trialing' && sub.trialEndsOn !== null && today > sub.trialEndsOn) {
    return { status: 'active', pastDueSince: null, changed: true, reason: 'trialEnded' };
  }
  if (
    sub.status === 'past_due' &&
    sub.pastDueSince !== null &&
    today >= addDays(sub.pastDueSince, plan.graceDays)
  ) {
    return {
      status: 'suspended',
      pastDueSince: sub.pastDueSince,
      changed: true,
      reason: 'graceOver',
    };
  }
  return same;
}

/** After a charge: paid clears any arrears (and lifts a suspension); declined starts (or keeps) the grace clock. */
export function subscriptionAfterCharge(
  sub: SubscriptionFacts,
  outcome: 'paid' | 'failed',
  today: string,
): SubscriptionChange {
  if (outcome === 'paid') {
    const owed = sub.status === 'past_due' || sub.status === 'suspended';
    return {
      status: owed ? 'active' : sub.status,
      pastDueSince: null,
      changed: owed,
      reason: owed ? 'paid' : null,
    };
  }
  if (sub.status === 'suspended') {
    return { status: 'suspended', pastDueSince: sub.pastDueSince, changed: false, reason: null };
  }
  return {
    status: 'past_due',
    pastDueSince: sub.pastDueSince ?? today,
    changed: sub.status !== 'past_due',
    reason: 'declined',
  };
}

// ─── Billing ────────────────────────────────────────────────────────────────

/** The first day of the month a date falls in. */
export const billingPeriod = (date: string) => `${date.slice(0, 7)}-01`;

const daysInMonth = (period: string) => {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** The VAT on a sum before VAT, rounded to the agora. */
export function vatOf(netAgorot: number, vatBasisPoints: number): number {
  return Math.round((netAgorot * vatBasisPoints) / 10_000);
}

/** The VAT rate a school pays on top of its plan's price: none where its price already includes VAT. */
export function vatRateFor(
  sub: Pick<SubscriptionFacts, 'vatIncluded'> | null,
  plan: Pick<PlanFacts, 'vatBasisPoints'>,
): number {
  return sub?.vatIncluded ? 0 : (plan.vatBasisPoints ?? 0);
}

/**
 * A month's price from `from` to the end of the month, rounded to the agora. From the 1st it is the full price.
 * Used for the first month after a trial and for a renewal mid-month.
 */
export function prorate(priceAgorot: number, period: string, from: string): number {
  const days = daysInMonth(period);
  const served = days - Number(from.slice(8, 10)) + 1;
  return Math.round((priceAgorot * served) / days);
}

/**
 * What a school owes the platform for a month, billed in advance: the plan's price once the trial is over, prorated
 * from `from` (the day after the trial, or a renewal) when that falls inside the month. A free plan, a trial, a
 * suspension or a cancellation bills nothing, nor does a month that starts after the school's last day.
 */
export function invoiceFor(
  sub: SubscriptionFacts,
  plan: PlanFacts,
  period: string,
  from: string = period,
):
  | { bill: true; amountAgorot: number; vatAgorot: number; planCode: string; coversFrom: string }
  | { bill: false; reason: string } {
  if (sub.status === 'trialing') return { bill: false, reason: 'trialing' };
  if (sub.status === 'suspended' || sub.status === 'cancelled') {
    return { bill: false, reason: sub.status };
  }
  if (sub.cancelsOn !== null && sub.cancelsOn < period) return { bill: false, reason: 'cancelled' };
  if (plan.priceAgorot === 0) return { bill: false, reason: 'free' };
  const coversFrom = billingPeriod(from) === period && from > period ? from : period;
  const net = prorate(plan.priceAgorot, period, coversFrom);
  // The amount charged includes the VAT, so the processor's own tax invoice splits it right (Cardcom's sums include
  // VAT): a plan priced before VAT charges its price plus VAT.
  const vatAgorot = vatOf(net, vatRateFor(sub, plan));
  return {
    bill: true,
    amountAgorot: net + vatAgorot,
    vatAgorot,
    planCode: plan.code,
    coversFrom,
  };
}

/** Whether a declined invoice is due for another attempt today (the plan says how often and how many times). */
export function retryDue(
  invoice: { status: string; attempts: number; lastAttemptOn: string | null },
  plan: Pick<PlanFacts, 'retryEveryDays' | 'maxChargeAttempts'>,
  today: string,
): boolean {
  if (invoice.status !== 'failed') return false;
  if (invoice.attempts >= plan.maxChargeAttempts) return false;
  if (invoice.lastAttemptOn === null) return true;
  return today >= addDays(invoice.lastAttemptOn, plan.retryEveryDays);
}

/** The last day served when an owner cancels today: the end of the trial, or the end of the month already paid. */
export function lastDayOnCancel(
  sub: Pick<SubscriptionFacts, 'status' | 'trialEndsOn'>,
  today: string,
): string {
  if (sub.status === 'trialing' && sub.trialEndsOn !== null && sub.trialEndsOn >= today)
    return sub.trialEndsOn;
  const period = billingPeriod(today);
  return `${period.slice(0, 8)}${String(daysInMonth(period)).padStart(2, '0')}`;
}

/** Whether to charge an invoice now: never a paid or voided one, and not without a payment method. */
export function chargeDecision(
  invoice: { status: string },
  mandateId: string | null,
  manual = false,
): { charge: true } | { charge: false; code: string | null } {
  if (invoice.status === 'paid' || invoice.status === 'void') return { charge: false, code: null };
  // Paid outside the app (the `manual_billing` option): the invoice waits for a platform admin, never declines.
  if (manual) return { charge: false, code: null };
  if (!mandateId) return { charge: false, code: 'platform.errors.noMandate' };
  return { charge: true };
}

// ─── Onboarding ─────────────────────────────────────────────────────────────

export interface OnboardingFacts {
  regulations: boolean;
  venues: number;
  programs: number;
  publishedPriceLists: number;
  branded: boolean;
  verifiedDomains: number;
  messages: boolean;
  staff: number;
}

export const ONBOARDING_STEPS = [
  'regulations',
  'venue',
  'catalog',
  'branding',
  'messages',
  'domain',
  'staff',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** Optional steps: the school is ready without its own domain or staff invited. */
const OPTIONAL: readonly OnboardingStep[] = ['domain', 'staff'];

/** The new school's checklist, computed from what exists (nothing stored). Ready once every required step is done. */
export function onboardingChecklist(f: OnboardingFacts) {
  const done: Record<OnboardingStep, boolean> = {
    regulations: f.regulations,
    venue: f.venues > 0,
    catalog: f.programs > 0 && f.publishedPriceLists > 0,
    branding: f.branded,
    messages: f.messages,
    domain: f.verifiedDomains > 0,
    staff: f.staff > 0,
  };
  const steps = ONBOARDING_STEPS.map((step) => ({
    step,
    done: done[step],
    optional: OPTIONAL.includes(step),
  }));
  const required = steps.filter((s) => !s.optional);
  return {
    steps,
    doneCount: steps.filter((s) => s.done).length,
    ready: required.every((s) => s.done),
  };
}

// ─── Setup by the platform (each new school) ────────────────────────────────

/** What a school has, as the platform console sees it (`public.platform_school_setup()`). */
export interface SchoolSetupFacts {
  households: number;
  /** Groups open for lessons and the children placed in one today. */
  groups: number;
  placed: number;
  publishedPriceLists: number;
  healthForm: boolean;
  instructors: number;
  pendingInvites: number;
  /** The best payment connection: none, only in test mode, or open to families. */
  payments: 'none' | 'test' | 'live';
  /** A channel that sends WhatsApp: the school's own number, or its GHL sub-account with WhatsApp on. */
  whatsapp: boolean;
  bot: 'off' | 'suggest' | 'live' | null;
  optedIn: number;
  parents: number;
  /** The platform subscription: paid by standing order (or by hand), reported by the owner, or nothing yet. */
  subscription: 'active' | 'reported' | 'none';
}

export const SETUP_STEPS = [
  'signup',
  'import',
  'groups',
  'prices',
  'health',
  'instructors',
  'payments',
  'whatsapp',
  'bot',
  'parents',
  'subscription',
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export type SetupState = 'done' | 'partial' | 'todo';

const state = (done: boolean, partial = false): SetupState =>
  done ? 'done' : partial ? 'partial' : 'todo';

/**
 * The setup our team runs for every new school (master doc tab "הקמה לבית ספר חדש"), ticked off from what the
 * school has; nothing is marked by hand. "Partial" is a step begun: groups with nobody placed, invites not yet
 * accepted, a processor in test mode, a bot that only suggests, parents in but none agreed to messages, a standing
 * order the owner reported and the admin has not confirmed.
 */
export function setupProgress(f: SchoolSetupFacts) {
  const states: Record<SetupStep, SetupState> = {
    signup: 'done',
    import: state(f.households > 0),
    groups: state(f.groups > 0 && f.placed > 0, f.groups > 0),
    prices: state(f.publishedPriceLists > 0),
    health: state(f.healthForm),
    instructors: state(f.instructors > 0, f.pendingInvites > 0),
    payments: state(f.payments === 'live', f.payments === 'test'),
    whatsapp: state(f.whatsapp),
    bot: state(f.bot === 'live', f.bot === 'suggest'),
    parents: state(f.parents > 0 && f.optedIn > 0, f.parents > 0 || f.optedIn > 0),
    subscription: state(f.subscription === 'active', f.subscription === 'reported'),
  };
  const steps = SETUP_STEPS.map((step) => ({ step, state: states[step] }));
  return {
    steps,
    done: steps.filter((s) => s.state === 'done').length,
    total: steps.length,
    /** The first step not done, where the setup stands. */
    next: steps.find((s) => s.state !== 'done')?.step ?? null,
  };
}

// ─── Brand ──────────────────────────────────────────────────────────────────

/**
 * The brand colour scale for a hue, as the design tokens the UI already uses. Lightness and chroma stay those of the
 * default theme, so contrast holds for every school. Tints and brand-ink switch with light/dark mode
 * (`light-dark()`); the contrast test in this package checks every hue in both modes.
 */
export function brandPalette(hue: BrandHueKey | undefined | null): Record<string, string> {
  if (!hue) return {};
  const h = BRAND_HUES[hue];
  return {
    '--color-brand-50': `light-dark(oklch(97% 0.02 ${h}), oklch(30% 0.05 ${h}))`,
    '--color-brand-100': `light-dark(oklch(93% 0.04 ${h}), oklch(34% 0.06 ${h}))`,
    '--color-brand-500': `oklch(62% 0.13 ${h})`,
    '--color-brand-600': `oklch(53% 0.13 ${h})`,
    '--color-brand-700': `oklch(46% 0.12 ${h})`,
    '--color-brand-ink': `light-dark(oklch(46% 0.12 ${h}), oklch(84% 0.08 ${h}))`,
  };
}

// ─── Domains ────────────────────────────────────────────────────────────────

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** A host name as typed ("https://Swim.Example.co.il/login") → "swim.example.co.il", or why not. */
export function normalizeHost(
  input: string,
  platformHosts: readonly string[] = [],
): { ok: true; host: string } | { ok: false; code: string } {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
  if (!HOST.test(host) || host.length > 253) return { ok: false, code: 'platform.errors.host' };
  if (/^\d+(\.\d+){3}$/.test(host)) return { ok: false, code: 'platform.errors.host' };
  if (platformHosts.some((p) => host === p || host.endsWith(`.${p}`))) {
    return { ok: false, code: 'platform.errors.hostReserved' };
  }
  return { ok: true, host };
}

/** The DNS record that proves a school controls a host. */
export const verificationRecord = (host: string) => `_rswim.${host}`;

/** Whether any TXT record (each possibly split into chunks) carries the token. */
export const dnsVerified = (records: readonly (readonly string[])[], token: string) =>
  records.some((chunks) => chunks.join('').trim() === `rswim-verify=${token}`);

// ─── Templates ──────────────────────────────────────────────────────────────

/** Validates a template's payload for its kind; an off-shape payload is refused rather than repaired. */
export function parseTemplate<K extends TemplateKind>(
  kind: K,
  payload: unknown,
): { ok: true; payload: TemplatePayload[K] } | { ok: false; code: string } {
  const r = TEMPLATE_PAYLOADS[kind].safeParse(payload);
  return r.success
    ? { ok: true, payload: r.data as TemplatePayload[K] }
    : { ok: false, code: 'platform.errors.badTemplate' };
}

/** A catalog's prices must point at programs it defines. */
export function catalogProblems(c: TemplatePayload['catalog']): string[] {
  const codes = new Set(c.programs.map((p) => p.code));
  return [...new Set(c.prices.filter((p) => !codes.has(p.program)).map((p) => p.program))];
}

// ─── Claude's monthly allowance (SaaS stage 6) ────────────────────────────────
export type AiBudgetState = 'unlimited' | 'ok' | 'warn' | 'over';
export interface AiBudget {
  state: AiBudgetState;
  /** Share of the month's actions used, 0–100 (null when there is no cap). */
  percent: number | null;
  /** AI actions this month. */
  used: number;
  /** The plan's monthly actions; null = no cap. */
  cap: number | null;
}

/**
 * Where a school stands against its plan's monthly AI actions. No cap (no plan, or a plan without one) is unlimited;
 * reaching the cap is over, and AI work waits for next month or a bigger plan; from `warnPercent` the owner is told.
 */
export function aiBudget(cap: number | null, used: number, warnPercent: number): AiBudget {
  if (cap === null) return { state: 'unlimited', percent: null, used, cap };
  if (used >= cap) return { state: 'over', percent: 100, used, cap };
  const percent = Math.floor((used / cap) * 100);
  return { state: percent >= warnPercent ? 'warn' : 'ok', percent, used, cap };
}

/** Where the owner's assistant stands against its own monthly limit (plans.copilot_monthly_*). */
export interface CopilotBudget {
  state: AiBudgetState;
  /** Questions asked this month. */
  asked: number;
  /** The plan's questions a month; null = no limit of their own. */
  questions: number | null;
  /** Questions left this month; null when the plan sets no number of questions. */
  left: number | null;
  /** True when the month's questions stopped because they cost the platform what the plan allows, not by their number. */
  byCost: boolean;
}

/**
 * The assistant's month: over once the questions reach the plan's number or their cost reaches the plan's ceiling
 * (`micros`, millionths of a dollar), so a run of long questions never costs more than the plan pays for. From
 * `warnPercent` of either one the owner is told. A plan with neither is unlimited (the AI allowance still holds).
 */
export function copilotBudget(
  limits: { questions: number | null; micros: number | null },
  used: { asked: number; micros: number },
  warnPercent: number,
): CopilotBudget {
  const { questions, micros } = limits;
  const left = questions === null ? null : Math.max(0, questions - used.asked);
  const base = { asked: used.asked, questions, left };
  if (questions === null && micros === null) return { ...base, state: 'unlimited', byCost: false };
  const overCount = questions !== null && used.asked >= questions;
  const overCost = micros !== null && used.micros >= micros;
  if (overCount || overCost) return { ...base, left: 0, state: 'over', byCost: !overCount };
  const share = (n: number, cap: number | null) => (cap ? Math.floor((n / cap) * 100) : 0);
  const percent = Math.max(share(used.asked, questions), share(used.micros, micros));
  return { ...base, state: percent >= warnPercent ? 'warn' : 'ok', byCost: false };
}

// ─── More questions for the assistant ───────────────────────────────────────

export const PACK_KINDS = ['questions', 'actions'] as const;
export type PackKind = (typeof PACK_KINDS)[number];

export interface PackFacts {
  /** What the plan's pack of this kind gives (questions or AI actions), its price and how many a month; null = none. */
  pack: { amount: number; priceAgorot: number; max: number } | null;
  owner: boolean;
  status: SubscriptionStatus | null;
  /** The school's data lives in its own database (its limits are read there, the packs here). */
  ownDatabase: boolean;
  /** Packs of this kind paid this month, or on the payment page in the last hour. */
  boughtThisMonth: number;
}

export type PackDecision =
  | { buy: true; amount: number; priceAgorot: number }
  | { buy: false; reason: 'none' | 'owner' | 'closed' | 'max' };

/**
 * Whether the owner may buy one more pack now (Pit 2026-12-26: any school buys what it wants, paid once by card on
 * the payment page, with or without a saved card). It is paid before it counts, so nothing waits on an invoice: only
 * a school still served, on the platform's database, under the plan's packs a month.
 */
export function mayBuyPack(f: PackFacts): PackDecision {
  if (!f.pack) return { buy: false, reason: 'none' };
  if (!f.owner) return { buy: false, reason: 'owner' };
  if (f.status === null || f.status === 'suspended' || f.status === 'cancelled' || f.ownDatabase)
    return { buy: false, reason: 'closed' };
  if (f.boughtThisMonth >= f.pack.max) return { buy: false, reason: 'max' };
  return { buy: true, amount: f.pack.amount, priceAgorot: f.pack.priceAgorot };
}

/** A pack is paid when the processor confirmed exactly its price; anything else leaves it unpaid. */
export function packPaymentOutcome(
  pack: { status: string; priceAgorot: number },
  event: { paid: boolean; amountAgorot: number },
): 'paid' | 'failed' | 'mismatch' | 'done' {
  if (pack.status !== 'pending') return 'done';
  if (!event.paid) return 'failed';
  return event.amountAgorot === pack.priceAgorot ? 'paid' : 'mismatch';
}

/** A month's limits with the packs paid this month added (a limit the plan does not set stays unset). */
export function withPacks(
  limits: { questions: number | null; micros: number | null },
  packs: { questions: number; micros: number },
): { questions: number | null; micros: number | null } {
  return {
    questions: limits.questions === null ? null : limits.questions + packs.questions,
    micros: limits.micros === null ? null : limits.micros + packs.micros,
  };
}

// ─── The free trial, as the owner sees it ───────────────────────────────────

export interface TrialTimeline {
  /** The trial's last free day. */
  endsOn: string;
  /** The day of the first charge: the day after the trial's last day. */
  firstChargeOn: string;
  /** From this day the owner sees the reminder: `reminderDays` days before the first charge. */
  remindFrom: string;
  /** Free days left, counting today; 0 once the trial is over. */
  daysLeft: number;
  /** Today falls in the reminder days. */
  reminding: boolean;
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/**
 * Where a trial stands on `today`: its dates, the free days left and whether the owner is in the reminder days
 * (`plans.trial_reminder_days` before the first charge).
 */
export function trialTimeline(endsOn: string, today: string, reminderDays: number): TrialTimeline {
  const firstChargeOn = addDays(endsOn, 1);
  const remindFrom = addDays(firstChargeOn, -reminderDays);
  const daysLeft = Math.max(0, daysBetween(today, endsOn) + 1);
  return {
    endsOn,
    firstChargeOn,
    remindFrom,
    daysLeft,
    reminding: daysLeft > 0 && today >= remindFrom,
  };
}

/** The timeline of a trial that would start `today` on a plan with `trialDays` free days (as the database sets it). */
export function trialPreview(
  today: string,
  trialDays: number,
  reminderDays: number,
): TrialTimeline {
  return trialTimeline(addDays(today, trialDays), today, reminderDays);
}

// ─── Standing orders in Morning (one link per plan) ─────────────────────────

export interface StandingOrderFacts {
  /** The school's plan now. */
  planCode: string;
  /** That plan's standing-order link in Morning; null = the plan is paid by card (or by hand). */
  url: string | null;
  /** The plan whose standing order a platform admin confirmed. */
  activePlan: string | null;
  /** The plan the owner said she opened one for. */
  reportedPlan: string | null;
}

/**
 * Where the school's standing order stands:
 * - `off`: its plan has no link (the card, or paying by hand, as before);
 * - `active`: a platform admin confirmed the order of its plan;
 * - `reported`: the owner said she opened the order of its plan, the admin still has to check it in Morning;
 * - `needed`: the owner still has to open it (on the link of her plan).
 * `previousPlan` is an order still running for another plan (the owner changed plan): the admin cancels it in Morning
 * by hand, since Morning's API cannot.
 */
export type StandingOrderState =
  | { kind: 'off' }
  | { kind: 'active' }
  | { kind: 'reported' | 'needed'; url: string; previousPlan: string | null };

export function standingOrderState(f: StandingOrderFacts): StandingOrderState {
  if (f.activePlan && f.activePlan === f.planCode) return { kind: 'active' };
  if (!f.url) return { kind: 'off' };
  const previousPlan = f.activePlan && f.activePlan !== f.planCode ? f.activePlan : null;
  return {
    kind: f.reportedPlan === f.planCode ? 'reported' : 'needed',
    url: f.url,
    previousPlan,
  };
}
