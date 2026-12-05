/**
 * The business brain's daily rounds (docs/AI-BRAIN.md, stage 4): the morning check at 07:00, after the insights feed
 * (06:30), acts on debts and uncovered lessons through the brain's gate; the evening summary at 20:00 goes to the
 * owner's approvals number. Before both, at 05:45, the brain's memory (stage 5) keeps the month's facts and records
 * what happened. On Sundays at 09:00 the owner hears what the brain learned about how she
 * works (stage 6). Each school runs in its own step, as the system for that school.
 */
import { schema } from '@rswim/db';
import { asPlatform, withOrg } from '@rswim/db/service';
import {
  aiLevel,
  refreshMemory,
  runMorningCheck,
  sendEveningSummary,
  sendLearningDigest,
  sendMonthlyReport,
  sendWeeklyCoach,
} from '@rswim/domain-copilot';
import { registerImportActions } from '@rswim/domain-imports';
import { todayIL } from '@rswim/domain-scheduling';
import { getDb, inngest } from '../client';
import { ownerCopilotModel, publicUrl } from '../providers';

// The smart import's questions and follow-ups are answered from the owner's WhatsApp too ("כן 12").
registerImportActions(publicUrl);

const allOrgs = () =>
  asPlatform(getDb(), async (tx) =>
    (await tx.select({ id: schema.organizations.id }).from(schema.organizations)).map((r) => r.id),
  );

export const brainMorningCheck = inngest.createFunction(
  {
    id: 'brain-morning-check',
    triggers: [{ cron: 'TZ=Asia/Jerusalem 0 7 * * *' }, { event: 'brain/morning.run' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const orgIds = await step.run('find-orgs', allOrgs);
    let actions = 0;
    for (const orgId of orgIds) {
      const r = await step.run(`morning-${orgId}`, () =>
        withOrg(getDb(), orgId, (tx) => runMorningCheck(tx, { orgId, userId: null })),
      );
      actions += r?.actions.length ?? 0;
    }
    return { orgs: orgIds.length, actions };
  },
);

export const brainEveningSummary = inngest.createFunction(
  {
    id: 'brain-evening-summary',
    triggers: [{ cron: 'TZ=Asia/Jerusalem 0 20 * * *' }, { event: 'brain/evening.run' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const orgIds = await step.run('find-orgs', allOrgs);
    let sent = 0;
    for (const orgId of orgIds) {
      const r = await step.run(`evening-${orgId}`, () =>
        withOrg(getDb(), orgId, (tx) => sendEveningSummary(tx, { orgId, userId: null })),
      );
      if (r.sent) sent++;
    }
    return { orgs: orgIds.length, sent };
  },
);

export const brainMemory = inngest.createFunction(
  {
    id: 'brain-memory',
    triggers: [{ cron: 'TZ=Asia/Jerusalem 45 5 * * *' }, { event: 'brain/memory.run' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const orgIds = await step.run('find-orgs', allOrgs);
    let months = 0;
    let events = 0;
    for (const orgId of orgIds) {
      const r = await step.run(`memory-${orgId}`, () =>
        withOrg(getDb(), orgId, (tx) => refreshMemory(tx, { orgId, userId: null })),
      );
      months += r.months;
      events += r.events;
    }
    return { orgs: orgIds.length, months, events };
  },
);

/** Sundays at 09:00: what the brain learned about how the owner works, to her approvals number (stage 6). */
export const brainLearning = inngest.createFunction(
  {
    id: 'brain-learning',
    triggers: [{ cron: 'TZ=Asia/Jerusalem 0 9 * * 0' }, { event: 'brain/learning.run' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const orgIds = await step.run('find-orgs', allOrgs);
    let sent = 0;
    for (const orgId of orgIds) {
      const r = await step.run(`learning-${orgId}`, () =>
        withOrg(getDb(), orgId, (tx) => sendLearningDigest(tx, { orgId, userId: null })),
      );
      if (r.sent) sent++;
    }
    return { orgs: orgIds.length, sent };
  },
);

/**
 * The weekly coach (WhatsApp track W8): Sundays at 08:00 each owner's approvals number gets the week in one message,
 * what matters this week with what to reply, and the next holiday against last year.
 */
export const brainWeeklyCoach = inngest.createFunction(
  {
    id: 'brain-weekly-coach',
    triggers: [{ cron: 'TZ=Asia/Jerusalem 0 8 * * 0' }, { event: 'brain/coach.run' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const orgIds = await step.run('find-orgs', allOrgs);
    let sent = 0;
    for (const orgId of orgIds) {
      const r = await step.run(`coach-${orgId}`, () =>
        withOrg(getDb(), orgId, async (tx) =>
          sendWeeklyCoach(
            tx,
            { orgId, userId: null },
            ownerCopilotModel(await aiLevel(tx), await todayIL(tx)),
          ),
        ),
      );
      if (r.sent) sent++;
    }
    return { orgs: orgIds.length, sent };
  },
);

/**
 * The monthly report (stage 8): on the 1st at 08:30 each owner's approvals number gets the month that ended: its
 * numbers against the month before and last year, how the coach's advice went, what the brain did, and next month.
 */
export const brainMonthlyReport = inngest.createFunction(
  {
    id: 'brain-monthly-report',
    triggers: [{ cron: 'TZ=Asia/Jerusalem 30 8 1 * *' }, { event: 'brain/month.run' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const orgIds = await step.run('find-orgs', allOrgs);
    let sent = 0;
    for (const orgId of orgIds) {
      const r = await step.run(`month-${orgId}`, () =>
        withOrg(getDb(), orgId, (tx) => sendMonthlyReport(tx, { orgId, userId: null })),
      );
      if (r.sent) sent++;
    }
    return { orgs: orgIds.length, sent };
  },
);
