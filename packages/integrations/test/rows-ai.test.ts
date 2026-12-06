/** Claude reading every row of an upload: only tokenised rows go, only well-formed facts come back, and the fake. */
import { describe, expect, it } from 'vitest';
import {
  ClaudeRowReader,
  FakeRowReader,
  parseRowReadings,
  type RowsForReading,
} from '../src/rows-ai';

const PLACES = { note: 'a free note', pricePlan: 'the subscription', paymentStatus: 'paid or not' };
const batch: RowsForReading = {
  sheetTitle: 'old.xlsx · רשימה',
  kind: 'families',
  columns: [
    { index: 0, header: 'שם הילד', role: 'childFullName' },
    { index: 1, header: 'הערות', role: '' },
  ],
  rows: [
    { id: 's1:0', cells: { 0: 'נועה (6)', 1: 'מחכה לטופס [phone#1]' } },
    { id: 's1:1', cells: { 0: 'יואב' } },
  ],
};

describe('the import brain’s row reader', () => {
  it('keeps only rows that were sent, known places and facts with words', () => {
    const raw = JSON.stringify({
      rows: [
        {
          id: 's1:0',
          facts: [
            { place: 'age', text: '6', column: 0 },
            { place: 'note', text: 'מחכה לטופס', column: 1 },
            { place: 'note', text: '  ', column: 1 },
            { place: 'pricePlan', text: 'כרטיסייה', column: 'x' },
            { place: 'note', text: 4 },
            null,
          ],
        },
        { id: 's1:0', facts: [] },
        { id: 's1:9', facts: [] },
        { id: 's1:1', facts: 'none' },
        { facts: [] },
        null,
      ],
    });
    expect(
      parseRowReadings(raw, new Set(['s1:0', 's1:1']), new Set(['note', 'pricePlan'])),
    ).toEqual([
      {
        id: 's1:0',
        facts: [
          { place: 'note', text: 'מחכה לטופס', column: 1 },
          { place: 'pricePlan', text: 'כרטיסייה', column: null },
        ],
      },
    ]);
    expect(parseRowReadings('nope', new Set(), new Set())).toEqual([]);
    expect(parseRowReadings('null', new Set(), new Set())).toEqual([]);
    expect(parseRowReadings('{"rows":3}', new Set(), new Set())).toEqual([]);
  });

  it('sends one batch as it is (already tokenised) and reads the answer', async () => {
    let sent = '';
    let calls = 0;
    const client = {
      messages: {
        create: async (req: { messages: { content: string }[] }) => {
          calls++;
          sent = req.messages[0]!.content;
          return {
            stop_reason: 'end_turn',
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  rows: [{ id: 's1:0', facts: [{ place: 'note', text: 'מחכה', column: 1 }] }],
                }),
              },
            ],
          };
        },
      },
    };
    const ai = new ClaudeRowReader({ client: client as never });
    expect(ai.name).toContain('claude:');
    expect(
      await ai.read({ business: 'swim school', places: PLACES, batch: { ...batch, rows: [] } }),
    ).toEqual([]);
    expect(calls).toBe(0);
    expect(await ai.read({ business: 'swim school', places: PLACES, batch })).toEqual([
      { id: 's1:0', facts: [{ place: 'note', text: 'מחכה', column: 1 }] },
    ]);
    const body = JSON.parse(sent);
    expect(body.rows).toEqual(batch.rows);
    expect(body.places).toEqual(PLACES);
    expect(sent).toContain('[phone#1]');
  });

  it('gives up quietly when Claude does not finish', async () => {
    const reply = (r: object) => ({ messages: { create: async () => r } }) as never;
    for (const r of [
      { stop_reason: 'max_tokens', usage: { input_tokens: 1, output_tokens: 1 }, content: [] },
      { stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [] },
    ])
      expect(
        await new ClaudeRowReader({ client: reply(r) }).read({
          business: 'swim school',
          places: PLACES,
          batch,
        }),
      ).toEqual([]);
  });

  it('has a stand-in that turns cells without a role into facts', async () => {
    const fake = new FakeRowReader();
    const cols = [
      { index: 0, header: 'שם', role: 'childFullName' },
      { index: 1, header: 'הערות', role: '' },
      { index: 2, header: 'סוג מנוי', role: '' },
      { index: 3, header: 'שולם', role: '' },
      { index: 4, header: 'משהו', role: '' },
      { index: 5, header: 'הערות', role: 'notes' },
      { index: 6, header: 'קבוצה', role: 'group' },
    ];
    const out = await fake.read({
      business: 'swim school',
      places: PLACES,
      batch: {
        ...batch,
        columns: cols,
        rows: [
          { id: 's1:0', cells: { 0: 'נועה', 1: 'א', 2: 'ב', 3: 'כן', 4: 'ד', 5: 'ה', 6: 'ו' } },
        ],
      },
    });
    expect(fake.name).toBe('fake');
    expect(out).toEqual([
      {
        id: 's1:0',
        facts: [
          { place: 'note', text: 'א', column: 1 },
          { place: 'pricePlan', text: 'ב', column: 2 },
          { place: 'paymentStatus', text: 'כן', column: 3 },
          { place: 'note', text: 'ד', column: 4 },
          { place: 'note', text: 'ה', column: 5 },
        ],
      },
    ]);
    const bare = await fake.read({
      business: 'swim school',
      places: { note: 'a note' },
      batch: { ...batch, columns: cols, rows: [{ id: 's1:0', cells: { 2: 'ב' } }] },
    });
    expect(bare[0]?.facts).toEqual([{ place: 'note', text: 'ב', column: 2 }]);
  });
});
