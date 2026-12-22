import { describe, expect, it } from 'vitest';
import { GhlStageMapInput, WhatsAppSignupInput } from '../src';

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

describe('GhlStageMapInput', () => {
  it('reads pipeline|stage picks, drops empty ones and reads the won checkbox', () => {
    expect(GhlStageMapInput.parse({ new: 'p1|s1', lost: '', wonOnJoin: 'on' })).toEqual({
      new: 'p1|s1',
      lost: undefined,
      wonOnJoin: true,
    });
    expect(GhlStageMapInput.parse({ joined: 'p1|s3', wonOnJoin: true }).wonOnJoin).toBe(true);
    expect(GhlStageMapInput.parse({ joined: 'p1|s3', wonOnJoin: '1' }).wonOnJoin).toBe(true);
    expect(GhlStageMapInput.parse({ wonOnJoin: undefined }).wonOnJoin).toBe(false);
    expect(() => GhlStageMapInput.parse({ new: 'no-pipe', wonOnJoin: '' })).toThrow();
  });
});
