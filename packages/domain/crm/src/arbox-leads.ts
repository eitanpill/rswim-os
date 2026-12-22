/**
 * Bringing Arbox's open leads onto the leads board (one-click import, stage 3). Runs in the owner's own request with
 * the rows the web app read from Arbox; nothing is written to Arbox. Asking again adds only what is new: a phone that
 * is already a lead, a family, a staff member, a diver or a personal contact is left as it is.
 */
import { sql, type Tx } from '@rswim/db';
import type { ServiceContext } from '@rswim/domain-core';
import { arboxLeadsOf, type ArboxLeadRow } from './arbox-lead-policies';
import { isPersonalContact } from './personal';

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

export interface ArboxLeadsResult {
  /** New leads on the board. */
  added: number;
  /** Already here: a lead, a customer or a staff member with the same phone. */
  known: number;
  /** Personal contacts, and leads with no phone (nothing to reach them by). */
  skipped: number;
}

export async function bringArboxLeads(
  tx: Tx,
  ctx: ServiceContext,
  raw: readonly ArboxLeadRow[],
): Promise<ArboxLeadsResult> {
  const result: ArboxLeadsResult = { added: 0, known: 0, skipped: 0 };
  for (const lead of arboxLeadsOf(raw)) {
    const phone = lead.phoneE164;
    if (!phone || (await isPersonalContact(tx, phone))) {
      result.skipped += 1;
      continue;
    }
    const [on] = await rows<{ known: boolean }>(
      tx,
      sql`select exists (select 1 from leads where phone_e164 = ${phone})
              or exists (select 1 from guardians where phone_e164 = ${phone})
              or exists (select 1 from staff_members where phone_e164 = ${phone})
              or exists (select 1 from dive_divers where phone_e164 = ${phone}) known`,
    );
    if (on?.known) {
      result.known += 1;
      continue;
    }
    const added = await rows<{ id: string }>(
      tx,
      sql`insert into leads (organization_id, name, phone_e164, source, stage, note)
          values (${ctx.orgId}, ${lead.name}, ${phone}, 'arbox', ${lead.stage}, ${lead.note})
          on conflict (organization_id, phone_e164) where phone_e164 is not null do nothing
          returning id`,
    );
    if (added.length) result.added += 1;
    else result.known += 1;
  }
  return result;
}
