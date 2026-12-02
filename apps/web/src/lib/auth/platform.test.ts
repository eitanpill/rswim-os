import { describe, expect, it } from 'vitest';
import { platformAccess } from './platform';
import type { Session } from './types';

const base: Session = {
  userId: 'u',
  orgId: null,
  role: null,
  permissions: [],
  isPlatformAdmin: true,
  mode: 'supabase',
};

describe('platformAccess', () => {
  it('lets in a platform admin only after the second factor', () => {
    expect(platformAccess({ ...base, secondFactor: true })).toBe('ok');
    expect(platformAccess({ ...base, secondFactor: false })).toBe('secondFactor');
    expect(platformAccess(base)).toBe('secondFactor');
  });
  it('keeps everyone else out, second factor or not', () => {
    expect(platformAccess({ ...base, isPlatformAdmin: false, secondFactor: true })).toBe(
      'notAdmin',
    );
    expect(platformAccess(null)).toBe('notAdmin');
  });
  it('passes dev sign-in, which production refuses', () => {
    expect(platformAccess({ ...base, mode: 'dev' })).toBe('ok');
  });
});
