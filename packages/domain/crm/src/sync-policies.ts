/**
 * The ongoing sync from a business's own GHL sub-account (feature A4), the pure part: what a contact GHL changed is to
 * the business (a person on file to update or link, a lead to fill in, a new lead, or someone to leave alone), when a
 * lead follows its GHL pipeline stage, where the sync's cursor goes next, and which WhatsApp conversations the
 * catch-up reads because GHL's workflow did not report them. Nothing is ever deleted, and nothing goes to GHL here.
 */
import type { LeadStage } from '@rswim/contracts';
import type { GhlConversationRef, GhlOpportunity } from '@rswim/integrations';
import type { NormalisedContact } from './policies';
import { leadStageOf, oppIsCustomer } from './smart-policies';

/** What is on file for one GHL contact, looked up by its GHL id, phone and email. */
export interface SyncMatches {
  /** The guardian (swim) linked to this GHL contact. */
  personByGhl: string | null;
  /** A guardian with the contact's phone or email, and the GHL contact it is linked to (if any). */
  personByContact: { id: string; ghlContactId: string | null } | null;
  /** The lead linked to this GHL contact, else the lead with its phone. */
  lead: { id: string; ghlContactId: string | null; name: string | null } | null;
  /** The number is a freediving club's diver, or a staff member: neither is a lead. */
  diver: boolean;
  staff: boolean;
  /** The owner's personal contact: the business never keeps it. */
  personal: boolean;
}

export type SyncAction =
  | { kind: 'update_person'; guardianId: string }
  | { kind: 'link_person'; guardianId: string }
  | { kind: 'fill_lead'; leadId: string; link: boolean; name: string | null }
  | { kind: 'new_lead' }
  | {
      kind: 'skip';
      reason: 'no_contact' | 'personal' | 'diver' | 'staff' | 'linked_elsewhere' | 'nothing_new';
    };

const fullName = (c: NormalisedContact) => [c.firstName, c.lastName].filter(Boolean).join(' ');

/** What the sync does with one contact GHL changed, strongest match first. */
export function syncAction(c: NormalisedContact, m: SyncMatches): SyncAction {
  if (m.personByGhl) return { kind: 'update_person', guardianId: m.personByGhl };
  if (!c.phoneE164 && !c.email) return { kind: 'skip', reason: 'no_contact' };
  if (m.personByContact)
    return m.personByContact.ghlContactId
      ? { kind: 'skip', reason: 'linked_elsewhere' }
      : { kind: 'link_person', guardianId: m.personByContact.id };
  if (m.personal) return { kind: 'skip', reason: 'personal' };
  if (m.staff) return { kind: 'skip', reason: 'staff' };
  if (m.diver) return { kind: 'skip', reason: 'diver' };
  if (m.lead) {
    const link = m.lead.ghlContactId === null;
    const name = m.lead.name ? null : fullName(c) || null;
    return link || name
      ? { kind: 'fill_lead', leadId: m.lead.id, link, name }
      : { kind: 'skip', reason: 'nothing_new' };
  }
  return { kind: 'new_lead' };
}

/** Where a contact sits in GHL's pipelines, as one comparable text ("pipeline / stage / status"), or null. */
export function ghlPlaceOf(opp: GhlOpportunity | null | undefined): string | null {
  return opp ? `${opp.pipeline} / ${opp.stage} / ${opp.status}` : null;
}

/** A new lead's stage from its opportunity (a contact GHL already counts as a customer is talked to first). */
export function newLeadStage(opp: GhlOpportunity | null | undefined): LeadStage {
  if (!opp) return 'new';
  return oppIsCustomer(opp) ? 'talking' : leadStageOf(opp);
}

/**
 * Whether a linked lead follows GHL: only when its place in GHL changed since the last look (so the office's own move
 * here is not undone by a stage that stayed put), never the first look (it only notes the place), never a lead that
 * joined, and never to "joined" (that happens here, when the family or diver is opened). Answers the stage to move to
 * (null to stay) and the place to remember.
 */
export function syncedLeadStage(
  lead: { stage: LeadStage; ghlStage: string | null },
  opp: GhlOpportunity | null | undefined,
): { stage: LeadStage | null; seen: string | null } {
  const seen = ghlPlaceOf(opp);
  if (!opp || seen === null || seen === lead.ghlStage) return { stage: null, seen: lead.ghlStage };
  if (lead.ghlStage === null || lead.stage === 'joined' || oppIsCustomer(opp))
    return { stage: null, seen };
  const stage = leadStageOf(opp);
  return { stage: stage === lead.stage ? null : stage, seen };
}

/** The sync's next cursor: the newest change it read, or where it was when GHL had nothing new. */
export function nextSyncCursor(since: Date, changedAt: readonly (Date | null)[]): Date {
  let out = since;
  for (const at of changedAt) if (at && at > out) out = at;
  return out;
}

/**
 * The WhatsApp catch-up: of the conversations GHL lists (newest first), those whose last message came from the person
 * after the last look, to be read like a message GHL's workflow reported (reading twice brings nothing twice). The
 * first look only notes the moment: what came before stays with the smart import and the workflow.
 */
export function chatCatchUp(
  convs: readonly GhlConversationRef[],
  checkedAt: Date | null,
  now: Date,
): { pull: GhlConversationRef[]; checkedAt: Date } {
  if (!checkedAt) return { pull: [], checkedAt: now };
  const pull = convs.filter(
    (c) => c.lastInbound !== false && c.lastMessageAt != null && c.lastMessageAt > checkedAt,
  );
  return {
    pull,
    checkedAt: nextSyncCursor(
      checkedAt,
      pull.map((c) => c.lastMessageAt as Date),
    ),
  };
}
