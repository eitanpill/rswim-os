import { describe, expect, it } from 'vitest';
import { msUntilNewDay } from './new-day';

describe('an E2E run that starts just before midnight in Israel', () => {
  it('waits for the new day, a few seconds past midnight', () => {
    // 21:57 UTC on 30 November is 23:57 in Israel (winter time): three minutes and the margin.
    expect(msUntilNewDay(new Date('2026-11-30T21:57:00Z'))).toBe(185_000);
    // In summer time midnight in Israel is 21:00 UTC.
    expect(msUntilNewDay(new Date('2026-07-01T20:59:30.250Z'))).toBe(34_750);
    expect(msUntilNewDay(new Date('2026-11-30T21:50:00Z'))).toBe(605_000);
  });

  it('does not wait the rest of the day', () => {
    expect(msUntilNewDay(new Date('2026-11-30T21:49:59Z'))).toBe(0);
    expect(msUntilNewDay(new Date('2026-11-30T22:00:00Z'))).toBe(0);
    expect(msUntilNewDay(new Date('2026-11-30T08:30:00Z'))).toBe(0);
    // Midnight in UTC is the middle of the night in Israel.
    expect(msUntilNewDay(new Date('2026-11-30T23:57:00Z'))).toBe(0);
  });
});
