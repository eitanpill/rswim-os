/**
 * Waking the worker right away. A webhook writes an event to the outbox and the worker's relay picks it up on its next
 * tick (every few minutes); a nudge makes the relay run now, so a person who writes on WhatsApp is answered in seconds.
 * The web app and the worker both hold the master key, so the nudge is signed with a key derived from it: no new
 * secret to set, and nobody else can make the worker spend runs. A nudge carries no data; a lost one only waits a tick.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const PURPOSE = 'rswim-worker-nudge-v1';

/** The token a nudge carries, derived from the master key (never the key itself). */
export function workerNudgeToken(masterKey: string): string {
  return createHmac('sha256', masterKey).update(PURPOSE).digest('hex');
}

/** Whether a presented token is this deployment's nudge token. Constant time; any missing part is a no. */
export function validWorkerNudge(
  presented: string | null | undefined,
  masterKey: string | undefined,
): boolean {
  if (!presented || !masterKey) return false;
  const want = Buffer.from(workerNudgeToken(masterKey));
  const got = Buffer.from(presented);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The header a nudge travels in. */
export const WORKER_NUDGE_HEADER = 'x-rswim-nudge';

/**
 * Runs `fire` at most once per `gapMs`; a call inside the gap is not lost but runs once when the gap ends. A burst of
 * webhooks becomes one or two relay runs (a run drains every due event), and the last message of a burst still gets one.
 */
export function throttleTrailing(
  fire: () => void,
  gapMs = 1000,
  timers: { now: () => number; later: (fn: () => void, ms: number) => void } = {
    now: Date.now,
    later: (fn, ms) => void setTimeout(fn, ms).unref?.(),
  },
): () => void {
  let last = -Infinity;
  let pending = false;
  const run = () => {
    last = timers.now();
    fire();
  };
  return () => {
    const wait = last + gapMs - timers.now();
    if (wait <= 0) return run();
    if (pending) return;
    pending = true;
    timers.later(() => {
      pending = false;
      run();
    }, wait);
  };
}
