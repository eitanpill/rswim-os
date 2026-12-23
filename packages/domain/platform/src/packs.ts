/**
 * More questions for the owner's assistant (Pit 2026-12-23: 100 questions for ₪49, on the next monthly invoice). A
 * plan offers a pack (`plans.copilot_pack_*`); the owner buys it on the assistant's screen; it raises this month's
 * questions and cost ceiling (`copilotAllowance`) and the next month's invoice carries its price (`billSchool`).
 * The database fills the pack from the plan and refuses a school we do not charge by card (migration 0124).
 */
import { schema, sql, type Tx } from '@rswim/db';
import { DomainError, type ServiceContext } from '@rswim/domain-core';
import { mayBuyCopilotPack, type CopilotPackDecision } from './policies';
import { mySubscription } from './services';

const THIS_PERIOD = sql`(date_trunc('month', now() at time zone 'Asia/Jerusalem'))::date`;

/** Whether the signed-in owner may buy a pack now, and what it gives (nothing to offer when the plan has none). */
export async function copilotPackOffer(tx: Tx): Promise<CopilotPackDecision> {
  const s = await mySubscription(tx);
  const r = await tx.execute<{ owner: boolean; bought: number }>(
    sql`select app.is_owner() owner,
               (select count(*)::int from copilot_packs where period = ${THIS_PERIOD}) bought`,
  );
  const row = r.rows[0];
  const plan = s?.plan;
  return mayBuyCopilotPack({
    pack:
      plan?.copilotPackQuestions && plan.copilotPackPriceAgorot
        ? {
            questions: plan.copilotPackQuestions,
            priceAgorot: plan.copilotPackPriceAgorot,
            max: plan.copilotPackMax ?? 1,
          }
        : null,
    owner: !!row?.owner,
    status: (s?.sub.status ?? null) as never,
    cancelsOn: s?.sub.cancelsOn ?? null,
    mandateId: s?.sub.mandateId ?? null,
    manualBilling: s?.sub.extras.includes('manual_billing') ?? false,
    standingOrder: !!plan?.standingOrderUrl,
    boughtThisMonth: Number(row?.bought ?? 0),
  });
}

/**
 * The owner buys one pack: this month's questions grow at once and its price goes on next month's invoice (the
 * table's audit trigger records who bought it).
 */
export async function buyCopilotPack(
  tx: Tx,
  ctx: ServiceContext,
): Promise<{ questions: number; priceAgorot: number }> {
  const offer = await copilotPackOffer(tx);
  if (!offer.buy) throw new DomainError(`platform.errors.copilotPack.${offer.reason}`);
  if (!ctx.userId) throw new DomainError('platform.errors.copilotPack.owner');
  // The trigger fills the period, questions, cost and price from the plan; these are placeholders it replaces.
  const [pack] = await tx
    .insert(schema.copilotPacks)
    .values({
      organizationId: ctx.orgId,
      period: '2000-01-01',
      questions: offer.questions,
      priceAgorot: offer.priceAgorot,
      boughtBy: ctx.userId,
    })
    .returning();
  if (!pack) throw new DomainError('platform.errors.copilotPack.notCharged');
  return { questions: pack.questions, priceAgorot: pack.priceAgorot };
}
