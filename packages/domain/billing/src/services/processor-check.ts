/**
 * Old customers of a school that brought in its processor's list of standing orders may still pay by one the list did
 * not name (it was not on the list, or its row matched no family). Until the office checks them they are asked for no
 * money (`households.processor_check = 'pending'`, route `office`); a school that never brought in such a list checks
 * nobody, and families who join later are new customers with nothing to check.
 */
import { z } from 'zod';
import { IMPORTED_MANDATE_PROVIDER } from '@rswim/contracts';
import { sql, type Tx } from '@rswim/db';
import { recordAudit, type ServiceContext } from '@rswim/domain-core';

/** Families waiting for the office to check for an old standing order at the processor. */
export async function familiesToCheck(tx: Tx) {
  const r = await tx.execute<{ id: string; name: string }>(
    sql`select h.id, h.display_name as name from households h
        where h.processor_check = 'pending'
          and not exists (select 1 from standing_orders o where o.household_id = h.id
                            and o.status in ('active', 'failing'))
        order by h.display_name`,
  );
  return r.rows;
}

/**
 * Marks families to check once the school brings in its processor's list: `all` its families with no standing order
 * of any kind from that list and none live of ours (when the list is saved), or the given families (old customers
 * brought in later by an import, only when the school has such a list).
 */
export async function flagFamiliesToCheck(tx: Tx, which: 'all' | readonly string[]) {
  if (which !== 'all' && which.length === 0) return 0;
  const only =
    which === 'all'
      ? sql``
      : sql`and h.id in (select jsonb_array_elements_text(${JSON.stringify(which)}::jsonb)::uuid)`;
  const r = await tx.execute<{ id: string }>(
    sql`update households h set processor_check = 'pending'
        where h.processor_check is null ${only}
          and exists (select 1 from standing_orders i where i.provider = ${IMPORTED_MANDATE_PROVIDER})
          and not exists (select 1 from standing_orders o where o.household_id = h.id
                            and (o.provider = ${IMPORTED_MANDATE_PROVIDER} or o.status in ('active', 'failing')))
        returning h.id`,
  );
  return r.rows.length;
}

export const CheckedInput = z.object({ householdIds: z.array(z.uuid()).min(1).max(2000) });

/** The office checked: these families have no old standing order at the processor, so they pay as anyone else. */
export async function markProcessorChecked(
  tx: Tx,
  ctx: ServiceContext,
  raw: z.input<typeof CheckedInput>,
) {
  const { householdIds } = CheckedInput.parse(raw);
  const r = await tx.execute<{ id: string }>(
    sql`update households set processor_check = 'checked'
        where processor_check = 'pending'
          and id in (select jsonb_array_elements_text(${JSON.stringify(householdIds)}::jsonb)::uuid)
        returning id`,
  );
  for (const { id } of r.rows)
    await recordAudit(tx, {
      organizationId: ctx.orgId,
      actorId: ctx.userId,
      action: 'household.processor_checked',
      subjectType: 'household',
      subjectId: id,
    });
  return r.rows.length;
}
