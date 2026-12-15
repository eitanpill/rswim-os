import { describe, expect, it } from 'vitest';
import { WhatsAppSignupInput } from '../src';

describe('WhatsAppSignupInput', () => {
  const base = { code: 'abcd-code', phoneNumberId: '1234567', businessAccountId: '7654321' };

  it('reads the coexistence flag from a form or a boolean, off by default', () => {
    expect(WhatsAppSignupInput.parse(base).coexistence).toBe(false);
    expect(WhatsAppSignupInput.parse({ ...base, coexistence: true }).coexistence).toBe(true);
    expect(WhatsAppSignupInput.parse({ ...base, coexistence: 'true' }).coexistence).toBe(true);
    expect(WhatsAppSignupInput.parse({ ...base, coexistence: 'on' }).coexistence).toBe(true);
    expect(WhatsAppSignupInput.parse({ ...base, coexistence: 'false' }).coexistence).toBe(false);
    expect(WhatsAppSignupInput.parse({ ...base, coexistence: '' }).coexistence).toBe(false);
  });

  it("refuses ids that are not Meta's digits", () => {
    expect(WhatsAppSignupInput.safeParse({ ...base, phoneNumberId: 'abc' }).success).toBe(false);
    expect(WhatsAppSignupInput.safeParse({ ...base, businessAccountId: '12' }).success).toBe(false);
  });
});
