/** Claude's reading of a GHL contact for the smart import: masking, keeping only well-formed answers, the fake. */
import { describe, expect, it } from 'vitest';
import {
  ClaudeContactClassifier,
  FakeContactClassifier,
  maskText,
  parseVerdicts,
} from '../src/contacts-ai';

describe('the smart import’s contact reader', () => {
  it('masks every digit before a message leaves the server', () => {
    expect(maskText('מספר 050-1234567')).toBe('מספר ###-#######');
    expect(maskText('x'.repeat(400))).toHaveLength(300);
  });

  it('keeps only verdicts for contacts it was asked about, trimmed and bounded', () => {
    const raw = JSON.stringify({
      contacts: [
        {
          ref: 1,
          class: 'customer',
          children: [
            { name: ' נועה ', age: 5.4 },
            { name: '', age: 3 },
            { name: 'גיא', age: 140 },
          ],
          interest: ' קבוצת ילדים ',
          question: '  ',
        },
        { ref: 2, class: 'friend' },
        { ref: 9, class: 'lead' },
        { ref: 3, class: 'lead', children: 'none', interest: 4, question: 'מה המחיר?' },
      ],
    });
    expect(parseVerdicts(raw, new Set([1, 2, 3]))).toEqual([
      {
        ref: 1,
        class: 'customer',
        children: [
          { name: 'נועה', age: 5 },
          { name: 'גיא', age: null },
        ],
        interest: 'קבוצת ילדים',
        question: null,
      },
      { ref: 3, class: 'lead', children: [], interest: null, question: 'מה המחיר?' },
    ]);
    expect(parseVerdicts('not json', new Set([1]))).toEqual([]);
    expect(parseVerdicts('{}', new Set([1]))).toEqual([]);
  });

  it('asks Claude with masked digits, and reads its answer', async () => {
    let sent = '';
    const client = {
      messages: {
        create: async (req: { messages: { content: string }[] }) => {
          sent = req.messages[0]!.content;
          return {
            stop_reason: 'end_turn',
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  contacts: [
                    { ref: 0, class: 'lead', children: [], interest: null, question: null },
                  ],
                }),
              },
            ],
          };
        },
      },
    };
    const ai = new ClaudeContactClassifier({ client: client as never });
    expect(ai.name).toContain('claude:');
    expect(await ai.classify({ business: 'swim', contacts: [] })).toEqual([]);
    const out = await ai.classify({
      business: 'swim',
      contacts: [
        {
          ref: 0,
          name: 'דנה 2',
          tags: ['ליד 2025'],
          stage: 'שלב 1',
          messages: [{ from: 'them', text: 'הטלפון שלי 0501234567' }],
        },
      ],
    });
    expect(out).toHaveLength(1);
    expect(sent).not.toMatch(/\d{3}/);
    expect(sent).toContain('##########');
  });

  it('gives up quietly when Claude does not finish', async () => {
    const reply = (r: object) => ({ messages: { create: async () => r } }) as never;
    const contacts = [{ ref: 0, name: 'a', tags: [], stage: null, messages: [] }];
    for (const r of [
      { stop_reason: 'max_tokens', usage: { input_tokens: 1, output_tokens: 1 }, content: [] },
      { stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [] },
    ])
      expect(
        await new ClaudeContactClassifier({ client: reply(r) }).classify({
          business: 'swim',
          contacts,
        }),
      ).toEqual([]);
  });

  it('has a rules-only stand-in for demos', async () => {
    const fake = new FakeContactClassifier();
    const c = (ref: number, ...texts: string[]) => ({
      ref,
      name: 'x',
      tags: [],
      stage: null,
      messages: texts.map((text) => ({ from: 'them' as const, text })),
    });
    const out = await fake.classify({
      business: 'swim',
      contacts: [
        c(0, 'מה עם השיעור של נועה מחר?', 'נועה בת 6, יואב בן 4'),
        c(1, 'הפסקנו השנה'),
        c(2, 'טעות במספר'),
        c(3, 'יש לכם שחיית תינוקות?'),
        c(4, 'רציתי שיעור ניסיון'),
      ],
    });
    expect(out.map((v) => v.class)).toEqual(['customer', 'past', 'skip', 'lead', 'lead']);
    expect(out[0]!.children).toEqual([
      { name: 'נועה', age: 6 },
      { name: 'יואב', age: 4 },
    ]);
    expect(out[0]!.question).toBe('מה עם השיעור של נועה מחר?');
    expect(out[3]!.interest).toBe('שחיית תינוקות');
    expect(out[4]!.interest).toBe('שיעור ניסיון');
    expect(
      (await fake.classify({ business: 'freediving', contacts: [c(0, 'דן בן 30')] }))[0]!.children,
    ).toEqual([]);
    expect(fake.calls).toEqual([5, 1]);
  });
});
