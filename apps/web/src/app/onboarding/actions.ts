'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { asUser } from '@rswim/db';
import { ACCOUNT_PERSONAS } from '@rswim/db/personas';
import { getTranslations } from 'next-intl/server';
import { toE164IL } from '@rswim/contracts';
import {
  createSchool,
  CreateSchoolInput,
  myContactPhone,
  provisionSchool,
  setMyContactPhone,
} from '@rswim/domain-platform';
import { DEV_COOKIE, devCookieValue, signupCookieValue, signupUserId } from '@/lib/auth/dev';
import { getSession } from '@/lib/auth/session';
import { db, router, withSignedIn } from '@/lib/db';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';
import { createSupabaseServerClient } from '@/lib/supabase/server';

/**
 * Opens a new school with the signed-in user as its owner, adds its defaults as that owner, switches the session
 * into it, and lands on the onboarding checklist.
 */
export async function createSchoolAction(_: FormState, fd: FormData): Promise<FormState> {
  let orgId = '';
  const vertical = fd.get('vertical') === 'freediving' ? 'freediving' : 'swim';
  // Whoever opens a school leaves a phone (Pit 2026-12-30): sign-up asks it; an account without one gives it here.
  let ownerPhone: string | null = null;
  if (!(await withSignedIn((tx) => myContactPhone(tx)))) {
    ownerPhone = toE164IL(String(fd.get('ownerPhone') ?? ''));
    if (!ownerPhone) {
      const t = await getTranslations();
      return {
        ok: false,
        errors: { ownerPhone: t('platform.signup.errors.ownerPhone') },
        message: t('forms.fixErrors'),
      };
    }
  }
  const state = await runForm(
    fd,
    CreateSchoolInput,
    async (tx, _ctx, input) => {
      if (ownerPhone) await setMyContactPhone(tx, ownerPhone);
      return (orgId = await createSchool(tx, input));
    },
    { scope: 'user' },
  );
  if (!state.ok) return state;

  const session = await getSession();
  if (!session) redirect('/login');
  // A school that gets its own database has its defaults added there, once the worker has made it.
  if (!(await router().isDedicated(orgId))) {
    await asUser(db(), { sub: session.userId, org_id: orgId }, (tx) =>
      provisionSchool(tx, { orgId, userId: session.userId }),
    );
  }
  if (session.mode === 'dev') {
    // Only the newcomer persona and a fake sign-up can hold a business they opened; other demo personas stay in the
    // demo school.
    const jar = await cookies();
    const signedUp = signupUserId(jar.get(DEV_COOKIE)?.value) === session.userId;
    if (!signedUp && session.userId !== ACCOUNT_PERSONAS.newcomer.userId) redirect('/');
    const value = signedUp
      ? signupCookieValue(session.userId, orgId, vertical)
      : devCookieValue('newcomer', orgId, vertical);
    jar.set(DEV_COOKIE, value, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
    });
  } else {
    // The database set the user's active school; a fresh token carries it.
    await (await createSupabaseServerClient())?.auth.refreshSession();
  }
  // Last step of sign-up: the card the subscription is paid with after the trial (it can wait); then a freediving
  // club works in /dive and a swim school starts on its setup checklist.
  redirect('/billing/card');
}
