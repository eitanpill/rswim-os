import { describe, expect, it } from 'vitest';
import { emailRefusal } from './email-errors';

describe('emailRefusal', () => {
  it('knows the minute between two emails to one address', () => {
    expect(
      emailRefusal({
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this after 37 seconds.',
      }),
    ).toBe('just_sent');
    // An older server sends the sentence without a code.
    expect(emailRefusal({ message: 'You can only request this after 5 seconds' })).toBe(
      'just_sent',
    );
  });

  it("knows the project's hourly allowance", () => {
    expect(
      emailRefusal({ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' }),
    ).toBe('send_limit');
  });

  it('leaves everything else as a failure', () => {
    expect(emailRefusal({ code: 'over_request_rate_limit', message: 'Request rate limit' })).toBe(
      'other',
    );
    expect(emailRefusal({ code: 'user_already_exists', message: 'User already registered' })).toBe(
      'other',
    );
    expect(emailRefusal({})).toBe('other');
  });
});
