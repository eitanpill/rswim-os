/**
 * Supabase Auth refusals from the forms that send an email (sign-up, "send the link again", "forgot my password").
 *
 * Supabase only refuses to send where it would have sent, so showing the refusal as it is tells the asker something
 * about the address they typed. Each form therefore answers `just_sent` the way it answers a send: the email went out
 * less than a minute ago, so "check your inbox" is still true.
 */
export type EmailRefusal =
  /** A second email to one address inside the minute Supabase leaves between two. */
  | 'just_sent'
  /** The project's hourly allowance of emails is used up: nothing went out. */
  | 'send_limit'
  | 'other';

type AuthErrorLike = { code?: string; message?: string };

const JUST_SENT = /security purposes|after \d+ seconds/i;

export function emailRefusal(error: AuthErrorLike): EmailRefusal {
  if (JUST_SENT.test(error.message ?? '')) return 'just_sent';
  if (error.code === 'over_email_send_rate_limit') return 'send_limit';
  return 'other';
}
