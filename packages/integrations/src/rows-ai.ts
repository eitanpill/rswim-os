/**
 * Claude reading every row of an upload (the import brain, stage ב׳ 1b). It gets batches of rows whose phones, emails
 * and ID numbers were already replaced by tokens ([phone#1]) in the code, each column with what it already is (a field
 * of the sheet's kind, or a place in the system), and says, row by row, what the row tells beyond those columns: a
 * free-text note split into facts, a subscription written in a name cell, a preferred day, an age. Each fact names its
 * place in the system. The owner reviews every fact before anything is saved.
 */
import { AI_MODEL_FOR } from '@rswim/contracts';
import Anthropic from '@anthropic-ai/sdk';
import { reportUsage } from './usage';

export interface RowsForReading {
  sheetTitle: string;
  kind: string;
  columns: { index: number; header: string; role: string }[];
  rows: { id: string; cells: Record<string, string> }[];
}

export interface RowReading {
  id: string;
  facts: { place: string; text: string; column: number | null }[];
}

export interface RowReader {
  readonly name: string;
  read(input: {
    business: string;
    /** Every place the system holds (place → what it is). */
    places: Record<string, string>;
    batch: RowsForReading;
  }): Promise<RowReading[]>;
}

const SYSTEM = `You help an Israeli swim school or freediving club move its people from the previous system (a
hand-kept Excel workbook, a Google sheet, an export) to a new one. Code has already read each sheet's columns: every
column comes with its header and its "role", the field of the sheet's kind or the place in the system it was put in
("" = nothing). You get a batch of rows of one sheet; each row has an id and its filled cells by column index. Phones,
emails and ID numbers were replaced by tokens such as [phone#3]; the same token is the same value everywhere. Never
guess what is behind a token.

For each row, list the facts it tells that its columns' roles do not already hold, each with the place it belongs to
(one of "places"): a free-text note split into separate facts ("מחכה לטופס הבריאות של האחות" is a consent fact,
"מעדיפים ימי שלישי" a preferredTime fact, "שילמו עד דצמבר" a paymentStatus fact, "כרטיסייה 10" a pricePlan fact), an
age or a class written inside a name cell ("נועה (6)" is an age fact), a second child or a sibling mentioned in a
note (a child fact), a waiting list remark, a private lesson. A cell whose column already has a role is already
handled: add a fact for it only when the cell says more than that role takes (a group cell "שלישי 17:00 + פרטי" also
tells a privateLesson). "text" is the fact in short plain Hebrew, in the owner's own words where possible, with any
token kept as it is. "column" is the column the fact came from, or null. A row that tells nothing more gets an empty
list. Leave out rows you have nothing for.`;

export class ClaudeRowReader implements RowReader {
  readonly name: string;
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(opts: { apiKey?: string; model?: string; client?: Anthropic } = {}) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
    this.model = opts.model ?? AI_MODEL_FOR.import_sheets;
    this.name = `claude:${this.model}`;
  }

  async read(input: {
    business: string;
    places: Record<string, string>;
    batch: RowsForReading;
  }): Promise<RowReading[]> {
    if (input.batch.rows.length === 0) return [];
    const placeNames = Object.keys(input.places);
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
            required: ['rows'],
            properties: {
              rows: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['id', 'facts'],
                  properties: {
                    id: { type: 'string' },
                    facts: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['place', 'text', 'column'],
                        properties: {
                          place: { type: 'string', enum: placeNames },
                          text: { type: 'string' },
                          column: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
                        },
                      },
                    },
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
            places: input.places,
            sheet: input.batch.sheetTitle,
            kind: input.batch.kind,
            columns: input.batch.columns,
            rows: input.batch.rows,
          }),
        },
      ],
    });
    reportUsage(this.model, response.usage);
    if (response.stop_reason !== 'end_turn') return [];
    const text = response.content.find((b) => b.type === 'text');
    if (!text || text.type !== 'text') return [];
    return parseRowReadings(
      text.text,
      new Set(input.batch.rows.map((r) => r.id)),
      new Set(placeNames),
    );
  }
}

/** Keeps only rows that were sent, places that exist, and facts with words; one entry per row. */
export function parseRowReadings(
  raw: string,
  ids: ReadonlySet<string>,
  places: ReadonlySet<string>,
): RowReading[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = (parsed as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(list)) return [];
  const out: RowReading[] = [];
  const seen = new Set<string>();
  for (const item of list as { id?: unknown; facts?: unknown }[]) {
    if (typeof item?.id !== 'string' || !ids.has(item.id) || seen.has(item.id)) continue;
    if (!Array.isArray(item.facts)) continue;
    seen.add(item.id);
    const facts: RowReading['facts'] = [];
    for (const f of item.facts as { place?: unknown; text?: unknown; column?: unknown }[]) {
      if (typeof f?.place !== 'string' || !places.has(f.place)) continue;
      if (typeof f.text !== 'string' || !f.text.trim()) continue;
      facts.push({
        place: f.place,
        text: f.text,
        column: typeof f.column === 'number' ? f.column : null,
      });
    }
    out.push({ id: item.id, facts });
  }
  return out;
}

/**
 * A stand-in for demos and tests (`RSWIM_IMPORT_AI_FAKE=1`): every filled cell of a column with no role or of a notes
 * column becomes a fact, and one whose header names a place by a plain word goes there, so the whole flow runs without a model.
 */
export class FakeRowReader implements RowReader {
  readonly name = 'fake';

  async read(input: {
    business: string;
    places: Record<string, string>;
    batch: RowsForReading;
  }): Promise<RowReading[]> {
    const placeOf = (header: string) =>
      /הער|note/i.test(header)
        ? 'note'
        : /מנוי|כרטיסי|plan/i.test(header)
          ? 'pricePlan'
          : /שולם|paid/i.test(header)
            ? 'paymentStatus'
            : 'note';
    return input.batch.rows.map((row) => ({
      id: row.id,
      facts: input.batch.columns
        .filter((c) => (!c.role || c.role === 'notes') && row.cells[String(c.index)])
        .map((c) => ({
          place: placeOf(c.header) in input.places ? placeOf(c.header) : 'note',
          text: row.cells[String(c.index)] as string,
          column: c.index,
        })),
    }));
  }
}
