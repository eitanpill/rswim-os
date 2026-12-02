'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SchoolDatabaseNotReady } from '@rswim/db/tenants';
import { enterSchool, leaveSchool } from '@rswim/domain-platform/support';
import { DEV_COOKIE, devCookieValue } from '@/lib/auth/dev';
import { platformAccess, SECOND_FACTOR_PATH } from '@/lib/auth/platform';
import { getSession } from '@/lib/auth/session';
import { db, dbFor } from '@/lib/db';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const setDevCookie = async (value: string) =>
  (await cookies()).set(DEV_COOKIE, value, { path: '/', httpOnly: true, sameSite: 'lax' });

/**
 * Support access: a platform admin enters a school from the console and lands on its owner's home screen. The
 * database work (owner membership for the visit, audit, which school the next token carries) is in
 * `@rswim/domain-platform/support`; here the token is refreshed so the new school applies at once.
 */
export async function enterSchoolAction(fd: FormData): Promise<void> {
  const session = await getSession();
  const access = platformAccess(session);
  if (access === 'secondFactor') redirect(SECOND_FACTOR_PATH);
  if (access !== 'ok' || !session) redirect('/');
  let entered;
  try {
    entered = await enterSchool(
      db(),
      dbFor,
      session.userId,
      String(fd.get('organizationId') ?? ''),
    );
  } catch (e) {
    if (e instanceof SchoolDatabaseNotReady) redirect('/platform?support=notReady');
    throw e;
  }
  if (session.mode === 'dev') {
    await setDevCookie(devCookieValue('platform', entered.organizationId, entered.vertical));
  } else {
    await (await createSupabaseServerClient())?.auth.refreshSession();
  }
  redirect(entered.vertical === 'freediving' ? '/dive' : '/admin');
}

/** Ends the visit: the owner membership it added goes away, and the admin is back on the console. */
export async function leaveSchoolAction(): Promise<void> {
  const session = await getSession();
  if (!session) redirect('/login');
  if (session.orgId) await leaveSchool(db(), dbFor, session.userId, session.orgId);
  if (session.mode === 'dev') {
    if (session.isPlatformAdmin) await setDevCookie(devCookieValue('platform'));
  } else {
    await (await createSupabaseServerClient())?.auth.refreshSession();
  }
  redirect(session.isPlatformAdmin ? '/platform' : '/');
}
