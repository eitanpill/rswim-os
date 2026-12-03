'use server';

import { PhoneE164 } from '@rswim/contracts';
import { clubForJoin } from '@rswim/domain-dive';
import { schoolPublic } from '@rswim/domain-platform';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { dbForSlug, withAnon } from '@/lib/db';
import { sendCodeError, sendEmailCodeError, verifyCodeError } from '@/lib/auth/sms-errors';
import { allowCodeCheck, allowCodeRequest } from '@/lib/rate-limit';
import { safeInternalPath } from '@/lib/safe-path';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function signInWithPassword(formData: FormData) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect('/login?error=not_configured');
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get('email') ?? ''),
    password: String(formData.get('password') ?? ''),
  });
  if (error) redirect('/login?error=invalid');
  redirect(safeInternalPath(formData.get('next')));
}

/**
 * The school a visitor came to join (the `join` field carries its slug from the join page): any active swim school
 * (it takes join requests), or a freediving club while it takes sign-ups; otherwise null.
 */
async function joiningClub(v: FormDataEntryValue | null): Promise<string | null> {
  if (typeof v !== 'string' || !/^[a-z0-9-]{2,60}$/.test(v)) return null;
  const school = await withAnon((tx) => schoolPublic(tx, v));
  if (!school) return null;
  if (school.vertical === 'swim') return v;
  const club = await withAnon((tx) => clubForJoin(tx, v), await dbForSlug(v));
  return club?.open ? v : null;
}

/** A personal invite from a business's bot (its token is checked again on the invite's page). */
const inviteOf = (v: FormDataEntryValue | null) =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{24,64}$/.test(v) ? v : null;

const phonePage = (params: Record<string, string | null>) =>
  `/login/phone?${new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => e[1] !== null),
  ).toString()}`;

export async function sendPhoneCode(formData: FormData) {
  const join = await joiningClub(formData.get('join'));
  const invite = inviteOf(formData.get('invite'));
  const phone = PhoneE164.safeParse(String(formData.get('phone') ?? ''));
  if (!phone.success) redirect(phonePage({ error: 'phone', join, invite }));
  if (!(await allowCodeRequest(phone.data)))
    redirect(phonePage({ error: 'sms_wait', join, invite }));
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect(phonePage({ error: 'not_configured', join, invite }));
  // One app for everyone (store launch): a new number becomes an account. Someone with no school yet lands on the
  // front door (/start): the school that has their phone on file, a school's link, or the school search. Supabase's
  // own rate limits and ours (lib/rate-limit.ts) guard the SMS sending.
  const { error } = await supabase.auth.signInWithOtp({
    phone: phone.data,
    options: { shouldCreateUser: true },
  });
  if (error) {
    // The code only (never the number): Sentry and the logs show whether the SMS provider or the limit is the cause.
    console.error('phone sign-in: sending the code failed', {
      code: error.code,
      status: error.status,
    });
    redirect(phonePage({ error: sendCodeError(error.code), join, invite }));
  }
  redirect(phonePage({ phone: phone.data, join, invite }));
}

export async function verifyPhoneCode(formData: FormData) {
  const join = await joiningClub(formData.get('join'));
  const invite = inviteOf(formData.get('invite'));
  const phone = PhoneE164.safeParse(String(formData.get('phone') ?? ''));
  const token = String(formData.get('code') ?? '').trim();
  if (!phone.success) redirect(phonePage({ error: 'phone', join, invite }));
  if (!(await allowCodeCheck(phone.data)))
    redirect(phonePage({ phone: phone.data, error: 'sms_wait', join, invite }));
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect(phonePage({ error: 'not_configured', join, invite }));
  const { error } = await supabase.auth.verifyOtp({ phone: phone.data, token, type: 'sms' });
  if (error)
    redirect(phonePage({ phone: phone.data, error: verifyCodeError(error.code), join, invite }));
  redirect(invite ? `/i/${invite}` : join ? `/join/${join}` : '/');
}

const Email = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** Where a signed-in visitor goes next: back to the club's join link, or home. */
const afterCode = (join: string | null) => (join ? `/join/${join}` : '/');

/**
 * While SMS waits on the provider (`RSWIM_LOGIN_CODE=email`): the same one-time code, by email. A new address becomes
 * an account, like a new phone does; Supabase's email templates must carry `{{ .Token }}`.
 */
export async function sendEmailCode(formData: FormData) {
  const join = await joiningClub(formData.get('join'));
  const email = Email.safeParse(String(formData.get('email') ?? ''));
  if (!email.success) redirect(phonePage({ error: 'email', join, invite: null }));
  if (!(await allowCodeRequest(email.data)))
    redirect(phonePage({ error: 'email_wait', join, invite: null }));
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect(phonePage({ error: 'not_configured', join, invite: null }));
  const { error } = await supabase.auth.signInWithOtp({
    email: email.data,
    options: { shouldCreateUser: true },
  });
  if (error) {
    console.error('email sign-in: sending the code failed', {
      code: error.code,
      status: error.status,
    });
    redirect(phonePage({ error: sendEmailCodeError(error.code), join, invite: null }));
  }
  redirect(phonePage({ email: email.data, join, invite: null }));
}

export async function verifyEmailCode(formData: FormData) {
  const join = await joiningClub(formData.get('join'));
  const email = Email.safeParse(String(formData.get('email') ?? ''));
  const token = String(formData.get('code') ?? '').trim();
  if (!email.success) redirect(phonePage({ error: 'email', join, invite: null }));
  if (!(await allowCodeCheck(email.data)))
    redirect(phonePage({ email: email.data, error: 'sms_wait', join, invite: null }));
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect(phonePage({ error: 'not_configured', join, invite: null }));
  const { error } = await supabase.auth.verifyOtp({ email: email.data, token, type: 'email' });
  if (error)
    redirect(
      phonePage({ email: email.data, error: verifyCodeError(error.code), join, invite: null }),
    );
  redirect(afterCode(join));
}
