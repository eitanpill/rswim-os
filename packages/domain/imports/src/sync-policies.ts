/**
 * Reading the same Google sheet again (stage ב׳ 4): the school keeps working in its sheet, and the owner asks the
 * system to read it again. What she corrected on the earlier read comes with it, and the review screen says what
 * changed since then: families that are new, children that are new in families already in, and families the earlier
 * reads brought in that the sheet no longer has (shown only: nobody is removed).
 */
import type { GroupMove, PlannedFamily } from './policies';
import { correctSheet, type SmartSheet } from './smart-policies';

/** What an earlier read kept of a sheet once it was saved (its rows are dropped). */
export type KeptSheet = Pick<
  SmartSheet,
  'fileName' | 'sheetName' | 'headers' | 'kind' | 'mapping' | 'by'
>;

const sameHeaders = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((h, i) => h === b[i]);

const sheetId = (s: Pick<SmartSheet, 'fileName' | 'sheetName'>) =>
  `${s.fileName}\u0000${s.sheetName ?? ''}`;

/**
 * The owner's corrections from the earlier read, put on the same tabs of the fresh one. A tab whose headers did not
 * change gets her columns as they were; one whose headers changed keeps only what she said it holds (its columns are
 * guessed afresh). Tabs she did not correct are read as new.
 */
export function carryCorrections(
  fresh: readonly SmartSheet[],
  earlier: readonly KeptSheet[],
): SmartSheet[] {
  const owned = new Map(earlier.filter((s) => s.by === 'owner').map((s) => [sheetId(s), s]));
  return fresh.map((s) => {
    const was = owned.get(sheetId(s));
    if (!was) return s;
    if (sameHeaders(was.headers, s.headers)) {
      return { ...s, kind: was.kind, mapping: { ...was.mapping }, by: 'owner' };
    }
    return correctSheet(s, was.kind, null);
  });
}

export interface SyncChanges {
  /** Families the sheet has that are not in the system yet. */
  newFamilies: number;
  /** Their children. */
  newFamilyChildren: number;
  /** Families already in that the sheet gives a new child. */
  grownFamilies: number;
  /** Those new children. */
  addedChildren: number;
  /** Families already in that the sheet still has. */
  stillThere: number;
  /** Families an earlier read brought in or found that the sheet no longer has. */
  gone: string[];
  /** Children already in who move to another group on saving (and those the owner keeps where they are). */
  moves: GroupMove[];
}

/**
 * What changed since the earlier reads of the same sheet. `earlier` is every family those reads brought in or joined;
 * a family the sheet still has joins its row by phone, so whatever of them no row joined is gone from the sheet.
 */
export function syncChanges(
  families: readonly PlannedFamily[],
  earlier: readonly string[],
): SyncChanges {
  const linked = families.filter((f) => f.householdId);
  const fresh = families.filter((f) => !f.householdId);
  const grown = linked.filter((f) => f.children.length > 0);
  const still = new Set(linked.map((f) => f.householdId as string));
  return {
    newFamilies: fresh.length,
    newFamilyChildren: fresh.reduce((a, f) => a + f.children.length, 0),
    grownFamilies: grown.length,
    addedChildren: grown.reduce((a, f) => a + f.children.length, 0),
    stillThere: still.size,
    gone: [...new Set(earlier)].filter((id) => !still.has(id)),
    moves: linked.flatMap((f) => f.moves ?? []),
  };
}
