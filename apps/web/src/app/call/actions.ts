'use server';

import { getTranslations } from 'next-intl/server';
import { requestSalesCall, SalesCallInput } from '@rswim/domain-platform';
import { withAnon } from '@/lib/db';
import type { FormState } from '@/lib/form-state';
import { allowSalesCall } from '@/lib/rate-limit';

const formToObject = (fd: FormData) =>
  Object.fromEntries(
    [...fd.entries()].filter((e): e is [string, string] => typeof e[1] === 'string'),
  );

/**
 * A visitor of the sales page asks for a call: the name and phone are kept at once (the platform's admins see them on
 * `/platform` even if no time is picked), then the page opens the calendar with both filled in.
 */
export async function requestCallAction(_: FormState, fd: FormData): Promise<FormState> {
  const t = await getTranslations();
  const parsed = SalesCallInput.safeParse(formToObject(fd));
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues)
      errors[String(issue.path[0] ?? '_')] ??= t(issue.message);
    return { ok: false, errors, message: t('forms.fixErrors') };
  }
  const input = parsed.data;
  if (!(await allowSalesCall(input.phone)))
    return { ok: false, errors: {}, message: t('salesCall.errors.failed') };
  try {
    await withAnon((tx) => requestSalesCall(tx, input));
  } catch {
    return { ok: false, errors: {}, message: t('salesCall.errors.failed') };
  }
  return {
    ok: true,
    errors: {},
    message: null,
    savedAt: Date.now(),
    data: { name: input.name, phone: input.phone },
  };
}
