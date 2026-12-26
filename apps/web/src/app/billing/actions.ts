'use server';

import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';
import {
  BillingDetailsInput,
  cancelMySubscription,
  cardSetup,
  changeMyPlan,
  keepMySubscription,
  PlanChangeInput,
  reportMyStandingOrder,
  renewMySubscription,
  saveBillingDetails,
  packById,
  PACK_KINDS,
  todayIL,
} from '@rswim/domain-platform';
import { withControlPlane } from '@/lib/db';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';
import {
  sandboxCardAnswer,
  sandboxPurchaseAnswer,
  startCardSetup,
  startPackPurchase,
} from '@/lib/platform-card';
import { toDomainError } from '@rswim/domain-core';
import { safeInternalPath } from '@/lib/safe-path';

/** Only a path on this site, so a crafted link cannot send the owner elsewhere after the card page. */
const safeBack = (v: FormDataEntryValue | null) => safeInternalPath(v, '/billing');

const REFRESH = ['/billing', '/admin/plan'];

/** Sends the owner to the processor's card page (the card is saved there, not charged). */
export async function startCardAction(_: FormState, fd: FormData): Promise<FormState> {
  const url = await startCardSetup(safeBack(fd.get('back')));
  if (!url) {
    const t = await getTranslations('platform.billing.card');
    return { ok: false, errors: {}, message: t('notConfigured') };
  }
  redirect(url);
}

const SandboxAnswer = z.object({
  setup: z.uuid(),
  answer: z.enum(['approve', 'approveFail', 'decline']),
});

/** The demo card page's buttons: the demo processor calls back exactly as a real one would. */
export async function sandboxCardAction(_: FormState, fd: FormData): Promise<FormState> {
  const back = safeBack(fd.get('back'));
  const parsed = SandboxAnswer.safeParse({ setup: fd.get('setup'), answer: fd.get('answer') });
  const t = await getTranslations('platform.errors');
  if (!parsed.success) return { ok: false, errors: {}, message: t('cardSetup') };
  const { setup, answer } = parsed.data;
  // The owner's own setup only (RLS), still open.
  const row = await withControlPlane((tx) => cardSetup(tx, setup));
  if (!row || row.status !== 'open') return { ok: false, errors: {}, message: t('cardSetup') };
  const ok = await sandboxCardAnswer(setup, answer !== 'decline', answer === 'approveFail');
  if (!ok) return { ok: false, errors: {}, message: t('cardSetup') };
  redirect(
    `${back}${back.includes('?') ? '&' : '?'}card=${answer === 'decline' ? 'failed' : 'saved'}`,
  );
}

export async function changePlanAction(_: FormState, fd: FormData): Promise<FormState> {
  return runForm(fd, PlanChangeInput, (tx, _ctx, d) => changeMyPlan(tx, d), {
    scope: 'control',
    revalidate: REFRESH,
    success: 'platform.billing.change.done',
  });
}

const Nothing = z.object({});

export async function cancelSubscriptionAction(_: FormState, fd: FormData): Promise<FormState> {
  return runForm(fd, Nothing, async (tx) => cancelMySubscription(tx, await todayIL(tx)), {
    scope: 'control',
    revalidate: REFRESH,
  });
}

export async function keepSubscriptionAction(_: FormState, fd: FormData): Promise<FormState> {
  return runForm(fd, Nothing, (tx) => keepMySubscription(tx), {
    scope: 'control',
    revalidate: REFRESH,
    success: 'platform.billing.cancel.kept',
  });
}

export async function renewSubscriptionAction(_: FormState, fd: FormData): Promise<FormState> {
  return runForm(fd, Nothing, (tx) => renewMySubscription(tx), {
    scope: 'control',
    revalidate: REFRESH,
    success: 'platform.billing.cancel.renewed',
  });
}

export async function billingDetailsAction(_: FormState, fd: FormData): Promise<FormState> {
  return runForm(fd, BillingDetailsInput, (tx, _ctx, d) => saveBillingDetails(tx, d), {
    scope: 'control',
    revalidate: REFRESH,
    success: 'platform.billing.details.saved',
  });
}

/** The owner says she opened her plan's standing order in Morning; the platform confirms it there. */
export async function reportStandingOrderAction(_: FormState, fd: FormData): Promise<FormState> {
  return runForm(fd, Nothing, (tx) => reportMyStandingOrder(tx), {
    scope: 'control',
    revalidate: [...REFRESH, '/billing/card'],
    success: 'platform.billing.standingOrder.reportedToast',
  });
}

const BuyPack = z.object({ kind: z.enum(PACK_KINDS) });

/**
 * The owner buys a pack (Pit 2026-12-26): a pending pack is filled from the plan and she is sent to the processor's
 * page to pay it once; it counts only after the processor confirms the payment.
 */
export async function buyPackAction(_: FormState, fd: FormData): Promise<FormState> {
  const parsed = BuyPack.safeParse({ kind: fd.get('kind') });
  const t = await getTranslations();
  if (!parsed.success) return { ok: false, errors: {}, message: t('forms.errors.invalid') };
  const { kind } = parsed.data;
  const back = safeInternalPath(
    fd.get('back'),
    kind === 'questions' ? '/admin/copilot' : '/admin/connections',
  );
  let url: string | null;
  try {
    url = await startPackPurchase(
      kind,
      (amount) => t(`platform.packs.${kind}.product`, { amount }),
      back,
    );
  } catch (e) {
    const code = toDomainError(e)?.code;
    return {
      ok: false,
      errors: {},
      message: code && t.has(code) ? t(code) : t('platform.errors.pack.closed'),
    };
  }
  if (!url) return { ok: false, errors: {}, message: t('platform.billing.card.notConfigured') };
  redirect(url);
}

const SandboxPurchase = z.object({ pack: z.uuid(), answer: z.enum(['approve', 'decline']) });

/** The demo purchase page's buttons: the demo processor calls back exactly as a real one would. */
export async function sandboxPurchaseAction(_: FormState, fd: FormData): Promise<FormState> {
  const back = safeInternalPath(fd.get('back'), '/admin/copilot');
  const parsed = SandboxPurchase.safeParse({ pack: fd.get('pack'), answer: fd.get('answer') });
  const t = await getTranslations('platform.errors.pack');
  if (!parsed.success) return { ok: false, errors: {}, message: t('closed') };
  const { pack, answer } = parsed.data;
  // The owner's own pack only (RLS), still waiting.
  const row = await withControlPlane((tx) => packById(tx, pack));
  if (!row || row.status !== 'pending') return { ok: false, errors: {}, message: t('closed') };
  const ok = await sandboxPurchaseAnswer(pack, row.priceAgorot, answer === 'approve');
  if (!ok) return { ok: false, errors: {}, message: t('closed') };
  redirect(
    `${back}${back.includes('?') ? '&' : '?'}pack=${answer === 'approve' ? 'paid' : 'cancelled'}`,
  );
}
