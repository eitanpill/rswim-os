/**
 * Claude reading an upload from the previous system (the smart import): for each sheet it sees the file and sheet
 * names, the column headers and two sample values per column with every digit masked, never whole rows. It says what
 * the sheet holds (one of the kinds offered, or "skip"), which column is which field, and why, in a short Hebrew
 * sentence the owner reads. The owner confirms or corrects all of it before anything is saved.
 */
import { AI_MODEL_FOR } from '@rswim/contracts';
import Anthropic from '@anthropic-ai/sdk';
import { maskSample, type ColumnForSuggestion } from './columns';
import { reportUsage } from './usage';

export interface SheetForReading {
  index: number;
  fileName: string;
  sheetName: string | null;
  rowCount: number;
  columns: ColumnForSuggestion[];
}

export interface SheetReading {
  index: number;
  /** One of the kinds offered, or 'skip'. */
  kind: string;
  /** Column index → field of that kind ('' = none). */
  columns: Record<string, string>;
  /** A short Hebrew sentence for the owner: what the sheet looks like and how that was told. */
  why: string;
  /** Column index → the place in the system it belongs to, for columns that are no field of the kind. */
  elsewhere: Record<string, string>;
}

export interface SheetReader {
  readonly name: string;
  read(input: {
    /** What the business is ("swim school" or "freediving club"), for context. */
    business: string;
    /** kind → its fields. */
    kinds: Record<string, readonly string[]>;
    /** Every place the system holds (place → what it is), for columns that are no field of the kind. */
    places?: Record<string, string>;
    sheets: SheetForReading[];
  }): Promise<SheetReading[]>;
}

const SYSTEM = `You help an Israeli swim school or freediving club move from its previous system (an export from
software such as Arbox, a hand-kept Excel workbook, a Google sheet) to a new one. You get every sheet of the upload:
its file name, sheet name, how many rows it has, and each column's header with up to two sample values (digits are
masked as #). Headers and values are mostly Hebrew.

For each sheet decide what it holds: one of the kinds offered, or "skip" when it holds none of them (a price list,
a summary, payments without people, an empty template). Then map its columns to that kind's fields: each column to the
one field it holds, or "" when none or when you are unsure; each field at most once. Field meanings: parent* = the
paying parent or guardian, parent2* = a second parent, child* = the child who swims, *FullName = first and last name
in one cell, balance = money the family owes, level = swimming or certification level, group = the class or group
name, certLevel = freediving certification level, employmentType = employee or self-employed. "mandates" is the
list of standing orders (הוראות קבע) a payment processor already charges each month: amount = the monthly sum,
chargeDay = the day of the month, cardLast4 = the card's last digits, reference = the processor's number for the
standing order, status = whether it is still active. A sheet named after a group or a weekday and hour (for example
"ג' 17:00") usually lists that group's children. Headers "#1", "#2", … mean the sheet had no header row: read those
columns by their samples (a Hebrew sign-up list usually goes child's name, parent's name, email, phone). A column
headed "קבוצה" may have been filled from the section rows of a roster (a day, an hour and the group's name): it is
the group. A sheet of names by weekday and hour without phones or emails is a timetable: skip it.

"places" lists everything the system holds. For each column that is no field of the chosen kind, say in "elsewhere"
which place it belongs to (for example a subscription type is "pricePlan", a paid tick is "paymentStatus", an age is
"age", a health declaration is "consent"), or "" when none fits. Map a column either to a field or to a place, never
both.

"why" is one short Hebrew sentence for the business owner, in plain words, saying what the sheet looks like and what
gave it away (for example: "רשימת ילדים והורים: יש עמודות של שם ילד, שם הורה וטלפון."). Never repeat sample values in it.`;

export class ClaudeSheetReader implements SheetReader {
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
    kinds: Record<string, readonly string[]>;
    places?: Record<string, string>;
    sheets: SheetForReading[];
  }): Promise<SheetReading[]> {
    if (input.sheets.length === 0) return [];
    const kindNames = Object.keys(input.kinds);
    const placeNames = Object.keys(input.places ?? {});
    const allFields = [...new Set(Object.values(input.kinds).flat())];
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
            required: ['sheets'],
            properties: {
              sheets: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['index', 'kind', 'why', 'columns', 'elsewhere'],
                  properties: {
                    index: { type: 'integer' },
                    kind: { type: 'string', enum: [...kindNames, 'skip'] },
                    why: { type: 'string' },
                    columns: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['index', 'field'],
                        properties: {
                          index: { type: 'integer' },
                          field: { type: 'string', enum: ['', ...allFields] },
                        },
                      },
                    },
                    elsewhere: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['index', 'place'],
                        properties: {
                          index: { type: 'integer' },
                          place: { type: 'string', enum: ['', ...placeNames] },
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
            kinds: input.kinds,
            places: input.places ?? {},
            sheets: input.sheets.map((s) => ({
              index: s.index,
              fileName: s.fileName,
              sheetName: s.sheetName,
              rows: s.rowCount,
              columns: s.columns.map((c) => ({
                index: c.index,
                header: c.header,
                samples: c.samples.map(maskSample),
              })),
            })),
          }),
        },
      ],
    });
    reportUsage(this.model, response.usage);
    if (response.stop_reason !== 'end_turn') return [];
    const text = response.content.find((b) => b.type === 'text');
    if (!text || text.type !== 'text') return [];
    return parseSheetReadings(
      text.text,
      input.kinds,
      new Set(input.sheets.map((s) => s.index)),
      new Set(placeNames),
    );
  }
}

/** Keeps only what was asked: known sheets, offered kinds, fields of the chosen kind, a short reason. */
export function parseSheetReadings(
  raw: string,
  kinds: Record<string, readonly string[]>,
  indexes: ReadonlySet<number>,
  places: ReadonlySet<string> = new Set(),
): SheetReading[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = (parsed as { sheets?: unknown }).sheets;
  if (!Array.isArray(list)) return [];
  const out: SheetReading[] = [];
  const seen = new Set<number>();
  for (const item of list as {
    index?: unknown;
    kind?: unknown;
    why?: unknown;
    columns?: unknown;
    elsewhere?: unknown;
  }[]) {
    if (typeof item.index !== 'number' || !indexes.has(item.index) || seen.has(item.index))
      continue;
    const kind = typeof item.kind === 'string' && (item.kind in kinds || item.kind === 'skip');
    if (!kind) continue;
    seen.add(item.index);
    const fields = new Set(kinds[item.kind as string] ?? []);
    const columns: Record<string, string> = {};
    if (Array.isArray(item.columns)) {
      for (const c of item.columns as { index?: unknown; field?: unknown }[]) {
        if (typeof c.index === 'number' && typeof c.field === 'string' && fields.has(c.field)) {
          columns[String(c.index)] = c.field;
        }
      }
    }
    const elsewhere: Record<string, string> = {};
    if (Array.isArray(item.elsewhere)) {
      for (const c of item.elsewhere as { index?: unknown; place?: unknown }[]) {
        if (typeof c.index !== 'number' || typeof c.place !== 'string') continue;
        if (places.has(c.place) && !(String(c.index) in columns))
          elsewhere[String(c.index)] = c.place;
      }
    }
    out.push({
      index: item.index,
      kind: item.kind as string,
      columns,
      elsewhere,
      why: typeof item.why === 'string' ? item.why.slice(0, 300) : '',
    });
  }
  return out;
}

/**
 * A stand-in for demos and tests (`RSWIM_IMPORT_AI_FAKE=1`): it reads the sheet's name and headers by simple words,
 * the way Claude would on a clear file, so the whole flow runs without a model.
 */
export class FakeSheetReader implements SheetReader {
  readonly name = 'fake';

  async read(input: {
    business: string;
    kinds: Record<string, readonly string[]>;
    sheets: SheetForReading[];
  }): Promise<SheetReading[]> {
    return input.sheets.map((s) => {
      const text = [s.sheetName ?? '', s.fileName, ...s.columns.map((c) => c.header)].join(' ');
      const kind =
        /מדריכ|צוות|עובד|staff|coach/i.test(text) && 'staff' in input.kinds
          ? 'staff'
          : /צולל|diver/i.test(text) && 'divers' in input.kinds
            ? 'divers'
            : /ילד|תלמיד|הורה|משפח|child|student|parent/i.test(text) && 'families' in input.kinds
              ? 'families'
              : 'skip';
      return {
        index: s.index,
        kind,
        columns: {},
        elsewhere: {},
        why: kind === 'skip' ? 'לא מצאתי כאן אנשים לייבא.' : 'לפי שמות העמודות והגיליון.',
      };
    });
  }
}
