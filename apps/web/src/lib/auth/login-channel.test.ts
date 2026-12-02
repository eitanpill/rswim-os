import { describe, expect, it } from 'vitest';
import { loginChannel } from './login-channel';

describe('login channel', () => {
  it('sends codes by SMS unless email is asked for', () => {
    expect(loginChannel({})).toBe('sms');
    expect(loginChannel({ RSWIM_LOGIN_CODE: 'sms' })).toBe('sms');
    expect(loginChannel({ RSWIM_LOGIN_CODE: 'whatever' })).toBe('sms');
  });

  it('switches to email codes with RSWIM_LOGIN_CODE=email', () => {
    expect(loginChannel({ RSWIM_LOGIN_CODE: 'email' })).toBe('email');
    expect(loginChannel({ RSWIM_LOGIN_CODE: ' Email ' })).toBe('email');
  });
});
