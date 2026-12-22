import { describe, expect, it } from 'vitest';
import type { GhlOpportunity } from '@rswim/integrations';
import type { NormalisedContact } from '../src/policies';
import { oppIsCustomer, opportunityByContact } from '../src/smart-policies';
import {
  chatCatchUp,
  ghlPlaceOf,
  newLeadStage,
  nextSyncCursor,
  syncAction,
  syncedLeadStage,
  type SyncMatches,
} from '../src/sync-policies';

const contact = (over: Partial<NormalisedContact> = {}): NormalisedContact => ({
  ghlId: 'c-1',
  firstName: 'דנה',
  lastName: 'בדיקה',
  phoneE164: '+972500000101',
  email: null,
  tags: [],
  dateAdded: '',
  ...over,
});
const none: SyncMatches = {
  personByGhl: null,
  personByContact: null,
  lead: null,
  diver: false,
  staff: false,
  personal: false,
};
const opp = (stage: string, status = 'open', contactId = 'c-1'): GhlOpportunity => ({
  contactId,
  pipeline: 'לידים',
  stage,
  status,
});

describe('syncAction: what a contact GHL changed is to the business', () => {
  it('a contact linked to a parent updates that parent, whatever else matches', () => {
    expect(syncAction(contact({ phoneE164: null }), { ...none, personByGhl: 'g-1' })).toEqual({
      kind: 'update_person',
      guardianId: 'g-1',
    });
  });

  it('a contact with neither phone nor email is left alone', () => {
    expect(syncAction(contact({ phoneE164: null, email: null }), none)).toEqual({
      kind: 'skip',
      reason: 'no_contact',
    });
  });

  it('a parent on file with the same phone is linked, unless linked to another GHL contact', () => {
    expect(
      syncAction(contact(), { ...none, personByContact: { id: 'g-2', ghlContactId: null } }),
    ).toEqual({ kind: 'link_person', guardianId: 'g-2' });
    expect(
      syncAction(contact({ phoneE164: null, email: 'a@example.test' }), {
        ...none,
        personByContact: { id: 'g-2', ghlContactId: 'c-other' },
      }),
    ).toEqual({ kind: 'skip', reason: 'linked_elsewhere' });
  });

  it('personal contacts, staff and divers are never leads', () => {
    expect(syncAction(contact(), { ...none, personal: true, staff: true })).toEqual({
      kind: 'skip',
      reason: 'personal',
    });
    expect(syncAction(contact(), { ...none, staff: true, diver: true })).toEqual({
      kind: 'skip',
      reason: 'staff',
    });
    expect(syncAction(contact(), { ...none, diver: true })).toEqual({
      kind: 'skip',
      reason: 'diver',
    });
  });

  it('a lead on file gets the GHL contact and a name it lacked, and nothing when it has both', () => {
    expect(
      syncAction(contact(), { ...none, lead: { id: 'l-1', ghlContactId: null, name: null } }),
    ).toEqual({ kind: 'fill_lead', leadId: 'l-1', link: true, name: 'דנה בדיקה' });
    expect(
      syncAction(contact(), { ...none, lead: { id: 'l-1', ghlContactId: 'c-1', name: null } }),
    ).toEqual({ kind: 'fill_lead', leadId: 'l-1', link: false, name: 'דנה בדיקה' });
    expect(
      syncAction(contact({ firstName: '', lastName: '' }), {
        ...none,
        lead: { id: 'l-1', ghlContactId: 'c-1', name: null },
      }),
    ).toEqual({ kind: 'skip', reason: 'nothing_new' });
    expect(
      syncAction(contact(), { ...none, lead: { id: 'l-1', ghlContactId: 'c-1', name: 'דנה' } }),
    ).toEqual({ kind: 'skip', reason: 'nothing_new' });
  });

  it('anyone else becomes a new lead', () => {
    expect(syncAction(contact(), none)).toEqual({ kind: 'new_lead' });
  });
});

describe('pipeline stages', () => {
  it('a place is one comparable text, or null without an opportunity', () => {
    expect(ghlPlaceOf(opp('ניסיון'))).toBe('לידים / ניסיון / open');
    expect(ghlPlaceOf(null)).toBeNull();
    expect(ghlPlaceOf(undefined)).toBeNull();
  });

  it("a new lead's stage: new without an opportunity, talking when GHL already counts a customer", () => {
    expect(newLeadStage(undefined)).toBe('new');
    expect(newLeadStage(opp('נרשם'))).toBe('talking');
    expect(newLeadStage(opp('x', 'won'))).toBe('talking');
    expect(newLeadStage(opp('שיעור ניסיון'))).toBe('trial_booked');
  });

  it('oppIsCustomer: won, or a customer stage that is not a lost one', () => {
    expect(oppIsCustomer(opp('x', 'won'))).toBe(true);
    expect(oppIsCustomer(opp('לקוח פעיל'))).toBe(true);
    expect(oppIsCustomer(opp('לקוח לא רלוונטי'))).toBe(false);
    expect(oppIsCustomer(opp('חדש'))).toBe(false);
  });

  it('each contact keeps a won opportunity over later ones', () => {
    const map = opportunityByContact([opp('a', 'won'), opp('b'), opp('c', 'open', 'c-2')]);
    expect(map.get('c-1')?.stage).toBe('a');
    expect(map.get('c-2')?.stage).toBe('c');
  });

  it('a lead stays where it is when GHL has no opportunity or the place did not move', () => {
    expect(syncedLeadStage({ stage: 'talking', ghlStage: 'p' }, undefined)).toEqual({
      stage: null,
      seen: 'p',
    });
    const o = opp('ניסיון');
    expect(syncedLeadStage({ stage: 'talking', ghlStage: ghlPlaceOf(o) }, o)).toEqual({
      stage: null,
      seen: ghlPlaceOf(o),
    });
  });

  it('the first look, a joined lead and a customer stage only note the place', () => {
    const o = opp('ניסיון');
    expect(syncedLeadStage({ stage: 'new', ghlStage: null }, o)).toEqual({
      stage: null,
      seen: ghlPlaceOf(o),
    });
    expect(syncedLeadStage({ stage: 'joined', ghlStage: 'old' }, o).stage).toBeNull();
    expect(syncedLeadStage({ stage: 'talking', ghlStage: 'old' }, opp('x', 'won')).stage).toBe(
      null,
    );
  });

  it('a lead follows a stage that moved in GHL, and stays when it is there already', () => {
    expect(syncedLeadStage({ stage: 'talking', ghlStage: 'old' }, opp('ניסיון')).stage).toBe(
      'trial_booked',
    );
    expect(syncedLeadStage({ stage: 'talking', ghlStage: 'old' }, opp('x', 'lost')).stage).toBe(
      'lost',
    );
    expect(syncedLeadStage({ stage: 'trial_booked', ghlStage: 'old' }, opp('ניסיון'))).toEqual({
      stage: null,
      seen: 'לידים / ניסיון / open',
    });
  });
});

describe('cursors', () => {
  const t0 = new Date('2026-12-22T08:00:00Z');
  const t1 = new Date('2026-12-22T08:05:00Z');
  const t2 = new Date('2026-12-22T08:09:00Z');

  it('the sync cursor moves to the newest change read', () => {
    expect(nextSyncCursor(t0, [t1, null, t2, t0])).toEqual(t2);
    expect(nextSyncCursor(t0, [])).toEqual(t0);
  });

  it('the catch-up starts at the first look and then reads conversations the person wrote in since', () => {
    expect(chatCatchUp([{ id: 'a', contactId: 'c', lastMessageAt: t2 }], null, t1)).toEqual({
      pull: [],
      checkedAt: t1,
    });
    const convs = [
      { id: 'a', contactId: 'ca', lastMessageAt: t2, lastInbound: true },
      { id: 'b', contactId: 'cb', lastMessageAt: t2, lastInbound: false },
      { id: 'c', contactId: 'cc', lastMessageAt: t1, lastInbound: null },
      { id: 'd', contactId: 'cd', lastMessageAt: t0, lastInbound: true },
      { id: 'e', contactId: 'ce', lastMessageAt: null },
      { id: 'f', contactId: 'cf' },
    ];
    const r = chatCatchUp(convs, t0, t2);
    expect(r.pull.map((c) => c.id)).toEqual(['a', 'c']);
    expect(r.checkedAt).toEqual(t2);
  });
});
