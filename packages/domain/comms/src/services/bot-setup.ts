/**
 * The bot in one place (bot settings screen, `/admin/bot` and `/dive/bot`): one switch for what the bot does (off,
 * suggest, live), whom it answers (families, new customers), and what the owner still has to do before it answers real
 * customers. "Suggest" works on every WhatsApp route (Meta or GHL): the bot's answers wait on the conversations screen
 * and its actions from WhatsApp wait for the owner. Only the owner changes these settings.
 */
import { BotAudienceInput, BotModeInput, type BotMode } from '@rswim/contracts';
import { schema, sql, type Tx } from '@rswim/db';
import { DomainError, type ServiceContext } from '@rswim/domain-core';
import type { BotRules } from '../policies';
import { commsRules, savedBotSettings } from './outbound';

const { botSettings, ghlConnections } = schema;

/** How the business's WhatsApp reaches us: through GHL, the business's own number on Meta, or not yet. */
export type BotChannel = 'ghl' | 'meta' | 'none';

export interface BotSetupView {
  /** The owner saved these settings here (otherwise they come from the policy, as before this screen). */
  saved: boolean;
  /** What the switch shows. */
  mode: BotMode;
  families: boolean;
  leads: boolean;
  /** What actually happens now (the GHL bridge in shadow mode keeps the bot to suggestions). */
  rules: BotRules;
  channel: BotChannel;
  /** The GHL bridge's mode, when WhatsApp runs through GHL. */
  bridge: 'shadow' | 'live' | null;
  /** The GHL connection passed its check (going live through GHL needs it). */
  bridgeChecked: boolean;
  personalReviewedAt: Date | null;
  personalCount: number;
  knowledgeCount: number;
  /** Bot answers waiting for a person to send or drop. */
  suggestionsWaiting: number;
  /** Customers' messages waiting for a person. */
  messagesWaiting: number;
  lastInboundAt: Date | null;
}

const one = async <T>(tx: Tx, q: ReturnType<typeof sql>): Promise<T | undefined> =>
  (await tx.execute<Record<string, unknown>>(q)).rows[0] as T | undefined;

interface Counts {
  personal: number;
  knowledge: number;
  suggestions: number;
  waiting: number;
  last_in: Date | string | null;
  meta: boolean;
  ghl: boolean;
  bridge: 'shadow' | 'live' | null;
  checked: boolean;
}

export async function botSetup(tx: Tx): Promise<BotSetupView> {
  const rules = await commsRules(tx);
  const saved = await savedBotSettings(tx);
  const [row] = await tx
    .select({ personalReviewedAt: botSettings.personalReviewedAt })
    .from(botSettings);
  const counts = (await one<Counts>(
    tx,
    sql`select
          (select count(*)::int from personal_contacts) personal,
          (select count(*)::int from bot_knowledge where status = 'active') knowledge,
          (select count(*)::int from messages where status = 'suggested') suggestions,
          (select count(*)::int from inbound_messages where status in ('new', 'needs_human')) waiting,
          (select max(received_at) from inbound_messages) last_in,
          exists (select 1 from whatsapp_connections where status = 'connected') meta,
          exists (select 1 from ghl_connections where status = 'connected' and whatsapp) ghl,
          (select mode from ghl_connections where status = 'connected' and whatsapp limit 1) bridge,
          coalesce((select checked_at is not null and check_error is null from ghl_connections
                    where status = 'connected' limit 1), false) checked`,
  )) as Counts;
  return {
    saved: saved !== null,
    mode: saved?.mode ?? rules.botMode,
    families: saved?.families ?? rules.botEnabled,
    leads: saved?.leads ?? rules.leadBotEnabled,
    rules: {
      botEnabled: rules.botEnabled,
      leadBotEnabled: rules.leadBotEnabled,
      suggestOnly: rules.suggestOnly,
      mode: rules.botMode,
    },
    channel: counts.ghl ? 'ghl' : counts.meta ? 'meta' : 'none',
    bridge: counts.bridge,
    bridgeChecked: counts.checked,
    personalReviewedAt: row?.personalReviewedAt ?? null,
    personalCount: counts.personal,
    knowledgeCount: counts.knowledge,
    suggestionsWaiting: counts.suggestions,
    messagesWaiting: counts.waiting,
    lastInboundAt: counts.last_in ? new Date(counts.last_in) : null,
  };
}

async function requireOwner(tx: Tx) {
  const r = await one<{ ok: boolean }>(tx, sql`select app.is_owner() ok`);
  if (!r?.ok) throw new DomainError('botSetup.errors.ownerOnly');
}

/** Writes the owner's settings, starting from what the screen showed when there was no row yet. */
async function save(
  tx: Tx,
  ctx: ServiceContext,
  patch: Partial<{ mode: BotMode; families: boolean; leads: boolean; personalReviewedAt: Date }>,
) {
  const current = await botSetup(tx);
  const values = {
    organizationId: ctx.orgId,
    mode: patch.mode ?? current.mode,
    families: patch.families ?? current.families,
    leads: patch.leads ?? current.leads,
    personalReviewedAt: patch.personalReviewedAt ?? current.personalReviewedAt,
    updatedBy: ctx.userId,
  };
  await tx
    .insert(botSettings)
    .values(values)
    .onConflictDoUpdate({
      target: botSettings.organizationId,
      set: {
        mode: values.mode,
        families: values.families,
        leads: values.leads,
        personalReviewedAt: values.personalReviewedAt,
        updatedBy: values.updatedBy,
      },
    });
  return current;
}

/**
 * Off, suggest or live. Turning the bot on with nobody to answer answers families; through GHL the bridge follows
 * (suggest = shadow), and going live through GHL needs a passed connection check.
 */
export async function setBotMode(tx: Tx, ctx: ServiceContext, raw: BotModeInput) {
  const { mode } = BotModeInput.parse(raw);
  await requireOwner(tx);
  const current = await botSetup(tx);
  if (mode === 'live' && current.channel === 'ghl' && !current.bridgeChecked)
    throw new DomainError('ghlBridge.errors.checkFirst');
  const nobody = !current.families && !current.leads;
  await save(tx, ctx, { mode, ...(mode !== 'off' && nobody ? { families: true } : {}) });
  if (current.channel === 'ghl') {
    const bridge = mode === 'live' ? 'live' : 'shadow';
    if (bridge !== current.bridge)
      await tx.execute(
        sql`update ${ghlConnections} set mode = ${bridge}, foreign_replies = 0, last_foreign_at = null
            where status = 'connected' and whatsapp`,
      );
  }
}

/** Whom the bot answers. New customers only after the owner went over her personal contacts. */
export async function setBotAudience(tx: Tx, ctx: ServiceContext, raw: BotAudienceInput) {
  const { families, leads } = BotAudienceInput.parse(raw);
  await requireOwner(tx);
  const current = await botSetup(tx);
  if (leads && !current.leads && !current.personalReviewedAt)
    throw new DomainError('botSetup.errors.personalFirst');
  await save(tx, ctx, { families, leads });
}

/** The owner went over her personal contacts (friends and family the bot must never answer). */
export async function markPersonalReviewed(tx: Tx, ctx: ServiceContext) {
  await requireOwner(tx);
  await save(tx, ctx, { personalReviewedAt: new Date() });
}

/**
 * The GHL page's own shadow/live buttons keep the bot's switch in step (a saved "off" stays off). Called by the
 * bridge's services after they change the mode.
 */
export async function followBridgeMode(tx: Tx, bridge: 'shadow' | 'live') {
  await tx.execute(
    sql`update ${botSettings} set mode = ${bridge === 'live' ? 'live' : 'suggest'} where mode <> 'off'`,
  );
}
