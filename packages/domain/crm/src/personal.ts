/**
 * The owner's personal contacts (2026-11-29): friends and family who write to the business's WhatsApp number. A number
 * on this list is not the business's: its messages are not stored, open no lead and get no bot answer (the inbox's
 * intake asks `isPersonalContact` first), unless the number is on file as a family, staff member or diver. The owner
 * adds a number by hand or from a conversation; the smart import from GHL adds the contacts she sorted as "not relevant".
 */
import { z } from 'zod';
import { optionalText, toE164IL } from '@rswim/contracts';
import { and, asc, eq, inArray, notInArray, schema, type Tx } from '@rswim/db';
import { DomainError, type ServiceContext } from '@rswim/domain-core';

const { personalContacts, leads, inboundMessages } = schema;

/** A lead that got this far is the business's, not a personal contact's: marking the number personal keeps it. */
const KEPT_LEAD_STAGES = ['trial_booked', 'joined'];

const Phone = z
  .string()
  .trim()
  .min(1, 'common.errors.required')
  .transform((v, c) => {
    const e164 = v.startsWith('+') && /^\+\d{8,15}$/.test(v) ? v : toE164IL(v);
    if (!e164) {
      c.addIssue({ code: 'custom', message: 'common.errors.invalidPhone' });
      return z.NEVER;
    }
    return e164;
  });

export const PersonalContactInput = z.object({ phone: Phone, name: optionalText(80) });
export const PersonalContactRemove = z.object({ phone: Phone });

/** Whether a number is one of the owner's personal contacts. */
export async function isPersonalContact(tx: Tx, phoneE164: string | null): Promise<boolean> {
  if (!phoneE164) return false;
  const [row] = await tx
    .select({ id: personalContacts.id })
    .from(personalContacts)
    .where(eq(personalContacts.phoneE164, phoneE164));
  return row !== undefined;
}

export async function listPersonalContacts(tx: Tx) {
  return tx
    .select({
      phone: personalContacts.phoneE164,
      name: personalContacts.name,
      fromImport: personalContacts.importRunId,
      createdAt: personalContacts.createdAt,
    })
    .from(personalContacts)
    .orderBy(asc(personalContacts.name), asc(personalContacts.phoneE164));
}

/**
 * Takes numbers off the business's lists: the lead they opened goes (unless it already booked a trial or joined) and
 * their waiting messages leave the inbox.
 */
async function clearBusinessTraces(tx: Tx, phones: string[]) {
  if (!phones.length) return;
  await tx
    .delete(leads)
    .where(and(inArray(leads.phoneE164, phones), notInArray(leads.stage, KEPT_LEAD_STAGES)));
  await tx
    .update(inboundMessages)
    .set({ status: 'dismissed' })
    .where(
      and(
        inArray(inboundMessages.fromPhoneE164, phones),
        inArray(inboundMessages.status, ['new', 'needs_human']),
      ),
    );
}

/** "Personal, don't answer": the number joins the list. Adding it twice changes nothing. */
export async function addPersonalContact(
  tx: Tx,
  ctx: ServiceContext,
  raw: z.input<typeof PersonalContactInput>,
) {
  const parsed = PersonalContactInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError(parsed.error.issues[0]?.message ?? 'common.errors.invalid');
  const { phone, name } = parsed.data;
  await tx
    .insert(personalContacts)
    .values({ organizationId: ctx.orgId, phoneE164: phone, name, addedBy: ctx.userId })
    .onConflictDoNothing();
  await clearBusinessTraces(tx, [phone]);
  return { phone };
}

/** The number is the business's again: its next message opens a lead and the bots may answer. */
export async function removePersonalContact(tx: Tx, raw: z.input<typeof PersonalContactRemove>) {
  const parsed = PersonalContactRemove.safeParse(raw);
  if (!parsed.success)
    throw new DomainError(parsed.error.issues[0]?.message ?? 'common.errors.invalid');
  await tx.delete(personalContacts).where(eq(personalContacts.phoneE164, parsed.data.phone));
}

/**
 * The contacts a smart import sorted as "not relevant" join the list, tagged with the import so that taking it back
 * takes them out too. Numbers already on the list keep their row. Returns how many were added.
 */
export async function addImportedPersonalContacts(
  tx: Tx,
  ctx: ServiceContext,
  importRunId: string,
  people: readonly { phone: string; name: string | null }[],
): Promise<number> {
  if (!people.length) return 0;
  const added = await tx
    .insert(personalContacts)
    .values(
      people.map((p) => ({
        organizationId: ctx.orgId,
        phoneE164: p.phone,
        name: p.name,
        importRunId,
        addedBy: ctx.userId,
      })),
    )
    .onConflictDoNothing()
    .returning({ phone: personalContacts.phoneE164 });
  await clearBusinessTraces(
    tx,
    added.map((a) => a.phone),
  );
  return added.length;
}

/** Taking an import back: the personal contacts it added leave the list. */
export async function removeImportedPersonalContacts(tx: Tx, importRunId: string) {
  const gone = await tx
    .delete(personalContacts)
    .where(eq(personalContacts.importRunId, importRunId))
    .returning({ id: personalContacts.id });
  return gone.length;
}
