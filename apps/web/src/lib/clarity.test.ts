import { describe, expect, it } from 'vitest';
import { clarityProjectId } from './clarity';
import { contentSecurityPolicy } from './security-headers';

describe('clarityProjectId', () => {
  it('is off without a valid id', () => {
    expect(clarityProjectId({})).toBeNull();
    expect(clarityProjectId({ CLARITY_PROJECT_ID: '' })).toBeNull();
    expect(clarityProjectId({ CLARITY_PROJECT_ID: 'ab"c);alert(1' })).toBeNull();
  });
  it('reads a project id', () => {
    expect(clarityProjectId({ CLARITY_PROJECT_ID: ' u1a2b3c4d5 ' })).toBe('u1a2b3c4d5');
  });
  it('opens the content policy to Clarity only when set', () => {
    const base = { NODE_ENV: 'production' };
    expect(contentSecurityPolicy(base)).not.toContain('clarity.ms');
    const on = contentSecurityPolicy({ ...base, CLARITY_PROJECT_ID: 'u1a2b3c4d5' });
    expect(on).toMatch(/script-src [^;]*https:\/\/www\.clarity\.ms/);
    expect(on).toMatch(/connect-src [^;]*https:\/\/\*\.clarity\.ms/);
  });
});
