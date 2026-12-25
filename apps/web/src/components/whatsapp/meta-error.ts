/**
 * What Meta's refusal means, for the owner: the connection's last error is Meta's own text ("Meta Cloud API 400:
 * {"error":{"message":"(#131037) ...","code":131037,...}}"), which says nothing to someone running a swim school. The
 * page shows a plain sentence for the codes an owner can act on, and keeps Meta's text folded under it for support.
 */
export const META_ERROR_KEYS = {
  131037: 'displayName',
  131030: 'notAllowedRecipient',
  131047: 'windowClosed',
  131026: 'undeliverable',
  131042: 'payment',
  131031: 'locked',
  368: 'locked',
  131056: 'tooMany',
  130429: 'tooMany',
  132001: 'templateMissing',
  132015: 'templatePaused',
  133010: 'notRegistered',
  190: 'tokenExpired',
} as const;

export type MetaErrorKey = (typeof META_ERROR_KEYS)[keyof typeof META_ERROR_KEYS] | 'other';

/** The code in Meta's answer ("code":131037, or "(#131037)" in its message), read from the stored error text. */
export function metaErrorCode(lastError: string): number | null {
  const m = /"code"\s*:\s*(\d+)/.exec(lastError) ?? /\(#(\d+)\)/.exec(lastError);
  return m?.[1] ? Number(m[1]) : null;
}

export function metaErrorKey(lastError: string): MetaErrorKey {
  const code = metaErrorCode(lastError);
  return (code !== null && META_ERROR_KEYS[code as keyof typeof META_ERROR_KEYS]) || 'other';
}
