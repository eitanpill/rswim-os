/**
 * Events that make the frequent sweeps run now instead of at their next tick (`TICK_CRON`, every few minutes): what a
 * person wrote on WhatsApp is read and answered in seconds. A lost nudge only waits for the tick.
 */
export const OUTBOX_NUDGE = 'platform/outbox.nudge';
export const DISPATCH_NUDGE = 'comms/dispatch.nudge';

type Sender = {
  sendEvent: (
    id: string,
    event: { name: string; data: Record<string, unknown> },
  ) => Promise<unknown>;
};

/** The outbox relay runs now: events written in this run reach their consumers right away. */
export async function relayNow(step: Sender): Promise<void> {
  await step.sendEvent('relay-now', { name: OUTBOX_NUDGE, data: {} });
}

/** The school's due messages go out now (an answer the bot just queued). */
export async function dispatchNow(step: Sender, organizationId: string): Promise<void> {
  await step.sendEvent('dispatch-now', { name: DISPATCH_NUDGE, data: { organizationId } });
}
