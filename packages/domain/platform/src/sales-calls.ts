/**
 * Calls with the platform's team asked for on the sales page (Pit 2026-12-28): the visitor leaves a name and a phone,
 * then picks a time in the team's calendar. The request is kept first, so a visitor who stops before picking a time
 * is still on the list the platform's admins see on `/platform` (migration 0127).
 */
import { z } from 'zod';
import { toE164IL } from '@rswim/contracts';
import { sql, type Tx } from '@rswim/db';

/** What the visitor types. Messages are i18n keys under `salesCall.errors`. */
export const SalesCallInput = z.object({
  name: z.string().trim().min(2, 'salesCall.errors.name').max(80, 'salesCall.errors.name'),
  phone: z
    .string()
    .trim()
    .transform((value, ctx) => {
      const e164 = toE164IL(value);
      if (!e164) {
        ctx.addIssue({ code: 'custom', message: 'salesCall.errors.phone' });
        return z.NEVER;
      }
      return e164;
    }),
  school: z.string().trim().max(120).optional().default(''),
  source: z.string().trim().max(200).optional().default(''),
});
export type SalesCallInput = z.infer<typeof SalesCallInput>;

/** Keeps one request; any visitor (signed out) may, through the database function alone. */
export async function requestSalesCall(tx: Tx, input: SalesCallInput): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(
    sql`select public.request_sales_call(${input.name}, ${input.phone}, ${input.school}, ${input.source}) as id`,
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('the call request was not kept');
  return id;
}

export interface SalesCallRequest {
  id: string;
  name: string;
  phone: string;
  school: string | null;
  source: string | null;
  createdAt: Date;
}

/** The newest requests, for the platform's admins (anyone else reads none). */
export async function listSalesCalls(tx: Tx, limit = 50): Promise<SalesCallRequest[]> {
  const { rows } = await tx.execute<{
    id: string;
    name: string;
    phone: string;
    school: string | null;
    source: string | null;
    created_at: string | Date;
  }>(
    sql`select id, name, phone, school, source, created_at from sales_call_requests
        order by created_at desc limit ${limit}`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    school: r.school,
    source: r.source,
    createdAt: new Date(r.created_at),
  }));
}
