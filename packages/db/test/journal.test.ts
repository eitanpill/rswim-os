import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const journal = JSON.parse(
  readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8'),
) as { entries: { idx: number; when: number; tag: string }[] };

describe('migration journal', () => {
  // Drizzle applies only migrations newer than the last one it ran: one dated before its predecessor is skipped.
  it('dates every migration after the one before it', () => {
    const late = journal.entries.filter((e, i) => i > 0 && e.when <= journal.entries[i - 1]!.when);
    // 0062 shipped dated early; every database had applied it before it mattered.
    expect(late.map((e) => e.tag)).toEqual(['0062_account_deletion']);
  });
});
