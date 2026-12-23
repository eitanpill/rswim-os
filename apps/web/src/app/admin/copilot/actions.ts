'use server';

import { z } from 'zod';
import {
  aiLevel,
  askCopilot,
  confirmCopilotAction,
  dismissCopilotAction,
  undoCopilotAction,
} from '@rswim/domain-copilot';
import { buyCopilotPack } from '@rswim/domain-platform';
import { todayIL } from '@rswim/domain-scheduling';
import { formatILS, agorot } from '@rswim/money';
import { copilotModel } from '@/lib/copilot';
import type { FormState } from '@/lib/form-state';
import '@/lib/brain-modules';
import { runForm } from '@/lib/forms';

/** The chat, and every screen that shows the brain's actions (an action may have run or be waiting). */
const PAGE = ['/admin/copilot', '/admin', '/admin/brain', '/admin/brain/journal'];
const WithId = z.object({ id: z.uuid() });

export async function askCopilotAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    z.object({ prompt: z.string().trim().min(1, 'forms.errors.required').max(2000) }),
    async (tx, ctx, { prompt }) =>
      askCopilot(tx, ctx, copilotModel(await todayIL(tx), await aiLevel(tx)), prompt),
    { revalidate: PAGE },
  );
}

/** Runs the proposal through its service; a refusal by the rules is stored on the card with its reason. */
export async function confirmCopilotActionAction(_: FormState, fd: FormData) {
  return runForm(fd, WithId, (tx, ctx, { id }) => confirmCopilotAction(tx, ctx, id), {
    revalidate: PAGE,
    success: (r, tr) => (r.status === 'failed' ? tr(r.code, r.params) : tr('copilot.confirmed')),
  });
}

export async function dismissCopilotActionAction(_: FormState, fd: FormData) {
  return runForm(fd, WithId, (tx, ctx, { id }) => dismissCopilotAction(tx, ctx, id), {
    revalidate: PAGE,
  });
}

export async function undoCopilotActionAction(_: FormState, fd: FormData) {
  return runForm(fd, WithId, (tx, ctx, { id }) => undoCopilotAction(tx, ctx, id), {
    revalidate: PAGE,
    success: 'copilot.undone',
  });
}

/**
 * The owner buys a pack of more questions: the database fills it from the plan and refuses a school we do not charge
 * by card; its price goes on next month's invoice (on the platform's database, where the invoices are).
 */
export async function buyCopilotPackAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx, ctx) => buyCopilotPack(tx, ctx), {
    scope: 'control',
    revalidate: PAGE,
    success: (r, tr) =>
      tr('copilot.packBought', { questions: r.questions, price: formatILS(agorot(r.priceAgorot)) }),
  });
}
