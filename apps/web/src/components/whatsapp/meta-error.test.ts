import { describe, expect, it } from 'vitest';
import { metaErrorCode, metaErrorKey } from './meta-error';

const stored = (code: number) =>
  `Meta Cloud API 400: {"error":{"message":"(#${code}) something","code":${code},"type":"OAuthException"}}`;

describe('metaErrorKey', () => {
  it('reads the code from Meta’s answer and names what the owner can do', () => {
    expect(metaErrorCode(stored(131037))).toBe(131037);
    expect(metaErrorKey(stored(131037))).toBe('displayName');
    expect(metaErrorKey(stored(131047))).toBe('windowClosed');
  });
  it('reads a cut answer by the code in its message', () => {
    expect(metaErrorKey('Meta Cloud API 400: {"error":{"message":"(#190) Error validating')).toBe(
      'tokenExpired',
    );
  });
  it('falls back for an unknown code or no code', () => {
    expect(metaErrorKey(stored(1))).toBe('other');
    expect(metaErrorKey('fetch failed')).toBe('other');
  });
});
