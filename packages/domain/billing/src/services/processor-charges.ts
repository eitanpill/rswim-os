/**
 * Charges the processor makes by itself on a family's old standing order (one brought in from its own list, provider
 * `imported`). They reach us from the processor's monthly report or its notice on each charge, once the processor says
 * which it offers; both come through `recordProcessorCharge`, which places a charge on a family only when it matches
 * (`matchProcessorCharge`): the standing order's reference, else the one family with that phone, and the standing
 * order's own sum. A charge recorded once is never recorded again (the processor's transaction id). Whatever does not
 * match comes back for the office and changes nothing.
 */
import { z } from 'zod';
import { IMPORTED_MANDATE_PROVIDER, requiredDate } from '@rswim/contracts';
import { schema, sql, type Tx } from '@rswim/db';
import type { ServiceContext } from '@rswim/domain-core';
import { matchProcessorCharge, type ChargeMatch, type ProcessorMandateFact } from '../policies';
import { settlePayment } from './payments';
import { positiveAgorot } from './shared';

const { payments } = schema;

export const ProcessorChargeInput = z.object({
  /** Where it came from: the processor's monthly report, or its notice on the charge. */
  source: z.enum(['report', 'notice']),
  /** The processor's id of the transaction: a charge is recorded once. */
  externalId: z.string().trim().min(1).max(200),
  amountAgorot: positiveAgorot(),
  paidOn: requiredDate(),
  reference: z.string().trim().max(200).nullish(),
  phoneE164: z
    .string()
    .regex(/^\+\d{8,15}$/)
    .nullish(),
});
export type ProcessorChargeInput = z.input<typeof ProcessorChargeInput>;

export type ProcessorChargeResult =
  | { verdict: 'recorded'; paymentId: string; householdId: string; match: ChargeMatch }
  | { verdict: 'duplicate'; householdId: string; match: ChargeMatch }
  | { verdict: 'office'; match: ChargeMatch };

/** The standing orders the processor charges by itself, each with its family's phones. */
export async function processorMandates(tx: Tx): Promise<ProcessorMandateFact[]> {
  const r = await tx.execute<{
    id: string;
    household_id: string;
    mandate_id: string;
    amount_agorot: number | null;
    phones: string[] | null;
  }>(
    sql`select o.id, o.household_id, o.mandate_id, o.amount_agorot,
               array(select g.phone_e164 from guardians g
                     where g.household_id = o.household_id and g.phone_e164 is not null) as phones
        from standing_orders o
        where o.provider = ${IMPORTED_MANDATE_PROVIDER} and o.status = 'active'`,
  );
  return r.rows.map((m) => ({
    id: m.id,
    householdId: m.household_id,
    mandateId: m.mandate_id,
    amountAgorot: m.amount_agorot,
    phones: m.phones ?? [],
  }));
}

/** Records one charge the processor made by itself on a family's old standing order, when it matches one. */
export async function recordProcessorCharge(
  tx: Tx,
  ctx: ServiceContext,
  raw: ProcessorChargeInput,
): Promise<ProcessorChargeResult> {
  const input = ProcessorChargeInput.parse(raw);
  const match = matchProcessorCharge(
    { reference: input.reference, phoneE164: input.phoneE164, amountAgorot: input.amountAgorot },
    await processorMandates(tx),
  );
  if (match.verdict !== 'matched') return { verdict: 'office', match };
  const [row] = await tx
    .insert(payments)
    .values({
      organizationId: ctx.orgId,
      householdId: match.householdId,
      kind: 'payment',
      method: 'standing_order',
      source: 'provider',
      provider: IMPORTED_MANDATE_PROVIDER,
      status: 'pending',
      amountAgorot: input.amountAgorot,
      standingOrderId: match.standingOrderId,
      externalId: input.externalId,
      note: input.source === 'report' ? 'processor_report' : 'processor_notice',
      recordedBy: ctx.userId,
      idempotencyKey: `processor:${input.externalId}`,
    })
    .onConflictDoNothing()
    .returning({ id: payments.id });
  if (!row) return { verdict: 'duplicate', householdId: match.householdId, match };
  await settlePayment(tx, ctx, row.id, { paidOn: input.paidOn, externalId: input.externalId });
  return { verdict: 'recorded', paymentId: row.id, householdId: match.householdId, match };
}
