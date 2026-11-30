/** Any site: only the path, the query and the fragment of the result are ever used. */
const SITE = 'https://site.invalid';

/** A backslash (browsers read it as a slash) or a control character (browsers drop tabs and line breaks). */
function hasUnsafeChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/**
 * The page to continue to (after sign-in, after the card page), as a request named it. Anyone can write that value
 * into a link, so it is used only when it is a path on this site, and in the form a browser would read it:
 * `/a/../b` comes back as `/b`. Anything else comes back as `fallback`.
 */
export function safeInternalPath(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string' || value.length > 2048) return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || hasUnsafeChar(value)) return fallback;
  const url = new URL(value, SITE);
  if (url.origin !== SITE) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Dot segments are resolved by now, so a path that climbs into "//elsewhere" shows here.
  return path.startsWith('//') ? fallback : path;
}
