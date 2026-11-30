/**
 * Claude's reading of a GHL contact for the smart import (feature A2): from the contact's name, tags, pipeline stage
 * and last WhatsApp messages it says what the contact is to the business (a customer of today, a lead, a customer of
 * before, or not relevant) and what the conversation tells about the family: children's names and ages, the program
 * that interests them, and a question left open. Every digit is masked before anything leaves the server, so phones,
 * ids and amounts never reach Claude. The owner sees and corrects every answer before anything is saved.
 */
import { AI_MODEL_FOR, SMART_CLASSES, type SmartClass } from '@rswim/contracts';
import Anthropic from '@anthropic-ai/sdk';
import { reportUsage } from './usage';

export interface ContactForAi {
  ref: number;
  name: string;
  tags: string[];
  stage: string | null;
  /** Oldest first. */
  messages: { from: 'them' | 'us'; text: string }[];
}

export interface ContactAiVerdict {
  ref: number;
  class: SmartClass;
  children: { name: string; age: number | null }[];
  interest: string | null;
  question: string | null;
}

export interface ContactClassifier {
  readonly name: string;
  classify(input: {
    business: 'swim' | 'freediving';
    contacts: ContactForAi[];
  }): Promise<ContactAiVerdict[]>;
}

/** Every digit masked, and a message cut to a length that keeps the meaning. */
export function maskText(value: string, max = 300): string {
  return value.replace(/\d/g, '#').slice(0, max);
}

const SYSTEM = `You help an Israeli business (a swim school or a freediving club) move from GoHighLevel to a new system.
For each contact you get its name, its tags, its pipeline stage and its last WhatsApp messages (mostly Hebrew; "them" is
the contact, "us" is the business; digits are masked as #). Decide what the contact is to the business today:
"customer" (attends or is registered and paying now), "lead" (asked, was offered, a trial, not registered yet), "past"
(was a customer and stopped), or "skip" (spam, a supplier, staff, a wrong number, nothing to do with the business).
When unsure between lead and customer, answer lead. Also extract, only when the messages say so: the children (first
name and age in years; for a freediving club leave children empty), the program or kind of lesson that interests
them in a few Hebrew words, and one question of theirs left unanswered, in Hebrew, short. Never invent; use null or an
empty list.`;

export class ClaudeContactClassifier implements ContactClassifier {
  readonly name: string;
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(opts: { apiKey?: string; model?: string; client?: Anthropic } = {}) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
    this.model = opts.model ?? AI_MODEL_FOR.import_contacts;
    this.name = `claude:${this.model}`;
  }

  async classify(input: {
    business: 'swim' | 'freediving';
    contacts: ContactForAi[];
  }): Promise<ContactAiVerdict[]> {
    if (input.contacts.length === 0) return [];
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 8000,
      system: SYSTEM,
      output_config: {
        effort: 'low',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['contacts'],
            properties: {
              contacts: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['ref', 'class', 'children', 'interest', 'question'],
                  properties: {
                    ref: { type: 'integer' },
                    class: { type: 'string', enum: [...SMART_CLASSES] },
                    children: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['name', 'age'],
                        properties: {
                          name: { type: 'string' },
                          age: { type: ['integer', 'null'] },
                        },
                      },
                    },
                    interest: { type: ['string', 'null'] },
                    question: { type: ['string', 'null'] },
                  },
                },
              },
            },
          },
        },
      },
      messages: [
        {
          role: 'user',
          content: JSON.stringify({
            business: input.business,
            contacts: input.contacts.map((c) => ({
              ref: c.ref,
              name: maskText(c.name, 80),
              tags: c.tags.map((t) => maskText(t, 40)),
              stage: c.stage ? maskText(c.stage, 60) : null,
              messages: c.messages.map((m) => ({ from: m.from, text: maskText(m.text) })),
            })),
          }),
        },
      ],
    });
    reportUsage(this.model, response.usage);
    if (response.stop_reason !== 'end_turn') return [];
    const text = response.content.find((b) => b.type === 'text');
    if (!text || text.type !== 'text') return [];
    return parseVerdicts(text.text, new Set(input.contacts.map((c) => c.ref)));
  }
}

/** Claude's answer, keeping only well-formed verdicts for contacts that were asked about. */
export function parseVerdicts(raw: string, refs: ReadonlySet<number>): ContactAiVerdict[] {
  let parsed: { contacts?: unknown[] };
  try {
    parsed = JSON.parse(raw) as { contacts?: unknown[] };
  } catch {
    return [];
  }
  const out: ContactAiVerdict[] = [];
  for (const v of parsed.contacts ?? []) {
    const c = v as Partial<ContactAiVerdict>;
    if (typeof c.ref !== 'number' || !refs.has(c.ref)) continue;
    if (!SMART_CLASSES.includes(c.class as SmartClass)) continue;
    out.push({
      ref: c.ref,
      class: c.class as SmartClass,
      children: (Array.isArray(c.children) ? c.children : [])
        .filter((k) => k && typeof k.name === 'string' && k.name.trim())
        .slice(0, 6)
        .map((k) => ({
          name: k.name.trim().slice(0, 40),
          age: typeof k.age === 'number' && k.age >= 0 && k.age < 100 ? Math.round(k.age) : null,
        })),
      interest:
        typeof c.interest === 'string' && c.interest.trim()
          ? c.interest.trim().slice(0, 200)
          : null,
      question:
        typeof c.question === 'string' && c.question.trim()
          ? c.question.trim().slice(0, 300)
          : null,
    });
  }
  return out;
}

/**
 * The rules-only stand-in for demos and tests (`RSWIM_IMPORT_AI_FAKE=1`): a few Hebrew phrases decide the class, and
 * "<name> בן/בת <age>" names a child.
 */
export class FakeContactClassifier implements ContactClassifier {
  readonly name = 'fake';
  readonly calls: number[] = [];

  async classify(input: {
    business: 'swim' | 'freediving';
    contacts: ContactForAi[];
  }): Promise<ContactAiVerdict[]> {
    this.calls.push(input.contacts.length);
    return input.contacts.map((c) => {
      const theirs = c.messages.filter((m) => m.from === 'them').map((m) => m.text);
      const all = theirs.join('\n');
      const cls: SmartClass = /ספאם|טעות במספר|ספק/.test(all)
        ? 'skip'
        : /הפסקנו|עזבנו|כבר לא/.test(all)
          ? 'past'
          : /השיעור של|ביטול שיעור|נרשמנו|התשלום החודשי/.test(all)
            ? 'customer'
            : 'lead';
      const children =
        input.business === 'swim'
          ? [...all.matchAll(/(\S+) (?:בן|בת) (\d{1,2})/g)].map((m) => ({
              name: m[1] as string,
              age: Number(m[2]),
            }))
          : [];
      const question = [...theirs].reverse().find((t) => t.trim().endsWith('?')) ?? null;
      const interest = /תינוק/.test(all)
        ? 'שחיית תינוקות'
        : /ניסיון/.test(all)
          ? 'שיעור ניסיון'
          : null;
      return { ref: c.ref, class: cls, children, interest, question };
    });
  }
}
