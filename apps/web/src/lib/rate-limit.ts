import 'server-only';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { sql } from '@rswim/db';
import { db } from './db';

/**
 * Our own limit on public forms (fix plan, stage 7), on top of Supabase's: sign-in calls leave from this server, so
 * Supabase's per-address limits see the server, not the visitor. Counted in the platform's database per window;
 * keys are hashes of the visitor's address, phone or email.
 */
export interface Limit {
  /** What is counted, for example "code:ip". */
  scope: string;
  /** The value counted: an address, a phone, an email. */
  value: string;
  max: number;
  windowSeconds: number;
}

/** The visitor's address as the host reports it; null on a local run (no proxy in front). */
export async function clientAddress(): Promise<string | null> {
  const h = await headers();
  const forwarded = h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  return forwarded || null;
}

const keyOf = (scope: string, value: string) =>
  `${scope}:${createHash('sha256').update(value.toLowerCase()).digest('hex').slice(0, 32)}`;

/**
 * Counts one request against every limit; false when any of them is already used up. A limit whose value is empty
 * (no address on a local run) is not counted.
 */
export async function allowRequest(limits: Limit[]): Promise<boolean> {
  let ok = true;
  for (const l of limits) {
    if (!l.value) continue;
    const { rows } = await db().execute<{ count: number }>(
      sql`insert into request_limits (key, window_start, count)
          values (${keyOf(l.scope, l.value)},
                  to_timestamp(floor(extract(epoch from now()) / ${l.windowSeconds}) * ${l.windowSeconds}), 1)
          on conflict (key, window_start) do update set count = request_limits.count + 1
          returning count`,
    );
    if ((rows[0]?.count ?? 0) > l.max) ok = false;
  }
  // Old windows are dropped now and then.
  if (Math.random() < 0.02) {
    await db().execute(
      sql`delete from request_limits where window_start < now() - interval '2 days'`,
    );
  }
  return ok;
}

const HOUR = 3600;

/** Asking for a sign-in code: per visitor and per phone or email. */
export async function allowCodeRequest(target: string): Promise<boolean> {
  const ip = (await clientAddress()) ?? '';
  return allowRequest([
    { scope: 'code:ip', value: ip, max: 10, windowSeconds: HOUR },
    { scope: 'code:to', value: ip ? target : '', max: 5, windowSeconds: HOUR },
  ]);
}

/** Typing a sign-in code: guesses per visitor and per phone or email. */
export async function allowCodeCheck(target: string): Promise<boolean> {
  const ip = (await clientAddress()) ?? '';
  return allowRequest([
    { scope: 'verify:ip', value: ip, max: 30, windowSeconds: HOUR },
    { scope: 'verify:to', value: ip ? target : '', max: 10, windowSeconds: HOUR },
  ]);
}

/** Opening an owner account (and sending its confirmation again): per visitor. */
export async function allowSignup(): Promise<boolean> {
  const ip = (await clientAddress()) ?? '';
  return allowRequest([{ scope: 'signup:ip', value: ip, max: 5, windowSeconds: HOUR }]);
}

/** Asking for a call on the sales page (`/call`): per visitor and per phone. */
export async function allowSalesCall(phone: string): Promise<boolean> {
  const ip = (await clientAddress()) ?? '';
  return allowRequest([
    { scope: 'call:ip', value: ip, max: 5, windowSeconds: HOUR },
    { scope: 'call:to', value: ip ? phone : '', max: 3, windowSeconds: HOUR },
  ]);
}
