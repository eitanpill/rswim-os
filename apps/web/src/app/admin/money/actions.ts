'use server';

import { z } from 'zod';
import { BillingPeriod, optionalText } from '@rswim/contracts';
import {
  balanceOfHousehold,
  assertFamilyMayBeAsked,
  debtsDashboard,
  decideFreeze,
  discardRun,
  draftRun,
  householdPaymentStatus,
  markHandedOver,
  markProcessorChecked,
  postRun,
  requestPaymentLink,
  writeOffCase,
} from '@rswim/domain-billing';
import type { Tx } from '@rswim/db';
import type { ServiceContext } from '@rswim/domain-core';
import { getTranslations } from 'next-intl/server';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';

const PATH = '/admin/money';

/** Drafts (or redrafts) a month and opens its review screen. */
export async function draftRunAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    z.object({ period: BillingPeriod }),
    (tx, ctx, { period }) => draftRun(tx, ctx, period),
    { redirectTo: (r) => `${PATH}/runs/${r.runId}` },
  );
}

export async function postRunAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({ id: z.uuid() }), (tx, ctx, { id }) => postRun(tx, ctx, id), {
    revalidate: [`${PATH}/runs`, PATH],
    success: 'money.review.approved',
  });
}

export async function discardRunAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({ id: z.uuid() }), (tx, _ctx, { id }) => discardRun(tx, id), {
    redirectTo: () => `${PATH}/runs`,
  });
}

export async function writeOffAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    z.object({ id: z.uuid(), note: optionalText(300) }),
    (tx, ctx, { id, note }) => writeOffCase(tx, ctx, id, note ?? null),
    { revalidate: PATH, success: 'money.overview.writtenOff' },
  );
}

export async function handOverAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({ id: z.uuid() }), (tx, _ctx, { id }) => markHandedOver(tx, [id]), {
    revalidate: `${PATH}/cash`,
  });
}

export async function decideFreezeAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    z.object({ id: z.uuid(), decision: z.enum(['approved', 'rejected']) }),
    (tx, ctx, { id, decision }) => decideFreeze(tx, ctx, id, decision),
    { revalidate: `${PATH}/freezes` },
  );
}

/** Today in Israel: one link per family per day, so a second press sends nothing twice. */
const todayIL = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

/** Sends one family a payment link for its whole open balance (the worker creates it and WhatsApps it). */
async function linkForBalance(tx: Tx, ctx: ServiceContext, householdId: string, text: string) {
  // A family the processor charges by itself, or one with two standing orders, is asked for nothing.
  await assertFamilyMayBeAsked(tx, householdId);
  const balance = await balanceOfHousehold(tx, householdId);
  if (balance <= 0) return false;
  await requestPaymentLink(
    tx,
    ctx,
    { householdId, amountAgorot: balance, description: text, requestId: crypto.randomUUID() },
    { idempotencyKey: `debt-link:${householdId}:${todayIL()}` },
  );
  return true;
}

/** The debts list's "payment link on WhatsApp" for one family. */
export async function sendDebtLinkAction(_: FormState, fd: FormData) {
  const t = await getTranslations('money.overview');
  return runForm(
    fd,
    z.object({ householdId: z.uuid() }),
    (tx, ctx, { householdId }) => linkForBalance(tx, ctx, householdId, t('linkText')),
    { revalidate: PATH, success: 'money.overview.linkSent' },
  );
}

/** Every family that owes and has no working standing order gets its link at once. */
export async function sendAllDebtLinksAction(_: FormState, fd: FormData) {
  const t = await getTranslations('money.overview');
  return runForm(
    fd,
    z.object({}),
    async (tx, ctx) => {
      const { rows } = await debtsDashboard(tx);
      let sent = 0;
      for (const r of rows.filter((x) => x.mandate !== 'active')) {
        if ((await householdPaymentStatus(tx, r.householdId)).route === 'office') continue;
        if (await linkForBalance(tx, ctx, r.householdId, t('linkText'))) sent += 1;
      }
      return sent;
    },
    { revalidate: PATH, success: (n, tr) => tr('money.overview.linksSent', { n }) },
  );
}

/** The office checked every listed family: none has an old standing order at the processor. */
export async function processorCheckedAllAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    z.object({ ids: z.string().min(1) }),
    (tx, ctx, { ids }) => markProcessorChecked(tx, ctx, { householdIds: ids.split(',') }),
    { revalidate: PATH, success: (n, tr) => tr('money.overview.checkedDone', { n }) },
  );
}
