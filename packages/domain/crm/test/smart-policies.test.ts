/** The smart import's sort (feature A2): rules first, Claude where the rules only guess, the owner last. */
import { describe, expect, it } from 'vitest';
import type { GhlOpportunity } from '@rswim/integrations';
import {
  familyNotes,
  leadStageOf,
  needsReading,
  planSmartImport,
  ruleClass,
  smartStats,
  withVerdict,
  type SmartItem,
} from '../src/smart-policies';

const opp = (stage: string, status = 'open', contactId = 'c1'): GhlOpportunity => ({
  contactId,
  pipeline: 'מכירות',
  stage,
  status,
});

describe('where a lead stands', () => {
  it('reads the stage and the status of its opportunity', () => {
    expect(leadStageOf(null)).toBe('new');
    expect(leadStageOf(opp('New lead', 'lost'))).toBe('lost');
    expect(leadStageOf(opp('x', 'abandoned'))).toBe('lost');
    expect(leadStageOf(opp('לא רלוונטי'))).toBe('lost');
    expect(leadStageOf(opp('נקבע שיעור ניסיון'))).toBe('trial_booked');
    expect(leadStageOf(opp('בשיחה'))).toBe('talking');
    expect(leadStageOf(opp('Follow up'))).toBe('talking');
    expect(leadStageOf(opp('ליד חדש'))).toBe('new');
  });
});

describe('what the rules can tell', () => {
  const base = { reachable: true, existing: false, opp: null, tags: [] as string[] };
  it('goes from the strongest signal to a lead', () => {
    expect(ruleClass({ ...base, reachable: false, existing: true })).toEqual({
      class: 'skip',
      reason: 'no_contact',
    });
    expect(ruleClass({ ...base, existing: true })).toEqual({
      class: 'customer',
      reason: 'existing',
    });
    expect(ruleClass({ ...base, opp: opp('x', 'won') })).toEqual({
      class: 'customer',
      reason: 'won',
    });
    expect(ruleClass({ ...base, opp: opp('נרשם') })).toEqual({
      class: 'customer',
      reason: 'stage',
    });
    // A stage that says both (a customer who left) is not a customer.
    expect(ruleClass({ ...base, opp: opp('לקוח אבוד') })).toEqual({
      class: 'lead',
      reason: 'stage',
    });
    expect(ruleClass({ ...base, tags: [' לקוח עבר '] })).toEqual({ class: 'past', reason: 'tag' });
    expect(ruleClass({ ...base, tags: ['ליד חם', 'לקוח פעיל'] })).toEqual({
      class: 'customer',
      reason: 'tag',
    });
    expect(ruleClass({ ...base, opp: opp('ליד חדש') })).toEqual({ class: 'lead', reason: 'stage' });
    expect(ruleClass({ ...base, tags: ['לקוחות פוטנציאליים'] })).toEqual({
      class: 'lead',
      reason: 'default',
    });
  });
});

const item = (over: Partial<SmartItem> = {}): SmartItem => ({
  ghlId: 'c1',
  firstName: 'דנה',
  lastName: 'לוי',
  phone: '+972500000001',
  email: null,
  tags: [],
  pipeline: null,
  stage: null,
  existingId: null,
  class: 'lead',
  reason: 'default',
  leadStage: 'new',
  children: [],
  interest: null,
  question: null,
  messages: 3,
  ...over,
});

describe("Claude's reading on top of the rules", () => {
  const verdict = {
    ref: 0,
    class: 'customer' as const,
    children: [{ name: 'נועה', age: 6 }],
    interest: 'קבוצת ילדים',
    question: 'מה השעה?',
  };
  it('takes its class where the rules only guessed, and what it learned in any case', () => {
    expect(withVerdict(item(), undefined)).toEqual(item());
    expect(withVerdict(item(), verdict)).toMatchObject({
      class: 'customer',
      reason: 'ai',
      children: [{ name: 'נועה', age: 6 }],
      interest: 'קבוצת ילדים',
      question: 'מה השעה?',
    });
    const firm = withVerdict(item({ class: 'customer', reason: 'won', interest: 'x' }), {
      ...verdict,
      class: 'lead',
      children: [],
      interest: null,
      question: null,
    });
    expect(firm).toMatchObject({ class: 'customer', reason: 'won', interest: 'x', children: [] });
  });

  it('reads only contacts with messages and someone to reach', () => {
    expect(needsReading(item())).toBe(true);
    expect(needsReading(item({ messages: 0 }))).toBe(false);
    expect(needsReading(item({ reason: 'no_contact' }))).toBe(false);
  });
});

describe('planning the import', () => {
  it('matches who is on file, drops duplicates, and keeps the won opportunity', () => {
    const { items, duplicates } = planSmartImport(
      [
        { id: 'c3', firstName: 'יוסי', phone: '0500000003', dateAdded: '2026-01-03' },
        { id: 'c1', contactName: 'דנה לוי', phone: '050-000-0001', dateAdded: '2026-01-01' },
        { id: 'c2', firstName: 'רון', email: 'Ron@Example.com', dateAdded: '2026-01-02' },
        { id: 'c4', firstName: 'כפול', phone: '0500000001', dateAdded: '2026-01-04' },
        { id: 'c5', email: 'nobody@example.com', dateAdded: '2026-01-05' },
        { id: 'c6', firstName: 'מקושר', dateAdded: '2026-01-06' },
        {
          id: 'c7',
          firstName: 'עבר',
          phone: '0500000007',
          tags: ['לקוח עבר'],
          dateAdded: '2026-01-07',
        },
        { id: 'c8', firstName: 'בלי', lastName: 'פרטים' },
        { id: 'c0', firstName: 'גם בלי' },
      ],
      [
        opp('נרשם', 'won', 'c1'),
        opp('ליד חדש', 'open', 'c1'),
        opp('נקבע ניסיון', 'open', 'c3'),
        opp('בשיחה', 'open', 'c3'),
      ],
      [
        { id: 'g1', phoneE164: '+972500000001', email: null, ghlContactId: null },
        { id: 'g2', phoneE164: null, email: 'ron@example.com', ghlContactId: null },
        { id: 'g6', phoneE164: null, email: null, ghlContactId: 'c6' },
        { id: 'g0', phoneE164: null, email: null, ghlContactId: null },
      ],
      new Map([['c1', 4]]),
    );
    expect(duplicates).toBe(1);
    const by = Object.fromEntries(items.map((i) => [i.ghlId, i]));
    expect(items.map((i) => i.ghlId)).toEqual(['c0', 'c8', 'c1', 'c2', 'c3', 'c5', 'c6', 'c7']);
    expect(by.c1).toMatchObject({
      firstName: 'דנה',
      lastName: 'לוי',
      existingId: 'g1',
      class: 'customer',
      reason: 'existing',
      stage: 'נרשם',
      messages: 4,
    });
    expect(by.c2).toMatchObject({ existingId: 'g2', email: 'ron@example.com', messages: 0 });
    expect(by.c3).toMatchObject({ class: 'lead', reason: 'stage', leadStage: 'talking' });
    expect(by.c5).toMatchObject({ class: 'skip', reason: 'no_contact' });
    expect(by.c6).toMatchObject({ class: 'skip', existingId: 'g6' });
    expect(by.c7).toMatchObject({ class: 'past', leadStage: 'lost', pipeline: null });
    expect(by.c8).toMatchObject({ class: 'skip' });
    expect(smartStats(items)).toEqual({ customer: 2, lead: 1, past: 1, skip: 4 });
  });
});

describe("a family's notes", () => {
  it('names where it came from, the children with an age, and the interest', () => {
    expect(
      familyNotes(
        {
          children: [
            { name: 'נועה', age: 6 },
            { name: 'גיא', age: null },
          ],
          interest: 'קבוצה',
        },
        'יובא מ-GHL',
      ),
    ).toBe('יובא מ-GHL · נועה (6) · קבוצה');
    expect(familyNotes({ children: [], interest: null }, 'יובא מ-GHL')).toBe('יובא מ-GHL');
  });
});
