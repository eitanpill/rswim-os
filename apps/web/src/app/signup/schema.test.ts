import { describe, expect, it } from 'vitest';
import { SignupInput } from './schema';

const base = { email: 'owner@example.test', password: 'fake-password-1', terms: 'on' };

describe('the owner sign-up form', () => {
  it('needs a first and a last name and a phone, kept as +972', () => {
    const ok = SignupInput.safeParse({ ...base, name: 'דנה בדיקה', phone: '050-000-0001' });
    expect(ok.success && ok.data.phone).toBe('+972500000001');
    const bad = SignupInput.safeParse({ ...base, name: 'דנה', phone: '123' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.message).sort()).toEqual([
      'account.signup.errors.fullName',
      'account.signup.errors.phone',
    ]);
    expect(SignupInput.safeParse({ ...base, name: 'דנה בדיקה' }).success).toBe(false);
  });
});
