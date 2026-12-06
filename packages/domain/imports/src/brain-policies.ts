/**
 * The smart import and the brain (stage 4). What the plan guessed without being sure becomes a question for the owner,
 * on the review screen and on her WhatsApp ("כן 12" / "לא 12"): two rows joined by the parent's name alone, and an
 * instructor read from a first name in a group's name. After saving, what is still missing is counted for her. Pure.
 */
import type { SetupPlan } from './setup-policies';
import type { SmartPlan, SmartSheet } from './smart-policies';

/** At most this many questions for one import: past that, the review screen is the place. */
export const IMPORT_MAX_QUESTIONS = 10;

export interface ImportQuestion {
  about: 'join' | 'staff';
  /** A joining's key (`name:<row>`), or a group's key (`g:<text>`). */
  key: string;
  summary: { code: string; params: Record<string, string | number> };
}

const title = (s: Pick<SmartSheet, 'fileName' | 'sheetName'> | undefined) =>
  s ? (s.sheetName ?? s.fileName) : '';

/** The draft's guesses the owner should confirm, in the order the screen shows them. */
export function importQuestions(
  plan: Pick<SmartPlan, 'merges'>,
  setup: Pick<SetupPlan, 'groups'> | null,
  sheets: readonly Pick<SmartSheet, 'key' | 'fileName' | 'sheetName'>[],
  keepApart: ReadonlySet<string>,
): ImportQuestion[] {
  const byKey = new Map(sheets.map((s) => [s.key, s]));
  const out: ImportQuestion[] = [];
  for (const m of plan.merges) {
    // A second parent's phone is certain; a parent's name or a shared child is a guess.
    if (m.why === 'secondParent' || keepApart.has(m.key)) continue;
    out.push({
      about: 'join',
      key: m.key,
      summary: {
        code: 'copilot.summary.importJoin',
        params: { into: m.into, sheet: title(byKey.get(m.sheet)), row: m.row },
      },
    });
  }
  for (const g of setup?.groups ?? []) {
    // Only a group the import opens gets an instructor from it.
    if (g.groupId || g.off || g.missing.length || !g.staffWord || !g.staffName) continue;
    out.push({
      about: 'staff',
      key: g.key,
      summary: {
        code: 'copilot.summary.importStaff',
        params: { group: g.name, word: g.staffWord, staff: g.staffName },
      },
    });
  }
  return out.slice(0, IMPORT_MAX_QUESTIONS);
}

/** What a saved import still lacks, as counts and a few names each. */
export interface ImportNeeds {
  noPhone: { count: number; names: string[] };
  noGroup: { count: number; names: string[] };
  idleStaff: { count: number; names: string[] };
}

/** How many names each line of "what is still missing" shows. */
export const IMPORT_NEEDS_NAMES = 5;

export function needsFrom(rows: {
  noPhone: readonly string[];
  noGroup: readonly string[];
  idleStaff: readonly string[];
}): ImportNeeds {
  const line = (names: readonly string[]) => ({
    count: names.length,
    names: names.slice(0, IMPORT_NEEDS_NAMES),
  });
  return {
    noPhone: line(rows.noPhone),
    noGroup: line(rows.noGroup),
    idleStaff: line(rows.idleStaff),
  };
}

/**
 * The follow-ups the brain proposes after saving: the app's link to the families with a phone, and a new standing
 * order to those that have none, when the business's processor takes standing orders.
 */
export function followups(c: {
  withPhone: number;
  unsigned: number;
  standingOrders: boolean;
}): { what: 'invite' | 'mandate'; count: number }[] {
  const out: { what: 'invite' | 'mandate'; count: number }[] = [];
  if (c.withPhone > 0) out.push({ what: 'invite', count: c.withPhone });
  if (c.standingOrders && c.unsigned > 0) out.push({ what: 'mandate', count: c.unsigned });
  return out;
}
