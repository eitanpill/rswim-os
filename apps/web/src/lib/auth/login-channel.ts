/**
 * How people who sign in with a one-time code get it: by SMS to their phone (the default), or by email while SMS
 * waits on the provider (`RSWIM_LOGIN_CODE=email`). Same page (`/login/phone`), same links; only the field and the
 * Supabase call change. Phone-only paths (a bot's personal invite, "we found your phone" on `/start`) fall back to
 * the school's join link in email mode.
 */
export type LoginChannel = 'sms' | 'email';

export function loginChannel(env: Record<string, string | undefined> = process.env): LoginChannel {
  return env.RSWIM_LOGIN_CODE?.trim().toLowerCase() === 'email' ? 'email' : 'sms';
}
