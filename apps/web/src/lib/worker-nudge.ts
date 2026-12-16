import 'server-only';
import { after } from 'next/server';
import { WORKER_NUDGE_HEADER, workerNudgeToken } from '@rswim/domain-core/nudge';

/**
 * After a webhook wrote a person's message to the outbox, wakes the worker so the message is read and answered now,
 * not at the relay's next tick (every few minutes). Runs after the response is sent, so the webhook still answers
 * fast; without RSWIM_WORKER_URL (local, tests) or on any failure the tick picks the event up as before.
 */
export function nudgeWorker(): void {
  const base = process.env.RSWIM_WORKER_URL;
  const key = process.env.RSWIM_MASTER_KEY;
  if (!base || !key) return;
  after(async () => {
    try {
      await fetch(new URL('/nudge', base), {
        method: 'POST',
        headers: { [WORKER_NUDGE_HEADER]: workerNudgeToken(key) },
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // The relay's tick is the fallback.
    }
  });
}
