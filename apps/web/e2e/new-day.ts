/**
 * The E2E database is built for one day: today's lessons, arrivals and month are those of the day the seed ran on,
 * and the suite reads them for several minutes after. A run that starts in the last minutes of the day in Israel
 * would cross midnight on yesterday's data, so it waits for the new day before it builds the database.
 */

/** A run that starts this close to midnight waits: longer than the suite takes from the seed to its last test. */
const LAST_MINUTES = 10;
/** Past midnight by this much, so the database's clock has turned the day as well. */
const MARGIN_MS = 5_000;
/** The longest such wait, which the web server's start-up timeout allows for. */
export const LONGEST_WAIT_MS = LAST_MINUTES * 60_000 + MARGIN_MS;

/**
 * How long to wait before building the database: until just after midnight in Israel when `now` falls in the last
 * minutes of the day there, and no time at all otherwise.
 */
export function msUntilNewDay(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const sinceMidnight =
    (part('hour') * 3600 + part('minute') * 60 + part('second')) * 1000 + now.getMilliseconds();
  const left = 24 * 3_600_000 - sinceMidnight;
  return left <= LAST_MINUTES * 60_000 ? left + MARGIN_MS : 0;
}
