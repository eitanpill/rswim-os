import { relayOnce } from '@rswim/domain-core/worker';
import { getDb, inngest, inngestSender, log } from '../client';
import { TICK_CRON } from '../ticks';
import { orgsToDispatch } from './comms';
import { DISPATCH_NUDGE, OUTBOX_NUDGE } from './nudges';

/**
 * Drains the outbox every few minutes (`TICK_CRON`), and right away when nudged. A run is one Inngest execution, and a
 * retry is harmless because relaying is idempotent (Inngest dedupes on the event id).
 *
 * The tick is also the message dispatch's clock: it asks (a read, free) which schools have messages due and wakes
 * `comms-dispatch` only then, so an idle tick costs one execution instead of two.
 */
export const outboxRelay = inngest.createFunction(
  {
    id: 'outbox-relay',
    triggers: [{ cron: TICK_CRON }, { event: OUTBOX_NUDGE }],
    concurrency: { limit: 1 },
  },
  async ({ event, step }) => {
    const result = await relayOnce(getDb(), inngestSender);
    if (result.deadLettered > 0) log.error(result, 'outbox events dead-lettered');
    if (event.name !== OUTBOX_NUDGE && (await orgsToDispatch()).length > 0)
      await step.sendEvent('dispatch-due', { name: DISPATCH_NUDGE, data: {} });
    return result;
  },
);
