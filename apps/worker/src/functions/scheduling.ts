import { z } from 'zod';
import { and, eq, lte, schema, sql } from '@rswim/db';
import { asPlatform, withOrg } from '@rswim/db/service';
import { consumeOnce } from '@rswim/domain-core/worker';
import {
  advanceSubstituteWaves,
  applyShiftChange,
  applySubstitute,
  escalateDueShiftChanges,
} from '@rswim/domain-scheduling';
import { getDb, inngest, log } from '../client';
import { toEnvelope } from './core-ping';

/**
 * The instructor accepted a shift change: put it on the schedule. Applying emits `scheduling.staff_changed`, the only
 * event that may reach parents (Phase 5). A declined answer changes nothing. Redelivery applies once (inbox guard,
 * and applyShiftChange is a no-op on an applied change).
 */
export const schedulingApplyShiftChange = inngest.createFunction(
  {
    id: 'scheduling-apply-shift-change',
    triggers: [{ event: 'scheduling.shift_change_answered' }],
    retries: 5,
  },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const { shiftChangeId, accepted } = z
      .object({ shiftChangeId: z.uuid(), accepted: z.boolean() })
      .parse(envelope.payload);
    if (!accepted) return { skipped: 'declined' };
    return step.run('apply', async () => {
      let applied = false;
      await consumeOnce(getDb(), 'scheduling-apply-shift-change', envelope, async (tx) => {
        applied = await applyShiftChange(
          tx,
          { orgId: envelope.organizationId, userId: null },
          shiftChangeId,
        );
      });
      return { applied };
    });
  },
);

/**
 * Hourly: pending changes nobody answered in `staffing.shift_change_escalate_after_hours` go to the owner. Finding
 * which tenants have one is cross-tenant plumbing; the escalation itself runs per tenant under RLS.
 */
export const schedulingEscalateShiftChanges = inngest.createFunction(
  {
    id: 'scheduling-escalate-shift-changes',
    triggers: [{ cron: '7 * * * *' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    // A read, outside a step: an idle run costs one Inngest execution.
    const orgIds = await asPlatform(getDb(), async (tx) =>
      (
        await tx
          .selectDistinct({ id: schema.shiftChanges.organizationId })
          .from(schema.shiftChanges)
          .where(
            and(
              eq(schema.shiftChanges.status, 'pending'),
              lte(schema.shiftChanges.escalateAt, sql`now()`),
            ),
          )
      ).map((r) => r.id),
    );
    let escalated = 0;
    for (const orgId of orgIds) {
      escalated += await step.run(`escalate-${orgId}`, () =>
        withOrg(getDb(), orgId, (tx) => escalateDueShiftChanges(tx, { orgId, userId: null })),
      );
    }
    if (escalated > 0) log.info({ escalated }, 'shift changes escalated to the owner');
    return { escalated };
  },
);

/**
 * An instructor accepted a substitute offer (the database already locked the request on first accept): put them on
 * the lesson. Applying emits `scheduling.staff_changed`, which tells the parents who is teaching (Phase 5).
 */
export const schedulingApplySubstitute = inngest.createFunction(
  {
    id: 'scheduling-apply-substitute',
    triggers: [{ event: 'staffing.substitute_accepted' }],
    retries: 5,
  },
  async ({ event, step }) => {
    const envelope = toEnvelope(event);
    const { requestId } = z.object({ requestId: z.uuid() }).parse(envelope.payload);
    return step.run('apply', async () => {
      let applied = false;
      await consumeOnce(getDb(), 'scheduling-apply-substitute', envelope, async (tx) => {
        applied = await applySubstitute(
          tx,
          { orgId: envelope.organizationId, userId: null },
          requestId,
        );
      });
      return { applied };
    });
  },
);

/**
 * Every fifteen minutes (a wave waits half an hour by default; every ten minutes cost 4,300 Inngest executions a month
 * for nothing): open substitute requests whose wave timed out offer the next wave, or become unfilled for the
 * owner. Finding the tenants is cross-tenant plumbing; each step runs inside its tenant under RLS.
 */
export const schedulingSubstituteWaves = inngest.createFunction(
  {
    id: 'scheduling-substitute-waves',
    triggers: [{ cron: '*/15 * * * *' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    // A read, outside a step: an idle run costs one Inngest execution.
    const orgIds = await asPlatform(getDb(), async (tx) =>
      (
        await tx
          .selectDistinct({ id: schema.substituteRequests.organizationId })
          .from(schema.substituteRequests)
          .where(
            and(
              eq(schema.substituteRequests.status, 'open'),
              lte(schema.substituteRequests.nextWaveAt, sql`now()`),
            ),
          )
      ).map((r) => r.id),
    );
    let advanced = 0;
    let unfilled = 0;
    for (const orgId of orgIds) {
      const r = await step.run(`waves-${orgId}`, () =>
        withOrg(getDb(), orgId, (tx) => advanceSubstituteWaves(tx, { orgId, userId: null })),
      );
      advanced += r.advanced;
      unfilled += r.unfilled;
    }
    if (advanced + unfilled > 0) log.info({ advanced, unfilled }, 'substitute waves');
    return { advanced, unfilled };
  },
);
