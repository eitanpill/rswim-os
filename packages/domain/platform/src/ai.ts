/**
 * Claude's monthly allowance per school (SaaS stage 6, docs/saas/DECISIONS.md decision 8 and the price list). Every
 * piece of AI work is one "AI action": checked against the plan's monthly actions before it runs, and recorded after it
 * with its tokens and what it cost the platform. The month is the calendar month in Asia/Jerusalem.
 */
import {
  AI_FEATURES,
  AI_LEVELED_FEATURES,
  AI_LEVELS,
  AI_LEVEL_MODEL,
  AI_FEATURE_LEVEL_TENTHS,
  AI_WARN_PERCENT,
  aiCostMicros,
  type AiFeature,
  type ClaudeUsage,
} from '@rswim/contracts';
import { schema, sql, type Tx } from '@rswim/db';
import { DomainError } from '@rswim/domain-core';
import { aiBudget, copilotBudget, withPacks, type AiBudget, type CopilotBudget } from './policies';

/** This month's first day in Asia/Jerusalem, as a date (the period a pack is bought in). */
const THIS_PERIOD = sql`(date_trunc('month', now() at time zone 'Asia/Jerusalem'))::date`;
const MONTH_START = sql`(date_trunc('month', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem')`;

/**
 * One row's share of the allowance in tenths of an action, as SQL: the same rule as `aiActionTenths` in
 * `@rswim/contracts` (leveled work on a cheaper model takes less; everything else is a whole action).
 */
const TENTHS = sql.raw(
  `case ${AI_LEVELED_FEATURES.map(
    (f) =>
      `when feature = '${f}' then case model ${AI_LEVELS.map(
        (l) => `when '${AI_LEVEL_MODEL[l]}' then ${AI_FEATURE_LEVEL_TENTHS[f][l]}`,
      ).join(' ')} else ${AI_FEATURE_LEVEL_TENTHS[f].smart} end`,
  ).join(' ')} else 10 end`,
);

/** The school's plan cap (null: none) and how many AI actions it used since the 1st (part actions round up). */
export async function aiAllowance(tx: Tx): Promise<AiBudget> {
  const r = await tx.execute<{
    cap: number | null;
    used: string | number;
    packs: string | number;
  }>(
    // On the free trial the smaller trial allowance holds (fix plan, item 4). Packs of AI actions paid this month
    // add to the cap (migration 0126).
    sql`select (select case when s.status = 'trialing' and p.ai_trial_actions is not null
                            then least(coalesce(p.ai_monthly_actions, p.ai_trial_actions), p.ai_trial_actions)
                            else p.ai_monthly_actions end
                from org_subscriptions s join plans p on p.code = s.plan_code limit 1) cap,
               (select ceil(coalesce(sum(${TENTHS}), 0) / 10.0) from ai_usage where created_at >= ${MONTH_START}) used,
               (select coalesce(sum(actions), 0) from copilot_packs
                 where kind = 'actions' and status = 'paid' and period = ${THIS_PERIOD}) packs`,
  );
  const row = r.rows[0] ?? { cap: null, used: 0, packs: 0 };
  const cap = row.cap === null ? null : row.cap + Number(row.packs);
  return aiBudget(cap, Number(row.used), AI_WARN_PERCENT);
}

/** The month's AI actions and their cost (millionths of a dollar) by feature, for the usage meter. */
export async function aiUsageByFeature(
  tx: Tx,
): Promise<Record<AiFeature, { actions: number; micros: number }>> {
  const r = await tx.execute<{ feature: AiFeature; n: string | number; micros: string | number }>(
    sql`select feature, ceil(sum(${TENTHS}) / 10.0) n, sum(cost_micros) micros from ai_usage
        where created_at >= ${MONTH_START} group by feature`,
  );
  const out = Object.fromEntries(AI_FEATURES.map((f) => [f, { actions: 0, micros: 0 }])) as Record<
    AiFeature,
    { actions: number; micros: number }
  >;
  for (const row of r.rows)
    out[row.feature] = { actions: Number(row.n), micros: Number(row.micros) };
  return out;
}

/** Whether the school may start more AI work this month. */
export async function aiAllowed(tx: Tx): Promise<boolean> {
  return (await aiAllowance(tx)).state !== 'over';
}

/** Throws `platform.errors.aiCap` when this month's allowance is used up. */
export async function assertAiAllowed(tx: Tx): Promise<void> {
  if (!(await aiAllowed(tx))) throw new DomainError('platform.errors.aiCap');
}

/**
 * The owner's assistant against its plan's own monthly limit (plans.copilot_monthly_questions and _micros): each
 * question that called Claude is one row of `ai_usage` with feature `copilot`, counted with what it cost since the 1st.
 */
export async function copilotAllowance(tx: Tx): Promise<CopilotBudget> {
  const r = await tx.execute<{
    questions: number | null;
    micros: string | number | null;
    asked: string | number;
    spent: string | number;
    pack_questions: string | number;
    pack_micros: string | number;
  }>(
    sql`select p.copilot_monthly_questions questions, p.copilot_monthly_micros micros, u.asked, u.spent,
               k.questions pack_questions, k.micros pack_micros
        from (select count(*) asked, coalesce(sum(cost_micros), 0) spent from ai_usage
              where feature = 'copilot' and created_at >= ${MONTH_START}) u
        cross join (select coalesce(sum(questions), 0) questions, coalesce(sum(micros), 0) micros from copilot_packs
                    where kind = 'questions' and status = 'paid' and period = ${THIS_PERIOD}) k
        left join (select p.* from org_subscriptions s join plans p on p.code = s.plan_code limit 1) p on true`,
  );
  const row = r.rows[0];
  return copilotBudget(
    withPacks(
      {
        questions: row?.questions ?? null,
        micros: row?.micros === null || row?.micros === undefined ? null : Number(row.micros),
      },
      { questions: Number(row?.pack_questions ?? 0), micros: Number(row?.pack_micros ?? 0) },
    ),
    { asked: Number(row?.asked ?? 0), micros: Number(row?.spent ?? 0) },
    AI_WARN_PERCENT,
  );
}

/** Throws `platform.errors.copilotCap` when this month's questions to the owner's assistant are used up. */
export async function assertCopilotAllowed(tx: Tx): Promise<void> {
  if ((await copilotAllowance(tx)).state === 'over')
    throw new DomainError('platform.errors.copilotCap');
}

/** Records what one piece of AI work used (one row; nothing when Claude was not called). Returns its cost. */
export async function recordAiUsage(
  tx: Tx,
  orgId: string,
  feature: AiFeature,
  usage: readonly ClaudeUsage[],
): Promise<number> {
  if (usage.length === 0) return 0;
  const sum = (k: keyof Omit<ClaudeUsage, 'model'>) => usage.reduce((n, u) => n + u[k], 0);
  const cost = usage.reduce((n, u) => n + aiCostMicros(u), 0);
  const models = [...new Set(usage.map((u) => u.model))].join(',');
  await tx.insert(schema.aiUsage).values({
    organizationId: orgId,
    feature,
    model: models,
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    cacheReadTokens: sum('cacheReadTokens'),
    cacheWriteTokens: sum('cacheWriteTokens'),
    costMicros: cost,
  });
  return cost;
}
