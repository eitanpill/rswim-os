/**
 * Some of the site's addresses are keys in themselves: a payment page, a personal invite, a companion pass, the link
 * a password reset arrives on. Anything that leaves the site for a log line or for the error tracker goes through
 * here first, so those keys stay out of it. The hosting's own access log still holds the address it served.
 */

/** A path separator, also the way it looks inside another address's query (`next=%2Finvite%2F…`). */
const SEP = '(?:/|%2[Ff])';
/** One path segment: up to the next separator, quote or space. */
const PART = '[^/?#&%\\s"\'<>]+';

// /pay/<key>, /i/<key>, /invite/<key>, /pass/<key>: only where a path starts, so /dive/me/pay/<booking> stays as it is.
const KEY_PAGE = new RegExp(
  `(^|[^\\w/.%-]|://[^/\\s]+)(${SEP}(?:pay|i|invite|pass)${SEP})${PART}`,
  'g',
);
// /api/webhooks/ghl/bridge/<connection>/<key>
const BRIDGE_HOOK = new RegExp(
  `(${SEP}api${SEP}webhooks${SEP}ghl${SEP}bridge${SEP}${PART}${SEP})${PART}`,
  'g',
);
// /api/webhooks/pay/<connection>/<key>
const PAY_HOOK = new RegExp(`(${SEP}api${SEP}webhooks${SEP}pay${SEP}${PART}${SEP})${PART}`, 'g');
// ?token_hash=…, ?code=…, ?invite=…, #access_token=…&refresh_token=…
const KEY_PARAM =
  /([?&#](?:access_token|refresh_token|token_hash|token|code|invite|hub\.verify_token)=)[^&#\s"'<>]+/g;

const SCRUBBED = '[token]';

/** The same text with the key part of every such address replaced by `[token]`. */
export function scrubSecrets(text: string): string {
  return text
    .replace(KEY_PAGE, `$1$2${SCRUBBED}`)
    .replace(BRIDGE_HOOK, `$1${SCRUBBED}`)
    .replace(PAY_HOOK, `$1${SCRUBBED}`)
    .replace(KEY_PARAM, `$1${SCRUBBED}`);
}

const MAX_DEPTH = 10;

function scrubInside(node: unknown, depth: number): void {
  if (depth > MAX_DEPTH || node === null || typeof node !== 'object') return;
  // Plain objects and arrays only: the reporting library keeps its own class instances on an event.
  const proto: unknown = Object.getPrototypeOf(node);
  if (!Array.isArray(node) && proto !== Object.prototype && proto !== null) return;
  const bag = node as Record<string, unknown>;
  for (const key of Object.keys(bag)) {
    const value = bag[key];
    if (typeof value === 'string') {
      const clean = scrubSecrets(value);
      if (clean !== value) bag[key] = clean;
    } else scrubInside(value, depth + 1);
  }
}

/**
 * An error report on its way out (`beforeSend`): every text in it is scrubbed in place: the page address, the trail
 * of clicks and requests before the error, the error's own message.
 */
export function scrubEvent<T>(event: T): T {
  scrubInside(event, 0);
  return event;
}
