/**
 * Claude's reading of a school's own WhatsApp for the setup (the WhatsApp scan): from the business's real chats it
 * finds (1) the children who attend today, with the day, hour and place of their lesson, and (2) what the business
 * answers its customers again and again (prices, places, cancellations, make-ups, what to bring), so that the bot
 * answers like the business does. Long digit runs (phones, ids, card numbers) and emails are masked before anything
 * leaves the server; hours, ages and prices stay, since the answers need them. Nothing is saved from here: the roster
 * becomes an import draft and the answers wait for the owner's approval on the bot screen.
 */
import { AI_MODEL_FOR } from '@rswim/contracts';
import Anthropic from '@anthropic-ai/sdk';
import { reportUsage } from './usage';

export const SCAN_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי'] as const;
export type ScanDay = (typeof SCAN_DAYS)[number];
export const SCAN_STATUSES = ['enrolled', 'lead', 'past', 'other'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export interface ChatForScan {
  ref: number;
  /** The contact's name as the phone or GHL keeps it. */
  name: string;
  /** Oldest first. */
  messages: { from: 'them' | 'us'; at: string; text: string }[];
}

export interface ScannedChild {
  ref: number;
  firstName: string;
  lastName: string | null;
  parentName: string | null;
  status: ScanStatus;
  day: ScanDay | null;
  /** HH:MM */
  time: string | null;
  place: string | null;
  /** A private lesson, not a group. */
  private: boolean;
}

export interface ScannedAnswer {
  question: string;
  answer: string;
  /** YYYY-MM-DD of the business's answer: a newer answer wins. */
  at: string;
}

export interface ScanOfChats {
  children: ScannedChild[];
  answers: ScannedAnswer[];
}

export interface WhatsappScanReader {
  readonly name: string;
  read(input: { business: 'swim' | 'freediving'; chats: ChatForScan[] }): Promise<ScanOfChats>;
  /** Many answers from many chats into one short list of questions and answers, newest policy first. */
  merge(input: {
    business: 'swim' | 'freediving';
    answers: ScannedAnswer[];
    known: string[];
  }): Promise<{ question: string; answer: string }[]>;
}

/** Phones, ids and card numbers (7 digits or more, with separators) and emails masked; the rest kept. */
export function maskPrivate(value: string, max = 400): string {
  return value
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[מייל]')
    .replace(/\+?\d(?:[\s-]?\d){6,}/g, '#')
    .slice(0, max);
}

const READ_SYSTEM = `You help an Israeli business (a swim school or a freediving club) set up a new system from its own
WhatsApp chats. Each chat has a ref, the contact's name and messages ("them" is the customer, "us" is the business,
with the date). Long numbers are masked as #.
1. children: for a swim school, every child the chat shows (first name, last name if said, the parent's name if
said). status: "enrolled" when the child attends lessons now (the latest messages talk about their lessons, payments
or a regular slot), "lead" when they only asked or had a trial, "past" when they stopped, "other" when unclear. day
and time: the child's regular weekly lesson slot when the chat says it (day as a Hebrew weekday name, time HH:MM 24h;
"4 ועשרים" in the afternoon is 16:20). place: the pool or venue named for that slot, as written. private: true for a
private (one-on-one) lesson. For a freediving club return no children. Never invent: null when not said.
2. answers: questions the business answers the same way to everyone (prices, places and addresses, hours, cancelling,
make-up lessons, payment, ages and levels, what to bring, registration, holidays). Write each as a short general
question in Hebrew and the business's own answer in Hebrew, keeping its numbers and wording, without any customer's
name or private detail, with the date of the business's answer. Skip personal chat, one family's arrangements, and
anything the business did not actually say.`;

const MERGE_SYSTEM = `You build the knowledge base a WhatsApp bot uses to answer an Israeli business's customers (a
swim school or a freediving club), from questions and answers the business gave in its real chats, each dated. Merge
them into at most 40 entries: one per topic, a short general question in Hebrew and the answer in Hebrew as the
business would say it, keeping its prices, places, hours and rules. When answers conflict, the newest date wins. Leave
out what is about one family only, what is unclear, and topics in the "known" list (the bot already has them).`;

const childSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'ref',
    'firstName',
    'lastName',
    'parentName',
    'status',
    'day',
    'time',
    'place',
    'private',
  ],
  properties: {
    ref: { type: 'integer' },
    firstName: { type: 'string' },
    lastName: { type: ['string', 'null'] },
    parentName: { type: ['string', 'null'] },
    status: { type: 'string', enum: [...SCAN_STATUSES] },
    // The API refuses an enum under a type list: a day or nothing is an anyOf.
    day: { anyOf: [{ type: 'string', enum: [...SCAN_DAYS] }, { type: 'null' }] },
    time: { type: ['string', 'null'] },
    place: { type: ['string', 'null'] },
    private: { type: 'boolean' },
  },
} as const;

const answerSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'answer', 'at'],
  properties: {
    question: { type: 'string' },
    answer: { type: 'string' },
    at: { type: 'string' },
  },
} as const;

export class ClaudeWhatsappScanReader implements WhatsappScanReader {
  readonly name: string;
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly mergeModel: string;

  constructor(opts: { apiKey?: string; client?: Anthropic } = {}) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
    this.model = AI_MODEL_FOR.whatsapp_scan;
    this.mergeModel = AI_MODEL_FOR.whatsapp_faq;
    this.name = `claude:${this.model}`;
  }

  async read(input: { business: 'swim' | 'freediving'; chats: ChatForScan[] }) {
    if (input.chats.length === 0) return { children: [], answers: [] };
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 16000,
      system: READ_SYSTEM,
      output_config: {
        effort: 'low',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['children', 'answers'],
            properties: {
              children: { type: 'array', items: childSchema },
              answers: { type: 'array', items: answerSchema },
            },
          },
        },
      },
      messages: [
        {
          role: 'user',
          content: JSON.stringify({
            business: input.business,
            chats: input.chats.map((c) => ({
              ref: c.ref,
              name: maskPrivate(c.name, 80),
              messages: c.messages.map((m) => ({
                from: m.from,
                at: m.at,
                text: maskPrivate(m.text),
              })),
            })),
          }),
        },
      ],
    });
    reportUsage(this.model, response.usage);
    // Cut short (output limit, refusal): the caller counts it as a failed batch, not as chats with nothing in them.
    if (response.stop_reason !== 'end_turn')
      throw new Error(`scan_stopped:${response.stop_reason}`);
    const text = response.content.find((b) => b.type === 'text');
    if (!text || text.type !== 'text') return { children: [], answers: [] };
    return parseScan(text.text, new Set(input.chats.map((c) => c.ref)));
  }

  async merge(input: {
    business: 'swim' | 'freediving';
    answers: ScannedAnswer[];
    known: string[];
  }) {
    if (input.answers.length === 0) return [];
    const response = await this.client.messages.create({
      model: this.mergeModel,
      max_tokens: 16000,
      system: MERGE_SYSTEM,
      output_config: {
        effort: 'low',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['entries'],
            properties: {
              entries: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['question', 'answer'],
                  properties: { question: { type: 'string' }, answer: { type: 'string' } },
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
            known: input.known.slice(0, 200),
            // The newest first, so a long history keeps today's answers.
            answers: [...input.answers].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 1500),
          }),
        },
      ],
    });
    reportUsage(this.mergeModel, response.usage);
    if (response.stop_reason !== 'end_turn') return [];
    const text = response.content.find((b) => b.type === 'text');
    if (!text || text.type !== 'text') return [];
    return parseEntries(text.text);
  }
}

const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

/** An hour as HH:MM, or null: "16:20", "4:20" in the afternoon stays as Claude wrote it when it is a valid hour. */
export function scanTime(v: unknown): string | null {
  const m = typeof v === 'string' ? /^(\d{1,2})[:.](\d{2})$/.exec(v.trim()) : null;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Claude's reading of a batch of chats, keeping only well-formed children of chats that were sent. */
export function parseScan(raw: string, refs: ReadonlySet<number>): ScanOfChats {
  let parsed: { children?: unknown[]; answers?: unknown[] };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return { children: [], answers: [] };
  }
  const children: ScannedChild[] = [];
  for (const v of parsed.children ?? []) {
    const c = v as Record<string, unknown>;
    const firstName = str(c.firstName, 40);
    if (typeof c.ref !== 'number' || !refs.has(c.ref) || !firstName) continue;
    children.push({
      ref: c.ref,
      firstName,
      lastName: str(c.lastName, 40),
      parentName: str(c.parentName, 80),
      status: SCAN_STATUSES.includes(c.status as ScanStatus) ? (c.status as ScanStatus) : 'other',
      day: SCAN_DAYS.includes(c.day as ScanDay) ? (c.day as ScanDay) : null,
      time: scanTime(c.time),
      place: str(c.place, 60),
      private: c.private === true,
    });
  }
  const answers: ScannedAnswer[] = [];
  for (const v of parsed.answers ?? []) {
    const a = v as Record<string, unknown>;
    const question = str(a.question, 500);
    const answer = str(a.answer, 1000);
    if (!question || !answer) continue;
    answers.push({ question, answer, at: str(a.at, 10) ?? '' });
  }
  return { children, answers };
}

/** The merged list, well-formed entries only, at most 40. */
export function parseEntries(raw: string): { question: string; answer: string }[] {
  let parsed: { entries?: unknown[] };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return [];
  }
  const out: { question: string; answer: string }[] = [];
  for (const v of parsed.entries ?? []) {
    const e = v as Record<string, unknown>;
    const question = str(e.question, 500);
    const answer = str(e.answer, 1000);
    if (question && answer) out.push({ question, answer });
  }
  return out.slice(0, 40);
}

const DAY_RE = new RegExp(`יום (${SCAN_DAYS.join('|')})`);

/**
 * The rules-only stand-in for demos and tests (`RSWIM_IMPORT_AI_FAKE=1`): "<name> בן/בת <age>" names an enrolled child,
 * "יום <day> ב-HH:MM ב<place>" gives the slot, and a question of theirs followed by our answer is an answer.
 */
export class FakeWhatsappScanReader implements WhatsappScanReader {
  readonly name = 'fake';
  readonly calls: number[] = [];

  async read(input: {
    business: 'swim' | 'freediving';
    chats: ChatForScan[];
  }): Promise<ScanOfChats> {
    this.calls.push(input.chats.length);
    const out: ScanOfChats = { children: [], answers: [] };
    for (const c of input.chats) {
      const all = c.messages.map((m) => m.text).join('\n');
      const day = DAY_RE.exec(all)?.[1] as ScanDay | undefined;
      const time = /ב-?(\d{1,2}:\d{2})/.exec(all)?.[1];
      const place = /\d{1,2}:\d{2} ב([^\s?,.!]+)/.exec(all)?.[1] ?? null;
      if (input.business === 'swim')
        for (const m of all.matchAll(/(\S+) (?:בן|בת) \d{1,2}/g))
          out.children.push({
            ref: c.ref,
            firstName: m[1] as string,
            lastName: null,
            parentName: c.name || null,
            status: /הפסקנו/.test(all) ? 'past' : day && time ? 'enrolled' : 'lead',
            day: day ?? null,
            time: scanTime(time),
            place,
            private: /פרטי/.test(all),
          });
      c.messages.forEach((m, i) => {
        const next = c.messages[i + 1];
        if (m.from === 'them' && m.text.trim().endsWith('?') && next?.from === 'us')
          out.answers.push({ question: m.text.trim(), answer: next.text.trim(), at: next.at });
      });
    }
    return out;
  }

  async merge(input: { answers: ScannedAnswer[]; known: string[] }) {
    const known = new Set(input.known.map((k) => k.trim()));
    const byQuestion = new Map<string, ScannedAnswer>();
    for (const a of input.answers) {
      if (known.has(a.question)) continue;
      const was = byQuestion.get(a.question);
      if (!was || was.at < a.at) byQuestion.set(a.question, a);
    }
    return [...byQuestion.values()]
      .map((a) => ({ question: a.question, answer: a.answer }))
      .slice(0, 40);
  }
}
