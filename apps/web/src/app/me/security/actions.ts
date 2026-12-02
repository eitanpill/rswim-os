'use server';

import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import type { FormState } from '@/lib/form-state';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const failed = async (key: string): Promise<FormState> => ({
  ok: false,
  errors: {},
  message: (await getTranslations('security'))(key),
});

/**
 * Starts adding the authenticator app: Supabase returns the QR code and the key for this sign-in only. An earlier
 * attempt that was never confirmed is dropped first, so trying again does not pile up half-made factors.
 */
export async function startSecondFactorAction(): Promise<FormState> {
  const session = await getSession();
  if (!session) redirect('/login');
  const supabase = await createSupabaseServerClient();
  if (!supabase) return failed('unavailable');
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of list?.all ?? []) {
    if (f.factor_type === 'totp' && f.status !== 'verified')
      await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'Aqua Swim',
  });
  if (error || !data) return failed('startFailed');
  return {
    ok: true,
    errors: {},
    message: null,
    data: { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret },
  };
}

/** Checks the six digits from the app. On success Supabase raises the sign-in to the second factor (aal2). */
export async function verifySecondFactorAction(_: FormState, fd: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) redirect('/login');
  const supabase = await createSupabaseServerClient();
  if (!supabase) return failed('unavailable');
  const code = String(fd.get('code') ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) {
    return {
      ok: false,
      errors: { code: (await getTranslations('security'))('codeShape') },
      message: null,
    };
  }
  let factorId = String(fd.get('factorId') ?? '');
  if (!factorId) {
    const { data } = await supabase.auth.mfa.listFactors();
    factorId = data?.totp.find((f) => f.status === 'verified')?.id ?? '';
  }
  if (!factorId) return failed('startFailed');
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error)
    return {
      ok: false,
      errors: { code: (await getTranslations('security'))('codeWrong') },
      message: null,
    };
  redirect(session.isPlatformAdmin ? '/platform' : '/');
}
