/**
 * The plans a school can buy (docs/saas/DECISIONS.md, approved by Pit 2026-11-06). Prices are monthly, in agorot,
 * before VAT (`vatBasisPoints`, 18%, is added to what a school pays since Pit 2026-12-29); limits are per school (null = unlimited). The demo seed and the production seed both write these rows,
 * so the demo always shows the real offer. Every plan has the AI brain (SaaS stage 6), limited by `aiActions`, its
 * AI actions per month (`trialAiActions`, 300 since 2026-12-18, while on the free trial, which lasts `trialDays`: a month since 2026-12-18, Pit's launch offer); the parents' bot is `parent_bot` (every plan since 2026-12-18), the owner's chat assistant `copilot`.
 * The assistant has its own monthly limit where `copilotQuestions` (questions) and `copilotMicros` (what they may cost
 * the platform, millionths of a dollar) are set, null = none: growth since 2026-12-23 (Pit opened the assistant to it;
 * 300 questions, about ten a day, at most $30, from the cost check of that day).
 */
export const PLAN_CATALOG = [
  {
    code: 'starter',
    he: 'בסיסי',
    en: 'Starter',
    price: 19900,
    students: 80,
    staff: 3,
    venues: 1,
    features: ['parent_bot'],
    copilotQuestions: null,
    copilotMicros: null,
    copilotPack: null,
    aiPack: { actions: 1000, priceAgorot: 19900, max: 3 },
    aiActions: 300,
    trialAiActions: 300,
    trialDays: 30,
    vatBasisPoints: 1800,
  },
  {
    code: 'growth',
    he: 'צמיחה',
    en: 'Growth',
    price: 39900,
    students: 300,
    staff: 15,
    venues: 5,
    features: ['reports', 'courses', 'transport', 'copilot', 'parent_bot'],
    copilotQuestions: 300,
    copilotMicros: 30_000_000,
    // 100 more questions for ₪49 (at most 3 a month), up to $10 more of cost each (Pit 2026-12-23).
    copilotPack: { questions: 100, micros: 10_000_000, priceAgorot: 4900, max: 3 },
    // 1,000 more AI actions for ₪149, paid at once (Pit 2026-12-26); at most about ₪150 of Claude on the smart level.
    aiPack: { actions: 1000, priceAgorot: 19900, max: 3 },
    aiActions: 2000,
    trialAiActions: 300,
    trialDays: 30,
    vatBasisPoints: 1800,
  },
  {
    code: 'pro',
    he: 'מקצועי',
    en: 'Pro',
    price: 74900,
    students: null,
    staff: null,
    venues: null,
    features: ['reports', 'courses', 'transport', 'institutions', 'copilot', 'parent_bot'],
    copilotQuestions: null,
    copilotMicros: null,
    copilotPack: null,
    aiPack: { actions: 1000, priceAgorot: 19900, max: 3 },
    aiActions: 3000,
    trialAiActions: 300,
    trialDays: 30,
    vatBasisPoints: 1800,
  },
] as const;

/** Inserts or updates the plan rows. Safe to run again: existing subscriptions keep their plan code. */
export async function upsertPlans(client: {
  query: (sql: string, params: unknown[]) => Promise<unknown>;
}): Promise<number> {
  for (const [i, p] of PLAN_CATALOG.entries()) {
    await client.query(
      `insert into plans (code, name_he, name_en, price_agorot, max_students, max_staff, max_venues, features, sort_order,
                          ai_monthly_actions, ai_trial_actions, trial_days,
                          copilot_monthly_questions, copilot_monthly_micros, copilot_pack_questions,
                          copilot_pack_micros, copilot_pack_price_agorot, copilot_pack_max,
                          ai_pack_actions, ai_pack_price_agorot, ai_pack_max, vat_basis_points)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
       on conflict (code) do update set name_he = excluded.name_he, name_en = excluded.name_en,
         price_agorot = excluded.price_agorot, max_students = excluded.max_students, max_staff = excluded.max_staff,
         max_venues = excluded.max_venues, features = excluded.features, sort_order = excluded.sort_order,
         ai_monthly_actions = excluded.ai_monthly_actions, ai_trial_actions = excluded.ai_trial_actions,
         trial_days = excluded.trial_days, copilot_monthly_questions = excluded.copilot_monthly_questions,
         copilot_monthly_micros = excluded.copilot_monthly_micros,
         copilot_pack_questions = excluded.copilot_pack_questions, copilot_pack_micros = excluded.copilot_pack_micros,
         copilot_pack_price_agorot = excluded.copilot_pack_price_agorot, copilot_pack_max = excluded.copilot_pack_max,
         ai_pack_actions = excluded.ai_pack_actions, ai_pack_price_agorot = excluded.ai_pack_price_agorot,
         ai_pack_max = excluded.ai_pack_max, vat_basis_points = excluded.vat_basis_points`,
      [
        p.code,
        p.he,
        p.en,
        p.price,
        p.students,
        p.staff,
        p.venues,
        p.features,
        i,
        p.aiActions,
        p.trialAiActions,
        p.trialDays,
        p.copilotQuestions,
        p.copilotMicros,
        p.copilotPack?.questions ?? null,
        p.copilotPack?.micros ?? null,
        p.copilotPack?.priceAgorot ?? null,
        p.copilotPack?.max ?? null,
        p.aiPack.actions,
        p.aiPack.priceAgorot,
        p.aiPack.max,
        p.vatBasisPoints,
      ],
    );
  }
  return PLAN_CATALOG.length;
}
