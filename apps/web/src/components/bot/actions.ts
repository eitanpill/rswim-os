'use server';

import { z } from 'zod';
import { BotAudienceInput, BotModeInput } from '@rswim/contracts';
import { markPersonalReviewed, setBotAudience, setBotMode } from '@rswim/domain-comms';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';

/** The bot settings screen of both surfaces, and the screens that show the bot's state. */
const PATHS = [
  '/admin/bot',
  '/dive/bot',
  '/admin/messages/chats',
  '/dive/chats',
  '/admin/messages/bot',
  '/admin/connections',
  '/dive/connections',
  '/admin/integrations/whatsapp',
  '/dive/whatsapp',
];

/** Off, suggests only, or answers alone. */
export async function setBotModeAction(_: FormState, fd: FormData) {
  return runForm(fd, BotModeInput, (tx, ctx, v) => setBotMode(tx, ctx, v), {
    revalidate: PATHS,
    success: 'botSetup.audienceSaved',
  });
}

/** Whom the bot answers: families (divers), new customers. */
export async function setBotAudienceAction(_: FormState, fd: FormData) {
  return runForm(fd, BotAudienceInput, (tx, ctx, v) => setBotAudience(tx, ctx, v), {
    revalidate: PATHS,
    success: 'botSetup.audienceSaved',
  });
}

/** The owner went over her personal contacts. */
export async function markPersonalReviewedAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx, ctx) => markPersonalReviewed(tx, ctx), {
    revalidate: [...PATHS, '/admin/messages/chats/personal', '/dive/chats/personal'],
    success: 'botSetup.audienceSaved',
  });
}
