/**
 * The smart import from a business's own GHL sub-account (feature A2), the pure part: what each contact is to the
 * business, read from what GHL already knows (a family on file, a won opportunity, a pipeline stage, a tag), with
 * Claude's reading of the WhatsApp conversation for the rest. The owner sees every answer and corrects it before
 * anything is saved, so the rules lean towards "lead" when nothing says otherwise.
 */
import type { LeadStage, SmartClass, SmartReason } from '@rswim/contracts';
import type { ContactAiVerdict, GhlContact, GhlOpportunity } from '@rswim/integrations';
import { normaliseContact } from './policies';

export interface SmartChild {
  name: string;
  age: number | null;
}

/** One GHL contact as the owner reviews it. */
export interface SmartItem {
  ghlId: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  tags: string[];
  pipeline: string | null;
  stage: string | null;
  /** The family's guardian (swim) or the diver (freediving) already on file with this phone or email. */
  existingId: string | null;
  class: SmartClass;
  reason: SmartReason;
  /** Where a lead goes on the leads board. */
  leadStage: LeadStage;
  children: SmartChild[];
  interest: string | null;
  question: string | null;
  /** WhatsApp messages read for this contact. */
  messages: number;
}

/** Someone already on file, found by phone or email (or by the GHL contact they are linked to). */
export interface ExistingPerson {
  id: string;
  phoneE164: string | null;
  email: string | null;
  ghlContactId: string | null;
}

const CUSTOMER_STAGE =
  /won|joined|customer|member|enrolled|active|paid|registered|לקוח|נרשמ|נרשם|רשומ|רשום|הצטרפ|הצטרף|פעיל|שילם|סגר/i;
const LOST_STAGE =
  /lost|abandon|not interested|cold|לא רלוונטי|לא מעוניינ|לא מעוניין|אבוד|ירד|נטש/i;
const TRIAL_STAGE = /trial|ניסיון|ניסוי/i;
const TALK_STAGE = /contact|talk|follow|qualif|offer|שיחה|פולואפ|מעקב|חזר|הצעה|נשלח|בטיפול/i;
const PAST_TAG = /עבר|לשעבר|former|past|churn|עזב|הפסיק/i;
const CUSTOMER_TAG =
  /^(לקוח|לקוחה|לקוחות|לקוח פעיל|לקוחה פעילה|פעיל|פעילה|רשום|רשומה|נרשם|נרשמה|customer|active|member|student)$/i;

/** Whether an opportunity says the person already became a customer (won, or a stage named like "joined"). */
export function oppIsCustomer(opp: GhlOpportunity): boolean {
  return opp.status === 'won' || (CUSTOMER_STAGE.test(opp.stage) && !LOST_STAGE.test(opp.stage));
}

/** Each contact's opportunity: a won one first, else the latest listed. */
export function opportunityByContact(opps: readonly GhlOpportunity[]): Map<string, GhlOpportunity> {
  const oppOf = new Map<string, GhlOpportunity>();
  for (const o of opps) {
    const had = oppOf.get(o.contactId);
    if (!had || had.status !== 'won') oppOf.set(o.contactId, o);
  }
  return oppOf;
}

/** Where a lead stands, from its opportunity: lost, a trial booked, being talked to, or new. */
export function leadStageOf(opp: GhlOpportunity | null): LeadStage {
  if (!opp) return 'new';
  if (opp.status === 'lost' || opp.status === 'abandoned' || LOST_STAGE.test(opp.stage))
    return 'lost';
  if (TRIAL_STAGE.test(opp.stage)) return 'trial_booked';
  if (TALK_STAGE.test(opp.stage)) return 'talking';
  return 'new';
}

/** What the rules alone can tell about a contact, strongest signal first. */
export function ruleClass(q: {
  reachable: boolean;
  existing: boolean;
  opp: GhlOpportunity | null;
  tags: readonly string[];
}): { class: SmartClass; reason: SmartReason } {
  if (!q.reachable) return { class: 'skip', reason: 'no_contact' };
  if (q.existing) return { class: 'customer', reason: 'existing' };
  if (q.opp?.status === 'won') return { class: 'customer', reason: 'won' };
  if (q.opp && oppIsCustomer(q.opp)) return { class: 'customer', reason: 'stage' };
  const tags = q.tags.map((t) => t.trim());
  if (tags.some((t) => PAST_TAG.test(t))) return { class: 'past', reason: 'tag' };
  if (tags.some((t) => CUSTOMER_TAG.test(t))) return { class: 'customer', reason: 'tag' };
  if (q.opp) return { class: 'lead', reason: 'stage' };
  return { class: 'lead', reason: 'default' };
}

/** The reasons Claude does not override: a person on file, a won opportunity, nobody to reach. */
const FIRM: readonly SmartReason[] = ['existing', 'won', 'no_contact', 'owner'];

/** Claude's reading on top of the rules: its class where the rules were only guessing, and what it learned. */
export function withVerdict(item: SmartItem, v: ContactAiVerdict | undefined): SmartItem {
  if (!v) return item;
  const firm = FIRM.includes(item.reason);
  return {
    ...item,
    class: firm ? item.class : v.class,
    reason: firm ? item.reason : 'ai',
    children: v.children.length ? v.children : item.children,
    interest: v.interest ?? item.interest,
    question: v.question ?? item.question,
  };
}

/** Whether Claude has anything to read and anything to decide for this contact. */
export function needsReading(item: SmartItem): boolean {
  return item.messages > 0 && item.reason !== 'no_contact';
}

/**
 * Every GHL contact once (the oldest of those sharing a phone or email; the others are dropped as duplicates), matched
 * to who is on file, with its opportunity (a won one first, else the latest listed) and the rules' class.
 */
export function planSmartImport(
  contacts: readonly GhlContact[],
  opps: readonly GhlOpportunity[],
  existing: readonly ExistingPerson[],
  messages: ReadonlyMap<string, number>,
): { items: SmartItem[]; duplicates: number } {
  const byGhl = new Map(existing.filter((p) => p.ghlContactId).map((p) => [p.ghlContactId, p]));
  const byPhone = new Map(existing.filter((p) => p.phoneE164).map((p) => [p.phoneE164, p]));
  const byEmail = new Map(
    existing.filter((p) => p.email).map((p) => [(p.email as string).toLowerCase(), p]),
  );
  const oppOf = opportunityByContact(opps);
  const seen = new Set<string>();
  const items: SmartItem[] = [];
  let duplicates = 0;
  const sorted = contacts
    .map(normaliseContact)
    .sort((a, b) => a.dateAdded.localeCompare(b.dateAdded) || a.ghlId.localeCompare(b.ghlId));
  for (const c of sorted) {
    const keys = [c.phoneE164 && `p:${c.phoneE164}`, c.email && `e:${c.email}`].filter(
      (k): k is string => Boolean(k),
    );
    if (keys.some((k) => seen.has(k))) {
      duplicates++;
      continue;
    }
    for (const k of keys) seen.add(k);
    const person =
      byGhl.get(c.ghlId) ??
      (c.phoneE164 ? byPhone.get(c.phoneE164) : undefined) ??
      (c.email ? byEmail.get(c.email) : undefined) ??
      null;
    const opp = oppOf.get(c.ghlId) ?? null;
    const reachable = keys.length > 0 && Boolean(c.firstName || c.lastName || c.phoneE164);
    const rule = ruleClass({ reachable, existing: person !== null, opp, tags: c.tags });
    items.push({
      ghlId: c.ghlId,
      firstName: c.firstName,
      lastName: c.lastName,
      phone: c.phoneE164,
      email: c.email,
      tags: c.tags,
      pipeline: opp?.pipeline || null,
      stage: opp?.stage || null,
      existingId: person?.id ?? null,
      ...rule,
      leadStage: rule.class === 'past' ? 'lost' : leadStageOf(opp),
      children: [],
      interest: null,
      question: null,
      messages: messages.get(c.ghlId) ?? 0,
    });
  }
  return { items, duplicates };
}

/** How many contacts fall in each class. */
export function smartStats(items: readonly SmartItem[]): Record<SmartClass, number> {
  const out: Record<SmartClass, number> = { customer: 0, lead: 0, past: 0, skip: 0 };
  for (const i of items) out[i.class]++;
  return out;
}

/** The household's notes for a family brought from GHL: where it came from, and the children's ages if known. */
export function familyNotes(item: Pick<SmartItem, 'children' | 'interest'>, from: string): string {
  const kids = item.children
    .filter((k) => k.age !== null)
    .map((k) => `${k.name} (${k.age})`)
    .join(', ');
  return [from, kids, item.interest].filter(Boolean).join(' · ');
}
