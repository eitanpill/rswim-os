/**
 * The conversation so far, for the WhatsApp bots. Each message used to be answered alone, so a person who answered the
 * bot's own question ("which child and which date?") was not understood, and a burst of short lines got one answer
 * per line. The bots now see the last day's turns with this number, and only the newest message of a burst is
 * answered (with the burst in its context).
 */
import { sql, type Tx } from '@rswim/db';
import { customerMessage } from './prompt-guard';

/** How far back, and how many turns, the bots read. */
export const CONVERSATION_HOURS = 24;
export const CONVERSATION_TURNS = 10;

export interface Turn {
  from: 'customer' | 'business';
  at: Date;
  text: string;
}

/**
 * Earlier turns with this phone (before the message being answered), oldest first: what the person wrote, and what
 * the business sent them (a suggestion nobody sent is not part of the conversation).
 */
export async function earlierTurns(
  tx: Tx,
  row: { id: string; fromPhoneE164: string | null; receivedAt: Date },
  now: Date = new Date(),
): Promise<Turn[]> {
  if (!row.fromPhoneE164) return [];
  const since = new Date(
    Math.min(now.getTime(), row.receivedAt.getTime()) - CONVERSATION_HOURS * 3_600_000,
  );
  const r = await tx.execute<{ from: Turn['from']; at: Date; text: string }>(sql`
    select * from (
      select 'customer' as "from", received_at as at, body as text from inbound_messages
        where from_phone_e164 = ${row.fromPhoneE164} and id <> ${row.id}
          and received_at >= ${since} and received_at <= ${row.receivedAt}
      union all
      select 'business', coalesce(sent_at, created_at), body from messages
        where to_phone_e164 = ${row.fromPhoneE164} and body is not null
          and status in ('sent', 'queued', 'held')
          and coalesce(sent_at, created_at) >= ${since}
          and coalesce(sent_at, created_at) <= ${row.receivedAt}
    ) t order by at desc limit ${CONVERSATION_TURNS}
  `);
  return r.rows.map((t) => ({ from: t.from, at: new Date(t.at), text: t.text })).reverse();
}

/**
 * Whether a newer message from the same person is waiting: then this one is not answered on its own, the newer one's
 * answer covers both (it sees this one among the earlier turns).
 */
export async function newerFromSender(
  tx: Tx,
  row: { id: string; fromPhoneE164: string | null; receivedAt: Date },
): Promise<boolean> {
  if (!row.fromPhoneE164) return false;
  const r = await tx.execute<{ n: number }>(sql`
    select count(*)::int n from inbound_messages
    where from_phone_e164 = ${row.fromPhoneE164} and id <> ${row.id}
      and btrim(coalesce(body, '')) <> ''
      and (received_at > ${row.receivedAt} or (received_at = ${row.receivedAt} and id > ${row.id}))
  `);
  return (r.rows[0]?.n ?? 0) > 0;
}

/** Strips anything that looks like one of our fences from earlier text, so it can't open or close a block. */
const unfence = (t: string) =>
  t.replace(/<\s*\/?\s*(customer_message|earlier_conversation)\s*>/gi, '[…]');

/**
 * The prompt for one message: the earlier turns in their own block (data, like the message), then the message.
 * Without earlier turns it is exactly the fenced message, as before.
 */
export function promptWithConversation(turns: Turn[], body: string): string {
  if (turns.length === 0) return customerMessage(body);
  const lines = turns.map(
    (t) => `[${t.from === 'customer' ? 'customer' : 'business'}] ${unfence(t.text).slice(0, 600)}`,
  );
  return `<earlier_conversation>\n${lines.join('\n')}\n</earlier_conversation>\n${customerMessage(body)}`;
}
