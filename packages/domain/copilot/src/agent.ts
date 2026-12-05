/**
 * The business brain's settings and journal (docs/AI-BRAIN.md). The owner sets how much the brain may do per kind of
 * action; every action, from any channel, is one row in copilot_actions with the level the gate applied, and the owner
 * approves, dismisses or undoes it from the "waiting for you" queue and the journal.
 */
import {
  AGENT_DEFAULT_SETTINGS,
  AGENT_PROFILE_LEVELS,
  AI_DEFAULT_LEVEL,
  AiLevel,
  AgentSettingsInput,
  toE164IL,
  type AgentActionKind,
  type AgentProfile,
  type AgentSource,
  type AutonomyLevel,
  type CopilotActionStatus,
  type DismissReason,
} from '@rswim/contracts';
import { and, desc, eq, inArray, schema, sql, type Tx } from '@rswim/db';
import { DomainError, type ServiceContext } from '@rswim/domain-core';
import {
  agentGate,
  effectiveLevels,
  levelsWithinCeiling,
  matchingProfile,
  type AgentSettingsView,
  type GateDecision,
} from './agent-policies';
import type { Explanation } from './policies';

const { agentSettings, copilotActions } = schema;

// ─── Settings ───────────────────────────────────────────────────────────────

export interface AgentSettingsState extends AgentSettingsView {
  /** Each kind's level after the profile and the ceilings. */
  effective: Record<AgentActionKind, AutonomyLevel>;
  /** The profile the table still matches, or null once the owner changed a row. */
  matches: AgentProfile | null;
  /** The owner's WhatsApp for approvals, or null (approvals only on the screen). */
  approvalPhoneE164: string | null;
  /** Whether that number gets the evening summary. */
  eveningSummary: boolean;
}

/** The school's settings, or the careful defaults when the owner never saved any. */
export async function getAgentSettings(tx: Tx): Promise<AgentSettingsState> {
  const [row] = await tx.select().from(agentSettings).limit(1);
  const view: AgentSettingsView = row
    ? {
        profile: row.profile as AgentProfile,
        levels: row.levels as AgentSettingsView['levels'],
        maxAutoPerDay: row.maxAutoPerDay,
        maxAutoPaymentAgorot: row.maxAutoPaymentAgorot,
        paused: row.paused,
      }
    : { ...AGENT_DEFAULT_SETTINGS, levels: {} };
  return {
    ...view,
    effective: effectiveLevels(view),
    matches: matchingProfile(view),
    approvalPhoneE164: row?.approvalPhoneE164 ?? null,
    eveningSummary: row?.eveningSummary ?? true,
  };
}

async function upsert(
  tx: Tx,
  ctx: ServiceContext,
  values: Partial<typeof agentSettings.$inferInsert>,
) {
  await tx
    .insert(agentSettings)
    .values({ organizationId: ctx.orgId, ...values, updatedBy: ctx.userId })
    .onConflictDoUpdate({
      target: agentSettings.organizationId,
      set: { ...values, updatedBy: ctx.userId },
    });
}

/** How strong a model answers for the business; the default until the owner picks one. */
export async function aiLevel(tx: Tx): Promise<AiLevel> {
  const [row] = await tx.select({ level: agentSettings.aiLevel }).from(agentSettings).limit(1);
  return AiLevel.catch(AI_DEFAULT_LEVEL).parse(row?.level);
}

/** The owner picks how strong a model answers for the business (the bot and her assistant). */
export async function setAiLevel(tx: Tx, ctx: ServiceContext, level: AiLevel) {
  await upsert(tx, ctx, { aiLevel: AiLevel.parse(level) });
}

/** Saves the whole table. A level above a kind's ceiling is refused. */
export async function saveAgentSettings(tx: Tx, ctx: ServiceContext, raw: AgentSettingsInput) {
  const input = AgentSettingsInput.parse(raw);
  const within = levelsWithinCeiling(input.levels);
  if (!within.ok) throw new DomainError('agent.errors.aboveCeiling', { kind: within.kind ?? '' });
  await upsert(tx, ctx, {
    profile: input.profile,
    levels: input.levels,
    maxAutoPerDay: input.maxAutoPerDay,
    maxAutoPaymentAgorot: input.maxAutoPaymentAgorot,
    paused: input.paused,
  });
}

/** Picks a ready-made profile: every row takes its level, the caps stay. */
export async function applyAgentProfile(tx: Tx, ctx: ServiceContext, profile: AgentProfile) {
  await upsert(tx, ctx, { profile, levels: AGENT_PROFILE_LEVELS[profile] });
}

/** The stop switch: while paused nothing runs on its own; everything waits for the owner. */
export async function setAgentPaused(tx: Tx, ctx: ServiceContext, paused: boolean) {
  await upsert(tx, ctx, { paused });
}

/**
 * The owner's WhatsApp number for approvals: an action that waits is sent there, and "כן 12" / "לא 12" from that number
 * decides it, and the evening summary goes there unless turned off. Empty turns WhatsApp approvals off.
 */
export async function setApprovalPhone(
  tx: Tx,
  ctx: ServiceContext,
  raw: string | null,
  eveningSummary = true,
) {
  const text = (raw ?? '').trim();
  const phone = text ? toE164IL(text) : null;
  if (text && !phone) throw new DomainError('agent.errors.phone');
  await upsert(tx, ctx, { approvalPhoneE164: phone, eveningSummary });
}

// ─── The gate ───────────────────────────────────────────────────────────────

/** Actions that ran without a person's tap today (Asia/Jerusalem), counted against the daily cap. */
export async function ranAloneToday(tx: Tx): Promise<number> {
  const r = await tx.execute<{ n: number }>(
    sql`select count(*)::int n from copilot_actions
        where ran_alone and (decided_at at time zone 'Asia/Jerusalem')::date = app.today()`,
  );
  return (r.rows[0] as { n: number }).n;
}

/** Where one action goes under this school's settings, and the level it was judged at. */
export async function gateFor(
  tx: Tx,
  kind: AgentActionKind,
  amountAgorot: number | null,
): Promise<{ level: AutonomyLevel; decision: GateDecision }> {
  const s = await getAgentSettings(tx);
  const level = s.effective[kind];
  const decision = agentGate({
    level,
    paused: s.paused,
    ranAloneToday: level === 'auto' ? await ranAloneToday(tx) : 0,
    maxAutoPerDay: s.maxAutoPerDay,
    amountAgorot,
    maxAutoPaymentAgorot: s.maxAutoPaymentAgorot,
  });
  return { level, decision };
}

// ─── The journal ────────────────────────────────────────────────────────────

export interface AgentActionRow {
  id: string;
  /** The number the owner answers on WhatsApp. */
  ref: number | null;
  kind: AgentActionKind;
  source: AgentSource;
  autonomy: AutonomyLevel | null;
  ranAlone: boolean;
  summary: Explanation;
  status: CopilotActionStatus;
  result: unknown;
  errorCode: string | null;
  /** The words that asked for it: the owner's in the chat, or the family's WhatsApp message. */
  prompt: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  undoneAt: Date | null;
  /** Why the owner dropped it, when she said. */
  dismissReason: DismissReason | null;
}

/** Newest first; `statuses` narrows to e.g. the proposals waiting for the owner. */
export async function listAgentActions(
  tx: Tx,
  opts: { statuses?: CopilotActionStatus[]; limit?: number } = {},
): Promise<AgentActionRow[]> {
  const rows = await tx
    .select({
      a: copilotActions,
      prompt: schema.copilotRequests.prompt,
      message: schema.inboundMessages.body,
    })
    .from(copilotActions)
    .leftJoin(
      schema.copilotRequests,
      and(
        eq(schema.copilotRequests.organizationId, copilotActions.organizationId),
        eq(schema.copilotRequests.id, copilotActions.requestId),
      ),
    )
    .leftJoin(
      schema.inboundMessages,
      and(
        eq(schema.inboundMessages.organizationId, copilotActions.organizationId),
        eq(schema.inboundMessages.id, copilotActions.inboundMessageId),
      ),
    )
    .where(opts.statuses?.length ? inArray(copilotActions.status, opts.statuses) : undefined)
    .orderBy(desc(copilotActions.createdAt))
    .limit(opts.limit ?? 100);
  return rows.map(({ a, prompt, message }) => ({
    id: a.id,
    ref: a.ref,
    kind: a.kind as AgentActionKind,
    source: a.source as AgentSource,
    autonomy: a.autonomy as AutonomyLevel | null,
    ranAlone: a.ranAlone,
    summary: a.summary as Explanation,
    status: a.status as CopilotActionStatus,
    result: a.result,
    errorCode: a.errorCode,
    prompt: prompt ?? message,
    createdAt: a.createdAt,
    decidedAt: a.decidedAt,
    undoneAt: a.undoneAt,
    dismissReason: a.dismissReason as DismissReason | null,
  }));
}

/** How many proposals wait for the owner (the home page's badge). */
export async function waitingActionsCount(tx: Tx): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(copilotActions)
    .where(eq(copilotActions.status, 'proposed'));
  return r?.n ?? 0;
}

/** Whether the signed-in user is the school's owner: the brain's settings and journal are theirs alone. */
export async function isAgentOwner(tx: Tx): Promise<boolean> {
  const r = await tx.execute<{ owner: boolean }>(sql`select app.is_owner() owner`);
  return (r.rows[0] as { owner: boolean } | undefined)?.owner === true;
}

/** One action a module asked for (the smart import's questions and follow-ups), with what it was asked with. */
export interface ModuleActionRow {
  id: string;
  ref: number | null;
  kind: AgentActionKind;
  status: CopilotActionStatus;
  params: Record<string, unknown>;
  summary: Explanation;
  /** What it returned when it ran. */
  result: unknown;
  errorCode: string | null;
}

/** The actions of these kinds whose params hold `match` (e.g. one import's questions), oldest first. */
export async function actionsAbout(
  tx: Tx,
  kinds: readonly AgentActionKind[],
  match: Record<string, string>,
): Promise<ModuleActionRow[]> {
  const rows = await tx
    .select()
    .from(copilotActions)
    .where(
      and(
        inArray(copilotActions.kind, [...kinds]),
        sql`${copilotActions.params} @> ${JSON.stringify(match)}::jsonb`,
      ),
    )
    .orderBy(copilotActions.createdAt);
  return rows.map((a) => ({
    id: a.id,
    ref: a.ref,
    kind: a.kind as AgentActionKind,
    status: a.status as CopilotActionStatus,
    params: a.params as Record<string, unknown>,
    summary: a.summary as Explanation,
    result: a.result,
    errorCode: a.errorCode,
  }));
}

/**
 * Closes proposals nobody answered once they no longer can be (an import that was saved or dropped): they stay in
 * the journal as failed with `code`, and "כן N" on them is refused as already decided.
 */
export async function closeProposals(tx: Tx, ids: readonly string[], code: string) {
  if (ids.length === 0) return;
  await tx
    .update(copilotActions)
    .set({ status: 'failed', errorCode: code, decidedAt: new Date() })
    .where(and(inArray(copilotActions.id, [...ids]), eq(copilotActions.status, 'proposed')));
}
