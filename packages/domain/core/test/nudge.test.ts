import { describe, expect, it } from 'vitest';
import { throttleTrailing, validWorkerNudge, workerNudgeToken } from '../src/nudge';

const KEY = 'k'.repeat(44);

describe('worker nudge', () => {
  it('accepts only the token derived from the same master key', () => {
    const token = workerNudgeToken(KEY);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(token).not.toContain(KEY);
    expect(validWorkerNudge(token, KEY)).toBe(true);
    expect(validWorkerNudge(workerNudgeToken('x'.repeat(44)), KEY)).toBe(false);
    expect(validWorkerNudge(token.slice(1), KEY)).toBe(false);
    expect(validWorkerNudge(null, KEY)).toBe(false);
    expect(validWorkerNudge(token, undefined)).toBe(false);
  });

  it('runs at most once per gap and keeps the last call of a burst', () => {
    let t = 0;
    const queued: (() => void)[] = [];
    let fired = 0;
    const nudge = throttleTrailing(() => fired++, 1000, {
      now: () => t,
      later: (fn) => void queued.push(fn),
    });
    nudge();
    expect(fired).toBe(1);
    t = 200;
    nudge();
    nudge();
    expect(fired).toBe(1);
    expect(queued).toHaveLength(1);
    t = 1000;
    queued.shift()?.();
    expect(fired).toBe(2);
    t = 2500;
    nudge();
    expect(fired).toBe(3);
  });
});
