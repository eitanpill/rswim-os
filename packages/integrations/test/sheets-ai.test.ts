/** Claude reading an upload for the smart import: masked samples, keeping only well-formed answers, the fake. */
import { describe, expect, it } from 'vitest';
import { ClaudeSheetReader, FakeSheetReader, parseSheetReadings } from '../src/sheets-ai';

const KINDS = { families: ['childFullName', 'phone'], staff: ['fullName', 'phone'] };

describe('the smart import’s sheet reader', () => {
  it('keeps only readings of sheets it was asked about, with offered kinds and their fields', () => {
    const raw = JSON.stringify({
      sheets: [
        {
          index: 0,
          kind: 'families',
          why: 'רשימת ילדים',
          columns: [
            { index: 0, field: 'childFullName' },
            { index: 1, field: 'fullName' },
            { index: 'x', field: 'phone' },
          ],
          elsewhere: [
            { index: 2, place: 'pricePlan' },
            { index: 0, place: 'note' },
            { index: 3, place: 'moon' },
            { index: 'y', place: 'age' },
            { index: 4 },
          ],
        },
        { index: 0, kind: 'staff', why: 'כפול', columns: [] },
        { index: 1, kind: 'divers', why: '', columns: [] },
        { index: 2, kind: 'skip', why: 4 },
        { index: 7, kind: 'staff', why: '', columns: [] },
        { kind: 'staff' },
      ],
    });
    expect(
      parseSheetReadings(raw, KINDS, new Set([0, 1, 2]), new Set(['pricePlan', 'note'])),
    ).toEqual([
      {
        index: 0,
        kind: 'families',
        columns: { 0: 'childFullName' },
        elsewhere: { 2: 'pricePlan' },
        why: 'רשימת ילדים',
      },
      { index: 2, kind: 'skip', columns: {}, elsewhere: {}, why: '' },
    ]);
    expect(parseSheetReadings(raw, KINDS, new Set([0]))[0]?.elsewhere).toEqual({});
    expect(parseSheetReadings('nope', KINDS, new Set([0]))).toEqual([]);
    expect(parseSheetReadings('{"sheets":3}', KINDS, new Set([0]))).toEqual([]);
  });

  it('asks Claude once for every sheet with masked digits, and reads its answer', async () => {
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
                  sheets: [{ index: 0, kind: 'staff', why: 'מדריכים', columns: [] }],
                }),
              },
            ],
          };
        },
      },
    };
    const ai = new ClaudeSheetReader({ client: client as never });
    expect(ai.name).toContain('claude:');
    expect(await ai.read({ business: 'swim school', kinds: KINDS, sheets: [] })).toEqual([]);
    expect(calls).toBe(0);
    const out = await ai.read({
      business: 'swim school',
      kinds: KINDS,
      sheets: [
        {
          index: 0,
          fileName: 'team.xlsx',
          sheetName: 'מדריכים',
          rowCount: 4,
          columns: [{ index: 0, header: 'טלפון', samples: ['050-1234567'] }],
        },
      ],
    });
    expect(out).toEqual([{ index: 0, kind: 'staff', columns: {}, elsewhere: {}, why: 'מדריכים' }]);
    expect(sent).not.toMatch(/\d{3}/);
    expect(sent).toContain('###-#######');
    await ai.read({
      business: 'swim school',
      kinds: KINDS,
      places: { pricePlan: 'the subscription a child is on' },
      sheets: [{ index: 0, fileName: 'a', sheetName: null, rowCount: 1, columns: [] }],
    });
    expect(JSON.parse(sent).places).toEqual({ pricePlan: 'the subscription a child is on' });
  });

  it('gives up quietly when Claude does not finish', async () => {
    const reply = (r: object) => ({ messages: { create: async () => r } }) as never;
    const sheets = [{ index: 0, fileName: 'a', sheetName: null, rowCount: 1, columns: [] }];
    for (const r of [
      { stop_reason: 'max_tokens', usage: { input_tokens: 1, output_tokens: 1 }, content: [] },
      { stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [] },
    ])
      expect(
        await new ClaudeSheetReader({ client: reply(r) }).read({
          business: 'swim school',
          kinds: KINDS,
          sheets,
        }),
      ).toEqual([]);
  });

  it('has a rules-only stand-in for demos', async () => {
    const fake = new FakeSheetReader();
    const s = (index: number, sheetName: string, ...headers: string[]) => ({
      index,
      fileName: 'old.xlsx',
      sheetName,
      rowCount: 1,
      columns: headers.map((header, i) => ({ index: i, header, samples: [] })),
    });
    const out = await fake.read({
      business: 'swim school',
      kinds: KINDS,
      sheets: [
        s(0, 'מדריכים', 'שם'),
        s(1, 'כיתה', 'שם הילד'),
        s(2, 'מחירון', 'מחיר'),
        s(3, 'צוללים', 'שם'),
      ],
    });
    expect(out.map((o) => o.kind)).toEqual(['staff', 'families', 'skip', 'skip']);
    const dive = await fake.read({
      business: 'freediving club',
      kinds: { divers: ['fullName'], staff: ['fullName'] },
      sheets: [s(0, 'צוללים', 'שם')],
    });
    expect(dive[0]?.kind).toBe('divers');
  });
});
