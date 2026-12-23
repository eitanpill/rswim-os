/**
 * Claude in the product (SaaS stage 6): which model each feature runs on, what a call costs, and the features a
 * school's monthly AI allowance covers. Decision 8 (docs/saas/DECISIONS.md): simple tasks on the small model,
 * important ones on the strong model; the cost is part of the plan, with a monthly cap per plan.
 */
import { z } from 'zod';

export const AI_FEATURES = [
  'copilot',
  'parent_bot',
  'triage',
  'insights',
  'import_columns',
  'import_contacts',
  'import_sheets',
  'whatsapp_scan',
  'whatsapp_faq',
] as const;
export const AiFeature = z.enum(AI_FEATURES);
export type AiFeature = z.infer<typeof AiFeature>;

/** The model behind each feature. */
export const AI_MODEL_FOR: Record<AiFeature, string> = {
  // The owner's assistant and the parents' bot act on the school's data: the strong model.
  copilot: 'claude-opus-5-5',
  parent_bot: 'claude-opus-5-5',
  // Notes the owner reads every morning: the balanced model.
  insights: 'claude-sonnet-5-5',
  // Sorting an inbound message and naming a spreadsheet column: the small model.
  triage: 'claude-haiku-5-5',
  import_columns: 'claude-haiku-5-5',
  // Reading a GHL contact's last WhatsApp messages to sort it (customer, lead, past) and note its children.
  import_contacts: 'claude-haiku-5-5',
  // Reading every sheet of an upload (headers and digit-masked samples) to tell what each holds: the balanced model.
  import_sheets: 'claude-sonnet-5-5',
  // The WhatsApp scan at setup: reading many chats for children and answers (small), then merging the answers (balanced).
  whatsapp_scan: 'claude-haiku-5-5',
  whatsapp_faq: 'claude-sonnet-5-5',
};

/**
 * How strong a model the owner wants behind the work that talks: the bot (families, leads, divers) and her own
 * assistant. A stronger level answers better and uses the month's allowance faster. Sorting messages, the morning
 * notes and naming import columns keep their own model whatever the level.
 */
export const AI_LEVELS = ['frugal', 'balanced', 'smart'] as const;
export const AiLevel = z.enum(AI_LEVELS);
export type AiLevel = z.infer<typeof AiLevel>;
export const AI_DEFAULT_LEVEL: AiLevel = 'balanced';

/** The features the owner's level decides. */
export const AI_LEVELED_FEATURES = [
  'copilot',
  'parent_bot',
] as const satisfies readonly AiFeature[];

export const AI_LEVEL_MODEL: Record<AiLevel, string> = {
  frugal: 'claude-haiku-5-5',
  balanced: 'claude-sonnet-5-5',
  smart: 'claude-opus-5-5',
};

/**
 * What one piece of leveled work takes from the monthly allowance, in tenths of an AI action, per feature and level.
 * The plans' allowances were sized for a bot answer on the strong model, so that stays a whole action and the cheaper
 * levels stretch the same allowance. A question to the owner's assistant reads more and runs several turns: it costs
 * about three bot answers (cost check 2026-12-23, docs/saas/DECISIONS.md), so it takes three times as much, and no
 * action costs the platform more than the plans were priced for, whatever the mix.
 */
export const AI_FEATURE_LEVEL_TENTHS: Record<
  (typeof AI_LEVELED_FEATURES)[number],
  Record<AiLevel, number>
> = {
  parent_bot: { frugal: 1, balanced: 5, smart: 10 },
  copilot: { frugal: 3, balanced: 15, smart: 30 },
};

/** A bot answer's tenths per level (what the owner's level card shows). */
export const AI_LEVEL_TENTHS: Record<AiLevel, number> = AI_FEATURE_LEVEL_TENTHS.parent_bot;

const isLeveled = (f: AiFeature): f is (typeof AI_LEVELED_FEATURES)[number] =>
  (AI_LEVELED_FEATURES as readonly AiFeature[]).includes(f);

/** The model a feature runs on at the owner's level. */
export function aiModelFor(feature: AiFeature, level: AiLevel): string {
  return isLeveled(feature) ? AI_LEVEL_MODEL[level] : AI_MODEL_FOR[feature];
}

/**
 * Tenths of an AI action for one recorded piece of work. Work outside the leveled features counts as a whole action;
 * leveled work on a model the levels do not know (or several models in one piece of work) counts as on the strong one.
 */
export function aiActionTenths(feature: AiFeature, model: string): number {
  if (!isLeveled(feature)) return 10;
  const level = AI_LEVELS.find((l) => AI_LEVEL_MODEL[l] === model) ?? 'smart';
  return AI_FEATURE_LEVEL_TENTHS[feature][level];
}

/**
 * USD per million tokens, from Anthropic's pricing page (checked 2026-12-23). Cache writes are the 5-minute rate,
 * 1.25 × input (the only TTL the adapters ask for). A model not listed is priced as the most expensive one, so a new
 * model never goes uncounted.
 */
export const CLAUDE_PRICES: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const FALLBACK_PRICE = CLAUDE_PRICES['claude-opus-5-5'] as (typeof CLAUDE_PRICES)[string];

/**
 * Models priced by prompt length: a call whose prompt (input, cache reads and cache writes together) is over
 * `overTokens` pays the `long` prices for all of it.
 */
export const CLAUDE_LONG_PROMPT_PRICES: Record<
  string,
  { overTokens: number; long: (typeof CLAUDE_PRICES)[string] }
> = {
  'claude-haiku-5-5': {
    overTokens: 100_000,
    long: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
};

/** What one call to Claude used, as the API reports it. */
export interface ClaudeUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** A call's cost in millionths of a dollar, rounded up. */
export function aiCostMicros(u: ClaudeUsage): number {
  const prompt = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
  const tier = CLAUDE_LONG_PROMPT_PRICES[u.model];
  const p =
    tier && prompt > tier.overTokens ? tier.long : (CLAUDE_PRICES[u.model] ?? FALLBACK_PRICE);
  // USD per million tokens × tokens = micro-dollars.
  return Math.ceil(
    p.input * u.inputTokens +
      p.output * u.outputTokens +
      p.cacheRead * u.cacheReadTokens +
      p.cacheWrite * u.cacheWriteTokens,
  );
}

/**
 * Where a system prompt's per-request part starts (the day, the person writing). Everything before it is the same for
 * every request of a school, so the Claude adapter caches it; what follows is sent fresh. A prompt without it is
 * cached whole.
 */
export const SYSTEM_PER_REQUEST = '\n\nThis conversation:\n';

/** Share of the monthly allowance at which the owner is told it is running out. */
export const AI_WARN_PERCENT = 80;
