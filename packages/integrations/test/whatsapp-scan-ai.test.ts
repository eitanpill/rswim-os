/** Claude's reading of a school's own WhatsApp at setup: masking, keeping only well-formed answers, merging, the fake. */
import { describe, expect, it } from 'vitest';
import {
  ClaudeWhatsappScanReader,
  FakeWhatsappScanReader,
  maskPrivate,
  parseEntries,
  parseScan,
  scanTime,
} from '../src/whatsapp-scan-ai';

/** A Claude client that answers each call with the next text, and keeps what it was sent. */
function stub(texts: string[], stop = 'end_turn') {
  const sent: { model: string; content: string }[] = [];
  const client = {
    messages: {
      async create(req: { model: string; messages: { content: string }[] }) {
        sent.push({ model: req.model, content: req.messages[0]?.content ?? '' });
        return {
          stop_reason: stop,
          usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'text', text: texts.shift() ?? '' }],
        };
      },
    },
  };
  return { client: client as never, sent };
}

describe('the WhatsApp scan’s reader', () => {
  it('sends schemas the API accepts: no enum under a list of types', async () => {
    const schemas: unknown[] = [];
    const client = {
      messages: {
        async create(req: { output_config?: { format?: { schema?: unknown } } }) {
          schemas.push(req.output_config?.format?.schema);
          return { stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: '{}' }] };
        },
      },
    };
    const ai = new ClaudeWhatsappScanReader({ client: client as never });
    await ai.read({
      business: 'swim',
      chats: [{ ref: 1, name: 'x', messages: [{ from: 'them', at: '2026-12-01', text: 'שלום' }] }],
    });
    const bad: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (!node || typeof node !== 'object') return;
      const n = node as Record<string, unknown>;
      if (Array.isArray(n.type) && 'enum' in n) bad.push(path);
      for (const [k, v] of Object.entries(n)) walk(v, `${path}.${k}`);
    };
    expect(schemas.length).toBeGreaterThan(0);
    schemas.forEach((x, i) => walk(x, `#${i}`));
    expect(bad).toEqual([]);
  });

  it('masks phones, ids, cards and emails, keeps hours, ages and prices', () => {
    expect(maskPrivate('תתקשרי 050-123-4567 או a.b@x.co.il, השיעור ב-16:20, 350 ₪, בת 6')).toBe(
      'תתקשרי # או [מייל], השיעור ב-16:20, 350 ₪, בת 6',
    );
    expect(maskPrivate('ת.ז 123456789')).toBe('ת.ז #');
    expect(maskPrivate('x'.repeat(500))).toHaveLength(400);
  });

  it('reads an hour only when it is one', () => {
    expect(scanTime('4:20')).toBe('04:20');
    expect(scanTime(' 16.20 ')).toBe('16:20');
    expect(scanTime('25:00')).toBeNull();
    expect(scanTime('16:61')).toBeNull();
    expect(scanTime('בערב')).toBeNull();
    expect(scanTime(4)).toBeNull();
  });

  it('keeps only children of chats it was sent and well-formed answers', () => {
    const raw = JSON.stringify({
      children: [
        {
          ref: 1,
          firstName: ' נועה ',
          lastName: 'כהן',
          parentName: '',
          status: 'enrolled',
          day: 'ראשון',
          time: '16:20',
          place: ' אפרת ',
          private: false,
        },
        { ref: 1, firstName: 'גיא', status: 'friend', day: 'שבת', time: 'x', private: 'yes' },
        { ref: 9, firstName: 'זר' },
        { ref: 1, firstName: '  ' },
        { ref: '1', firstName: 'מחרוזת' },
      ],
      answers: [
        { question: ' כמה עולה? ', answer: ' 350 ₪ ', at: '2026-11-01' },
        { question: 'בלי תשובה', answer: '' },
        { question: 'בלי תאריך', answer: 'כן', at: 7 },
      ],
    });
    expect(parseScan(raw, new Set([1]))).toEqual({
      children: [
        {
          ref: 1,
          firstName: 'נועה',
          lastName: 'כהן',
          parentName: null,
          status: 'enrolled',
          day: 'ראשון',
          time: '16:20',
          place: 'אפרת',
          private: false,
        },
        {
          ref: 1,
          firstName: 'גיא',
          lastName: null,
          parentName: null,
          status: 'other',
          day: null,
          time: null,
          place: null,
          private: false,
        },
      ],
      answers: [
        { question: 'כמה עולה?', answer: '350 ₪', at: '2026-11-01' },
        { question: 'בלי תאריך', answer: 'כן', at: '' },
      ],
    });
    expect(parseScan('not json', new Set([1]))).toEqual({ children: [], answers: [] });
    expect(parseScan('{}', new Set([1]))).toEqual({ children: [], answers: [] });
  });

  it('keeps at most 40 well-formed merged entries', () => {
    const entries = Array.from({ length: 45 }, (_, i) => ({ question: `ש${i}`, answer: 'ת' }));
    expect(parseEntries(JSON.stringify({ entries: [{ question: 'x' }, ...entries] }))).toHaveLength(
      40,
    );
    expect(parseEntries('nope')).toEqual([]);
    expect(parseEntries('{}')).toEqual([]);
  });

  it('asks the small model to read and the balanced one to merge, sending only masked text', async () => {
    const { client, sent } = stub([
      JSON.stringify({
        children: [
          {
            ref: 0,
            firstName: 'נועה',
            lastName: null,
            parentName: null,
            status: 'enrolled',
            day: 'שני',
            time: '17:00',
            place: null,
            private: false,
          },
        ],
        answers: [],
      }),
      JSON.stringify({ entries: [{ question: 'כמה עולה?', answer: '350' }] }),
    ]);
    const ai = new ClaudeWhatsappScanReader({ client });
    expect(ai.name).toContain('claude:');
    expect(await ai.read({ business: 'swim', chats: [] })).toEqual({ children: [], answers: [] });
    expect(await ai.merge({ business: 'swim', answers: [], known: [] })).toEqual([]);
    const read = await ai.read({
      business: 'swim',
      chats: [
        {
          ref: 0,
          name: 'דנה 0501234567',
          messages: [{ from: 'them', at: '2026-11-01', text: 'הטלפון שלי 0501234567' }],
        },
      ],
    });
    expect(read.children).toHaveLength(1);
    expect(sent[0]?.content).not.toContain('0501234567');
    expect(
      await ai.merge({
        business: 'swim',
        answers: [
          { question: 'ישן', answer: '300', at: '2026-01-01' },
          { question: 'חדש', answer: '350', at: '2026-11-01' },
        ],
        known: ['איפה הבריכה?'],
      }),
    ).toEqual([{ question: 'כמה עולה?', answer: '350' }]);
    expect(sent[0]?.model).not.toBe(sent[1]?.model);
    expect(sent[1]?.content.indexOf('חדש')).toBeLessThan(sent[1]?.content.indexOf('ישן') ?? 0);
  });

  it('fails a read that Claude stopped early, and gives nothing back for no text', async () => {
    const cut = new ClaudeWhatsappScanReader(stub(['{}', '{}'], 'max_tokens'));
    const chat = { ref: 0, name: 'x', messages: [{ from: 'us' as const, at: '', text: 'שלום' }] };
    await expect(cut.read({ business: 'swim', chats: [chat] })).rejects.toThrow(
      'scan_stopped:max_tokens',
    );
    expect(
      await cut.merge({
        business: 'swim',
        answers: [{ question: 'a', answer: 'b', at: '' }],
        known: [],
      }),
    ).toEqual([]);
    const empty = {
      messages: {
        create: async () => ({ stop_reason: 'end_turn', usage: undefined, content: [] }),
      },
    };
    const none = new ClaudeWhatsappScanReader({ client: empty as never });
    expect(await none.read({ business: 'swim', chats: [chat] })).toEqual({
      children: [],
      answers: [],
    });
    expect(
      await none.merge({
        business: 'swim',
        answers: [{ question: 'a', answer: 'b', at: '' }],
        known: [],
      }),
    ).toEqual([]);
  });

  it('the rules-only stand-in finds children, slots and answered questions', async () => {
    const fake = new FakeWhatsappScanReader();
    const out = await fake.read({
      business: 'swim',
      chats: [
        {
          ref: 0,
          name: 'דנה',
          messages: [
            { from: 'them', at: '2026-11-01', text: 'נועה בת 6, אפשר יום ראשון ב-16:20 באפרת?' },
            { from: 'us', at: '2026-11-01', text: 'כן, המחיר 350 לחודש' },
          ],
        },
        {
          ref: 1,
          name: '',
          messages: [{ from: 'them', at: '2026-11-02', text: 'יואב בן 7 רוצה פרטי. הפסקנו' }],
        },
        { ref: 2, name: '', messages: [{ from: 'them', at: '', text: 'גיא בן 5' }] },
      ],
    });
    expect(out.children).toEqual([
      expect.objectContaining({
        firstName: 'נועה',
        status: 'enrolled',
        day: 'ראשון',
        time: '16:20',
        place: 'אפרת',
        parentName: 'דנה',
      }),
      expect.objectContaining({
        firstName: 'יואב',
        status: 'past',
        private: true,
        parentName: null,
      }),
      expect.objectContaining({ firstName: 'גיא', status: 'lead', place: null }),
    ]);
    expect(out.answers).toEqual([
      {
        question: 'נועה בת 6, אפשר יום ראשון ב-16:20 באפרת?',
        answer: 'כן, המחיר 350 לחודש',
        at: '2026-11-01',
      },
    ]);
    expect(await fake.read({ business: 'freediving', chats: [] })).toEqual({
      children: [],
      answers: [],
    });
    expect(fake.calls).toEqual([3, 0]);
    expect(
      await fake.merge({
        answers: [
          { question: 'מחיר?', answer: '300', at: '2026-01-01' },
          { question: 'מחיר?', answer: '350', at: '2026-11-01' },
          { question: 'מחיר?', answer: '320', at: '2026-05-01' },
          { question: 'איפה?', answer: 'אפרת', at: '' },
        ],
        known: [' איפה? '],
      }),
    ).toEqual([{ question: 'מחיר?', answer: '350' }]);
  });
});
