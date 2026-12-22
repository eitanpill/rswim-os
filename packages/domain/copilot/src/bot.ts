/**
 * The parents' WhatsApp bot. A family's message arrives in the inbox as before; when the bot is on, the worker hands it
 * to a model with read tools that see only that family's lessons, balance and makeups, plus the school's rules and
 * knowledge. The bot either answers (queued like any reply, inside the send window) or hands the message to the office
 * with a short summary and tells the family someone will get back to them. It acts for the family (an absence, a makeup
 * booking, a freeze) only through the business brain's gate (docs/AI-BRAIN.md): each action runs at once, waits for the
 * owner or is not allowed, as the owner set it, and lands in the brain's journal with the family's message. The
 * office's answers to handed-off questions become knowledge suggestions it approves.
 */
import { customerText, guarded } from './prompt-guard';
import { earlierTurns, newerFromSender, promptWithConversation } from './conversation';
import { z } from 'zod';
import {
  checkbox,
  FREEZE_REASONS,
  requiredText,
  type BotHandoffReason,
  type BotKnowledgeStatus,
  type AgentActionKind,
  type BotReview,
  type ClaudeUsage,
  type CopilotActionStatus,
  type TriageActionKind,
} from '@rswim/contracts';
import { and, desc, eq, inArray, schema, sql, type Tx } from '@rswim/db';
import { householdPaymentStatus, ledgerOfHousehold } from '@rswim/domain-billing';
import { formsDueFor } from '@rswim/domain-enrollment';
import { makeupOffers } from '@rswim/domain-attendance';
import {
  chatHeld,
  commsRules,
  enqueueMessage,
  israelLocalDateTime,
  schoolName,
} from '@rswim/domain-comms';
import { DomainError, toDomainError, type ServiceContext } from '@rswim/domain-core';
import { guardiansOfHouseholds } from '@rswim/domain-people';
import { aiAllowed, hasFeature, recordAiUsage } from '@rswim/domain-platform';
import { todayIL } from '@rswim/domain-scheduling';
import { resolvePolicyFor } from '@rswim/domain-settings';
import {
  traced,
  trackUsage,
  type CopilotModel,
  type CopilotRunInput,
  type CopilotTool,
  type CopilotTraceStep,
} from '@rswim/integrations';
import { getAgentSettings } from './agent';
import { FakeLeadBotModel, runLeadBot } from './lead-bot';
import { diverByPhone, FakeDiverBotModel, runDiverBot } from './diver-bot';
import { isOwnerReply } from './brain-inbound';
import {
  agentKindOfDraft,
  BotAnswer,
  BotHandoff,
  botRoute,
  botSystem,
  fakeBotIntent,
  fakeFreezeDates,
  handoffNoteDue,
  matchKnowledge,
  policyFacts,
  hasText,
} from './bot-policies';
import { proposalSummary, type ProposalParams } from './policies';
import { takeAction } from './services';

const { botKnowledge, botReplies, inboundMessages, triageActions } = schema;

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

const obj = (
  properties: Record<string, unknown>,
  required: string[],
): CopilotTool['input_schema'] => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

/** How many knowledge entries go into the bot's instructions; the rest are found with search_knowledge. */
const KNOWLEDGE_IN_PROMPT = 60;

/** How the family pays, in the bot's words (`householdPaymentStatus`). */
const PAYS_BY = {
  ours: 'our_standing_order',
  processor: 'standing_order_at_processor',
  office: 'office_checking',
  link: 'link',
} as const;

export const BOT_TOOLS: CopilotTool[] = [
  {
    name: 'family_lessons',
    description:
      "The family's lessons in the next 14 days, per child: ids (childId, sessionId, placeId), date, weekday (0=Sunday), Israel time, group, pool, and status (scheduled or cancelled, with the reason).",
    input_schema: obj({}, []),
  },
  {
    name: 'family_balance',
    description:
      'How the family pays (paysBy: our_standing_order, standing_order_at_processor, office_checking or link) and its balance in agorot (positive: they owe; negative: in credit) with the unpaid charges, oldest first. With standing_order_at_processor or office_checking the balance is null: never name a sum.',
    input_schema: obj({}, []),
  },
  {
    name: 'family_makeups',
    description:
      "The children's makeup credits that are open or booked (creditId), with their expiry and the booked lesson.",
    input_schema: obj({}, []),
  },
  {
    name: 'pay_balance',
    description:
      'Send the family a payment link for their whole open balance. Answers already_sent (with the open link), nothing_to_pay, pays_by_standing_order (their standing order at the processor charges them by itself: no link), office_checking (the office is checking their standing orders: no link), or the action status.',
    input_schema: obj({}, []),
  },
  {
    name: 'family_receipts',
    description:
      "The family's latest receipts (invoice-receipts and credit notes): date, number, total in agorot, and a link to open it.",
    input_schema: obj({}, []),
  },
  {
    name: 'missing_forms',
    description:
      'Forms the family still has to sign (registration, health declaration per child, regulations, photo consent) and the link where they sign them.',
    input_schema: obj({}, []),
  },
  {
    name: 'family_transport',
    description:
      "The children's school-to-pool transport: route, weekdays (0=Sunday), when it leaves school, the ride in minutes, where the child gets off, and today's ride status.",
    input_schema: obj({}, []),
  },
  {
    name: 'closures_ahead',
    description: 'Pool closures from today on, with dates and reason.',
    input_schema: obj({}, []),
  },
  {
    name: 'search_knowledge',
    description: "Search the school's answers to common questions.",
    input_schema: obj({ query: { type: 'string', description: 'Words from the question' } }, [
      'query',
    ]),
  },
  {
    name: 'makeup_options',
    description:
      'Lessons an open makeup credit can be booked into, soonest first (sessionId, date, time, group, pool).',
    input_schema: obj({ creditId: { type: 'string' } }, ['creditId']),
  },
  {
    name: 'report_absence',
    description:
      'Record that a child will miss one lesson (from family_lessons). The school decides by its rules whether it earns a makeup.',
    input_schema: obj({ childId: { type: 'string' }, sessionId: { type: 'string' } }, [
      'childId',
      'sessionId',
    ]),
  },
  {
    name: 'book_makeup',
    description: 'Book an open makeup credit into one of its makeup_options.',
    input_schema: obj({ creditId: { type: 'string' }, sessionId: { type: 'string' } }, [
      'creditId',
      'sessionId',
    ]),
  },
  {
    name: 'request_freeze',
    description:
      "Ask to freeze a child's place (placeId from family_lessons) between two dates (YYYY-MM-DD), from today on.",
    input_schema: obj(
      {
        placeId: { type: 'string' },
        fromDate: { type: 'string' },
        toDate: { type: 'string' },
        reason: { type: 'string', enum: [...FREEZE_REASONS] },
      },
      ['placeId', 'fromDate', 'toDate', 'reason'],
    ),
  },
  {
    name: 'reply_to_parent',
    description:
      'Send the answer to the parent. Ends the conversation turn. List the knowledge ids the answer used.',
    input_schema: obj(
      {
        text: { type: 'string', description: 'The answer, in the parent’s language' },
        knowledgeIds: { type: 'array', items: { type: 'string' } },
      },
      ['text', 'knowledgeIds'],
    ),
  },
  {
    name: 'hand_off_to_office',
    description:
      'Pass the message to the office when you cannot answer from the tools and knowledge, the parent wants something done, or the topic is sensitive. The parent is told someone will get back to them.',
    input_schema: obj(
      {
        summary: { type: 'string', description: 'For the office, in Hebrew, one or two lines' },
        reason: { type: 'string', enum: ['unknown', 'needs_action', 'sensitive'] },
      },
      ['summary', 'reason'],
    ),
  },
];

type Decision =
  | { kind: 'answer'; text: string; knowledgeIds: string[] }
  | { kind: 'handoff'; summary: string; reason: BotHandoffReason };

interface Knowledge {
  id: string;
  question: string;
  answer: string;
}

const Ids = {
  absence: z.object({ childId: z.uuid(), sessionId: z.uuid() }),
  credit: z.object({ creditId: z.uuid() }),
  makeup: z.object({ creditId: z.uuid(), sessionId: z.uuid() }),
  freeze: z
    .object({
      placeId: z.uuid(),
      fromDate: z.iso.date(),
      toDate: z.iso.date(),
      reason: z.enum(FREEZE_REASONS),
    })
    .refine((v) => v.toDate >= v.fromDate),
};

const parse = <T>(schema: z.ZodType<T>, input: unknown): T => {
  const r = schema.safeParse(input);
  if (!r.success) throw new DomainError('bot.errors.badAction');
  return r.data;
};

/** An action the bot took through the brain's gate for this message. */
export interface BotAction {
  id: string;
  kind: 'report_absence' | 'book_makeup' | 'freeze' | 'payment_link';
  status: 'done' | 'waiting' | 'failed';
}

/** The family's message the bot works on: its actions record it, and an absence is received when it arrived. */
export interface BotInbound {
  id: string;
  body: string;
  receivedAt: Date;
}

/**
 * The tools bound to one family: every read and every action is filtered by the household. The answer or handoff is
 * collected, not applied; actions go through the brain's gate (takeAction) and are collected too.
 */
export function botToolbox(
  tx: Tx,
  ctx: ServiceContext,
  householdId: string,
  today: string,
  knowledge: Knowledge[],
  inbound: BotInbound,
  /** Where links the bot sends point (the worker's RSWIM_PUBLIC_URL). */
  publicUrl = '',
) {
  const base = publicUrl.replace(/\/+$/, '');
  let decision: Decision | null = null;
  const actions: BotAction[] = [];

  /** A lesson of the family, with the names the owner reads on the action's card. */
  const lessonOf = async (sessionId: string) => {
    const [l] = await rows<{ group: string; date: string; time: string; started: boolean }>(
      tx,
      sql`select t.name "group", s.date::text date,
                 to_char(s.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI') time,
                 s.starts_at <= now() started
          from sessions s join class_templates t on t.id = s.class_template_id where s.id = ${sessionId}`,
    );
    if (!l) throw new DomainError('common.errors.notFound');
    return { group: l.group, date: l.date, time: l.time, started: l.started };
  };
  const ownChild = async (studentId: string) => {
    const [c] = await rows<{ name: string }>(
      tx,
      sql`select first_name || ' ' || last_name name from students
          where id = ${studentId} and household_id = ${householdId}`,
    );
    if (!c) throw new DomainError('bot.errors.notYourChild');
    return c.name;
  };
  const ownCredit = async (creditId: string) => {
    const [c] = await rows<{ studentId: string }>(
      tx,
      sql`select c.student_id "studentId" from makeup_credits c join students st on st.id = c.student_id
          where c.id = ${creditId} and st.household_id = ${householdId}`,
    );
    if (!c) throw new DomainError('bot.errors.notYourChild');
    return c.studentId;
  };
  /** Clean fits only: a lesson the office would need to override a rule for is never offered by the bot. */
  const cleanOffers = async (creditId: string) =>
    (await makeupOffers(tx, creditId)).offers.filter(
      (o) => o.decision.ok && o.decision.overridden.length === 0 && o.fit.soft.length === 0,
    );

  const act = async <K extends BotAction['kind']>(
    kind: K,
    params: ProposalParams[K],
    summary: ReturnType<typeof proposalSummary>,
    amountAgorot: number | null = null,
  ) => {
    try {
      const r = await takeAction(tx, ctx, {
        source: 'parent_whatsapp',
        requestId: null,
        inboundMessageId: inbound.id,
        kind,
        params,
        summary,
        amountAgorot,
      });
      actions.push({ id: r.id, kind, status: r.status });
      if (r.status === 'failed') return { status: 'failed', refusedBy: r.code };
      return r.status === 'done' ? { status: 'done', result: r.result } : { status: 'waiting' };
    } catch (e) {
      if (toDomainError(e)?.code === 'agent.errors.off') return { status: 'not_allowed' };
      throw e;
    }
  };

  const call = async (tool: string, input: unknown): Promise<unknown> => {
    switch (tool) {
      case 'family_lessons':
        return rows(
          tx,
          sql`select st.id "childId", s.id "sessionId", e.id "placeId",
                     st.first_name child, s.date::text date, extract(dow from s.date)::int weekday,
                     to_char(s.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI') "startsAt",
                     to_char(s.ends_at at time zone 'Asia/Jerusalem', 'HH24:MI') "endsAt",
                     t.name "group", v.name pool, s.status, s.cancel_reason "cancelReason",
                     e.status place
              from students st
              join enrollments e on e.student_id = st.id
                and e.status in ('trial_booked', 'active', 'frozen', 'cancel_requested')
              join sessions s on s.class_template_id = e.class_template_id
                and s.date between ${today}::date and ${today}::date + 14 and s.ends_at > now()
                and e.starts_on <= s.date and (e.ends_on is null or e.ends_on > s.date)
              join class_templates t on t.id = s.class_template_id
              join venues v on v.id = s.venue_id
              where st.household_id = ${householdId}
              order by s.starts_at, st.first_name limit 40`,
        );
      case 'family_balance': {
        // A family whose old standing order at the processor charges it (or that has two) has no balance we can vouch
        // for here: its charges there are not all recorded yet, so the bot names no sum.
        const status = await householdPaymentStatus(tx, householdId);
        const paysBy = PAYS_BY[status.route];
        if (status.route === 'processor' || status.route === 'office')
          return { paysBy, balanceAgorot: null, unpaid: [] };
        const l = await ledgerOfHousehold(tx, householdId);
        return {
          paysBy,
          ...(status.ours?.cardLast4 ? { cardLast4: status.ours.cardLast4 } : {}),
          balanceAgorot: l.balance,
          unpaid: l.outstanding.slice(0, 10).map((o) => ({ date: o.occurredOn, agorot: o.amount })),
        };
      }
      case 'pay_balance': {
        // Never ask a family whose standing order at the processor charges it, or one with two, for its money.
        const { route } = await householdPaymentStatus(tx, householdId);
        if (route === 'processor') return { status: 'pays_by_standing_order' };
        if (route === 'office') return { status: 'office_checking' };
        const [open] = await rows<{ url: string | null }>(
          tx,
          sql`select url from payment_links where household_id = ${householdId} and status = 'open'
              order by created_at desc limit 1`,
        );
        if (open) return { status: 'already_sent', url: open.url };
        const l = await ledgerOfHousehold(tx, householdId);
        if (l.balance <= 0) return { status: 'nothing_to_pay', balanceAgorot: l.balance };
        const [h] = await rows<{ name: string }>(
          tx,
          sql`select display_name name from households where id = ${householdId}`,
        );
        const description = 'יתרה פתוחה בבית הספר';
        return act(
          'payment_link',
          { householdId, amountAgorot: l.balance, description },
          proposalSummary({
            kind: 'payment_link',
            family: h?.name ?? '',
            amountAgorot: l.balance,
            description,
          }),
          l.balance,
        );
      }
      case 'family_receipts':
        return (
          await rows<{
            id: string;
            date: string;
            number: string | null;
            agorot: number;
            kind: string;
          }>(
            tx,
            sql`select id, to_char(coalesce(issued_at, created_at) at time zone 'Asia/Jerusalem', 'YYYY-MM-DD') date,
                       number, total_agorot agorot, kind
                from fiscal_documents where household_id = ${householdId} and status = 'issued'
                order by coalesce(issued_at, created_at) desc limit 5`,
          )
        ).map((d) => ({ ...d, link: `${base}/parent/receipts/${d.id}` }));
      case 'missing_forms': {
        const { due, current } = await formsDueFor(tx, householdId);
        const kids = await rows<{ id: string; name: string }>(
          tx,
          sql`select id, first_name name from students where household_id = ${householdId}`,
        );
        return {
          missing: due.map((d) => ({
            form: current.find((f) => f.id === d.formTemplateId)?.title ?? d.kind,
            child: kids.find((k) => k.id === d.studentId)?.name ?? null,
          })),
          link: `${base}/parent/documents`,
        };
      }
      case 'family_transport':
        return rows(
          tx,
          sql`select st.first_name child, r.name route, r.weekdays,
                     to_char(r.leaves_school_at, 'HH24:MI') "leavesSchoolAt", r.ride_minutes "rideMinutes",
                     rr.dropoff_point "dropoffPoint", sc.name school,
                     (select run.status from route_runs run
                      where run.route_id = r.id and run.date = ${today}::date) "todayRun"
              from route_riders rr
              join students st on st.id = rr.student_id and st.household_id = ${householdId}
              join transport_routes r on r.id = rr.route_id and r.active
              join schools sc on sc.id = r.school_id
              where rr.starts_on <= ${today}::date and (rr.ends_on is null or rr.ends_on > ${today}::date)
              order by st.first_name, r.leaves_school_at limit 20`,
        );
      case 'family_makeups':
        return rows(
          tx,
          sql`select c.id "creditId", st.first_name child, c.status, c.reason, c.expires_on::text "expiresOn",
                     (select s.date::text || ' ' || to_char(s.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI')
                        || ' ' || t.name
                      from makeup_bookings b join sessions s on s.id = b.session_id
                      join class_templates t on t.id = s.class_template_id
                      where b.credit_id = c.id and b.status <> 'cancelled' limit 1) booked
              from makeup_credits c join students st on st.id = c.student_id
              where st.household_id = ${householdId} and c.status in ('open', 'booked')
                and c.expires_on >= ${today}::date
              order by c.expires_on limit 20`,
        );
      case 'closures_ahead':
        return rows(
          tx,
          sql`select v.name pool, c.starts_on::text "from", c.ends_on::text "to", c.reason
              from venue_closures c join venues v on v.id = c.venue_id
              where c.ends_on >= ${today}::date order by c.starts_on limit 10`,
        );
      case 'makeup_options': {
        const { creditId } = parse(Ids.credit, input);
        await ownCredit(creditId);
        return (await cleanOffers(creditId)).slice(0, 8).map((o) => ({
          sessionId: o.sessionId,
          date: o.date,
          time: israelLocalDateTime(o.startsAt).slice(11),
          group: o.groupName,
          pool: o.venueName,
        }));
      }
      case 'report_absence': {
        const p = parse(Ids.absence, input);
        const student = await ownChild(p.childId);
        const { started, ...l } = await lessonOf(p.sessionId);
        if (started) throw new DomainError('bot.errors.lessonStarted');
        return act(
          'report_absence',
          {
            studentId: p.childId,
            sessionId: p.sessionId,
            receivedAt: israelLocalDateTime(inbound.receivedAt),
            note: inbound.body.slice(0, 500),
          },
          proposalSummary({ kind: 'report_absence', student, ...l }),
        );
      }
      case 'book_makeup': {
        const p = parse(Ids.makeup, input);
        const student = await ownChild(await ownCredit(p.creditId));
        if (!(await cleanOffers(p.creditId)).some((o) => o.sessionId === p.sessionId))
          throw new DomainError('attendance.errors.notOffered');
        const { started: _, ...l } = await lessonOf(p.sessionId);
        return act(
          'book_makeup',
          { creditId: p.creditId, sessionId: p.sessionId },
          proposalSummary({ kind: 'book_makeup', student, ...l }),
        );
      }
      case 'request_freeze': {
        const p = parse(Ids.freeze, input);
        if (p.fromDate < today) throw new DomainError('bot.errors.pastDate');
        const [place] = await rows<{ studentId: string; group: string }>(
          tx,
          sql`select e.student_id "studentId", t.name "group" from enrollments e
              join students st on st.id = e.student_id and st.household_id = ${householdId}
              join class_templates t on t.id = e.class_template_id
              where e.id = ${p.placeId} and e.status in ('active', 'frozen')`,
        );
        if (!place) throw new DomainError('bot.errors.notYourChild');
        const student = await ownChild(place.studentId);
        return act(
          'freeze',
          { enrollmentId: p.placeId, fromDate: p.fromDate, toDate: p.toDate, reason: p.reason },
          proposalSummary({
            kind: 'freeze',
            student,
            group: place.group,
            date: p.fromDate,
            until: p.toDate,
          }),
        );
      }
      case 'search_knowledge': {
        const q = String((input as { query?: unknown } | null)?.query ?? '');
        return matchKnowledge(q, knowledge, 0.34).slice(0, 5);
      }
      case 'reply_to_parent': {
        if (decision) throw new DomainError('bot.errors.alreadyDecided');
        const a = BotAnswer.safeParse(input);
        if (!a.success) throw new DomainError('bot.errors.badAnswer');
        const known = new Set(knowledge.map((k) => k.id));
        decision = {
          kind: 'answer',
          text: a.data.text,
          knowledgeIds: a.data.knowledgeIds.filter((id) => known.has(id)),
        };
        return { sent: true };
      }
      case 'hand_off_to_office': {
        if (decision) throw new DomainError('bot.errors.alreadyDecided');
        const h = BotHandoff.safeParse(input);
        if (!h.success) throw new DomainError('bot.errors.badHandoff');
        decision = { kind: 'handoff', summary: h.data.summary, reason: h.data.reason };
        return { handedOff: true };
      }
      default:
        throw new DomainError('copilot.errors.unknownTool');
    }
  };
  return { call, decision: () => decision, actions: () => actions };
}

// ─── Running the bot on one message ─────────────────────────────────────────

export type BotRunResult =
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'answered' | 'handed_off'; botReplyId: string };

async function activeKnowledge(tx: Tx): Promise<Knowledge[]> {
  return tx
    .select({ id: botKnowledge.id, question: botKnowledge.question, answer: botKnowledge.answer })
    .from(botKnowledge)
    .where(eq(botKnowledge.status, 'active'))
    .orderBy(desc(botKnowledge.updatedAt))
    .limit(500);
}

/** Whether the brain handles every drafted request of the message (each maps to a kind the owner did not turn off). */
async function brainTakes(tx: Tx, drafted: { kind: string }[]): Promise<boolean> {
  if (drafted.length === 0) return false;
  const levels = (await getAgentSettings(tx)).effective;
  return drafted.every((d) => {
    const kind = agentKindOfDraft(d.kind as TriageActionKind);
    return kind !== null && levels[kind] !== 'off';
  });
}

/**
 * Runs the bot on one inbound message, inside the tenant's worker transaction. Returns what it did; a message it
 * skips stays in the inbox exactly as before. `model` null (no key, no fake) hands every question to the office.
 */
export async function runParentBot(
  tx: Tx,
  ctx: ServiceContext,
  model: CopilotModel | null,
  inboundMessageId: string,
  /** Where links the bot sends point (the worker's RSWIM_PUBLIC_URL). */
  opts: { publicUrl?: string } = {},
): Promise<BotRunResult> {
  const [row] = await tx
    .select()
    .from(inboundMessages)
    .where(eq(inboundMessages.id, inboundMessageId));
  if (!row) return { outcome: 'skipped', reason: 'not_found' };
  const [done] = await tx
    .select({ id: botReplies.id })
    .from(botReplies)
    .where(eq(botReplies.inboundMessageId, row.id));
  if (done) return { outcome: 'skipped', reason: 'already' };
  // The owner answering a waiting action on WhatsApp is the brain's (brain-inbound.ts), not a family's question.
  if (await isOwnerReply(tx, row)) return { outcome: 'skipped', reason: 'owner_reply' };
  // A person at the office took this conversation (W9): no bot answers until they give it back.
  if (await chatHeld(tx, row.fromPhoneE164)) return { outcome: 'skipped', reason: 'taken_over' };
  // A picture, voice note or sticker comes in with no text: the bot can't read it, so it stays in the inbox for a
  // person instead of an answer like "I got an empty message" (Reut, 2026-12-20).
  if (!hasText(row.body)) return { outcome: 'skipped', reason: 'no_text' };
  // A burst of lines gets one answer: the newest message's, which sees this one in its earlier turns. A newer line
  // with no text doesn't count, so "text + picture" still gets its text answered.
  if (await newerFromSender(tx, row)) return { outcome: 'skipped', reason: 'newer_message' };
  // A new customer (a lead, not a family) gets the front-desk bot (lead-bot.ts, WhatsApp track W2).
  if (row.householdId === null && row.leadId !== null) return runLeadBot(tx, ctx, model, row, opts);
  // A freediving club's registered diver gets the divers' bot (diver-bot.ts, WhatsApp track W6).
  if (row.householdId === null && row.staffMemberId === null) {
    const diver = await diverByPhone(tx, row.fromPhoneE164);
    if (diver) return runDiverBot(tx, ctx, model, row, diver, opts);
  }
  const drafted = await tx
    .select({ id: triageActions.id, kind: triageActions.kind })
    .from(triageActions)
    .where(and(eq(triageActions.inboundMessageId, row.id), eq(triageActions.status, 'pending')));
  const route = botRoute({
    // The bot is a plan feature (growth and pro) as well as the school's own switch.
    enabled: (await commsRules(tx)).botEnabled && (await hasFeature(tx, 'parent_bot')),
    family: row.householdId !== null && row.guardianId !== null,
    isStaff: row.staffMemberId !== null,
    open: row.status === 'new' || row.status === 'needs_human',
    intent: row.intent as Parameters<typeof botRoute>[0]['intent'],
    actionDrafted: drafted.length > 0,
    brainTakesDraft: await brainTakes(tx, drafted),
    text: row.body,
  });
  if (route.route === 'skip') return { outcome: 'skipped', reason: route.reason };

  const householdId = row.householdId as string;
  const guardian = (await guardiansOfHouseholds(tx, [householdId])).find(
    (g) => g.id === row.guardianId,
  );
  if (!guardian) return { outcome: 'skipped', reason: 'not_family' };

  let decision: Decision;
  let actions: BotAction[] = [];
  let trace: CopilotTraceStep[] = [];
  let modelName = 'rules';
  // The month's AI allowance used up: the office answers, as when there is no model.
  const overCap = route.route !== 'handoff' && model !== null && !(await aiAllowed(tx));
  if (route.route === 'handoff' || !model || overCap) {
    decision = {
      kind: 'handoff',
      reason: route.route === 'handoff' ? route.reason : overCap ? 'ai_cap' : 'model_failed',
      summary: row.body.slice(0, 500),
    };
  } else {
    modelName = model.name;
    const today = await todayIL(tx);
    const knowledge = await activeKnowledge(tx);
    const children = await rows<{ n: string }>(
      tx,
      sql`select first_name n from students where household_id = ${householdId} order by dob`,
    );
    const box = botToolbox(tx, ctx, householdId, today, knowledge, row, opts.publicUrl);
    const system = guarded(
      botSystem({
        school: await schoolName(tx, ctx.orgId),
        today,
        guardian: guardian.firstName,
        children: children.map((c) => c.n),
        facts: policyFacts((await resolvePolicyFor(tx, { date: today })).rules),
        knowledge: knowledge.slice(0, KNOWLEDGE_IN_PROMPT),
      }),
    );
    let failed = false;
    // The last day's turns with this number, so an answer to the bot's own question is understood.
    const prompt = promptWithConversation(await earlierTurns(tx, row), row.body);
    const usage: ClaudeUsage[] = [];
    try {
      const out = await trackUsage(usage, () =>
        model.run({
          system,
          prompt,
          tools: BOT_TOOLS,
          callTool: box.call,
        }),
      );
      trace = out.trace;
    } catch {
      failed = true;
    }
    await recordAiUsage(tx, ctx.orgId, 'parent_bot', usage);
    actions = box.actions();
    decision = box.decision() ?? {
      kind: 'handoff',
      reason: failed ? 'model_failed' : 'unknown',
      summary: row.body.slice(0, 500),
    };
  }

  // What the bot did through the brain replaces the inbox's draft of the same request.
  const acted = actions.some((a) => a.status !== 'failed');
  if (acted && drafted.length > 0)
    await tx
      .update(triageActions)
      .set({ status: 'dismissed', decidedAt: new Date() })
      .where(and(eq(triageActions.inboundMessageId, row.id), eq(triageActions.status, 'pending')));

  const addressee = { ...guardian, whatsappOptIn: true };
  let messageId: string | null = null;
  if (decision.kind === 'answer') {
    const m = await enqueueMessage(tx, ctx, {
      guardian: addressee,
      templateKey: 'free_text',
      vars: { text: decision.text },
      idempotencyKey: `bot:${row.id}`,
      inboundMessageId: row.id,
    });
    messageId = m.id;
    // A draft the office would approve stays in the inbox unless the bot acted on the message itself.
    if (drafted.length === 0 || acted)
      await tx
        .update(inboundMessages)
        .set({ status: 'actioned', handledAt: new Date() })
        .where(eq(inboundMessages.id, row.id));
  } else {
    // The family hears once in a while that a person will answer, not after every message of a burst.
    const [last] = await rows<{ at: Date }>(
      tx,
      sql`select b.created_at at from bot_replies b
          where b.household_id = ${householdId} and b.outcome = 'handed_off' and b.message_id is not null
          order by b.created_at desc limit 1`,
    );
    if (handoffNoteDue(last ? new Date(last.at) : null, new Date())) {
      const m = await enqueueMessage(tx, ctx, {
        guardian: addressee,
        templateKey: 'bot_handoff',
        vars: {},
        idempotencyKey: `bot:${row.id}`,
        inboundMessageId: row.id,
      });
      messageId = m.id;
    }
    await tx
      .update(inboundMessages)
      .set({ status: 'needs_human' })
      .where(eq(inboundMessages.id, row.id));
  }
  const [saved] = await tx
    .insert(botReplies)
    .values({
      organizationId: ctx.orgId,
      inboundMessageId: row.id,
      householdId,
      outcome: decision.kind === 'answer' ? 'answered' : 'handed_off',
      model: modelName,
      answer: decision.kind === 'answer' ? decision.text : null,
      handoffReason: decision.kind === 'handoff' ? decision.reason : null,
      handoffSummary: decision.kind === 'handoff' ? decision.summary : null,
      knowledgeIds: decision.kind === 'answer' ? decision.knowledgeIds : [],
      trace,
      messageId,
    })
    .returning({ id: botReplies.id });
  return {
    outcome: decision.kind === 'answer' ? 'answered' : 'handed_off',
    botReplyId: (saved as { id: string }).id,
  };
}

// ─── The rules-based stand-in ───────────────────────────────────────────────

const HE_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const dm = (date: string) => `${Number(date.slice(8, 10))}.${Number(date.slice(5, 7))}`;

/**
 * A model stand-in for demos and tests (RSWIM_BOT_FAKE=1): it answers from a matching knowledge entry, or the
 * family's next lessons, balance or makeups, and hands everything else to the office. It never sees an API key.
 */
export class FakeParentBotModel implements CopilotModel {
  readonly name = 'fake:rules';

  async run(input: CopilotRunInput) {
    input = { ...input, prompt: customerText(input.prompt) };
    // A new customer's message carries the front-desk tools: the lead bot's stand-in answers it.
    if (input.tools.some((t) => t.name === 'reply_to_lead'))
      return new FakeLeadBotModel().run(input);
    if (input.tools.some((t) => t.name === 'reply_to_diver'))
      return new FakeDiverBotModel().run(input);
    const trace: CopilotTraceStep[] = [];
    const use = async <T>(tool: string, args: unknown) => {
      const r = await traced(input, trace, tool, args);
      return r.error ? null : (JSON.parse(r.text) as T);
    };
    const reply = async (text: string, knowledgeIds: string[] = []) => {
      await use('reply_to_parent', { text, knowledgeIds });
      return { answer: text, trace, incomplete: false };
    };
    const handoff = async (summary: string) => {
      await use('hand_off_to_office', { summary, reason: 'unknown' });
      return { answer: '', trace, incomplete: false };
    };
    type Lesson = {
      childId: string;
      sessionId: string;
      placeId: string;
      child: string;
      date: string;
      weekday: number;
      startsAt: string;
      group: string;
      pool: string;
      status: string;
    };
    type ActOut = { status: 'done' | 'waiting' | 'failed' | 'not_allowed' };
    /** The scheduled lessons of the child the message names, or of every child when it names none. */
    const lessonsOfNamed = async () => {
      const l = ((await use<Lesson[]>('family_lessons', {})) ?? []).filter(
        (x) => x.status === 'scheduled',
      );
      const named = l.filter((x) => input.prompt.includes(x.child));
      return named.length ? named : l;
    };
    /** What the family hears after an action, by the brain's answer. */
    const afterAct = (out: ActOut | null, done: string, what: string) => {
      if (!out || out.status === 'not_allowed')
        return handoff(`ההורה מבקש/ת ${what}: "${input.prompt}"`);
      if (out.status === 'failed')
        return reply(`לא הצלחתי ${what} לפי הכללים של בית הספר. נבדוק ונחזור אליכם.`);
      return reply(out.status === 'done' ? done : `קיבלנו 🙏 ${what}: המשרד יאשר בקרוב.`);
    };

    const [hit] = (await use<Knowledge[]>('search_knowledge', { query: input.prompt })) ?? [];
    if (hit) return reply(hit.answer, [hit.id]);
    switch (fakeBotIntent(input.prompt)) {
      case 'absence': {
        // A lesson already under way can't be missed any more: report the next one that hasn't started.
        const now = israelLocalDateTime(new Date());
        const [next] = (await lessonsOfNamed()).filter((x) => `${x.date}T${x.startsAt}` > now);
        if (!next) return handoff(`הודעה על היעדרות בלי שיעור קרוב: "${input.prompt}"`);
        const out = await use<ActOut>('report_absence', {
          childId: next.childId,
          sessionId: next.sessionId,
        });
        return afterAct(
          out,
          `רשמנו ש${next.child} לא יגיע/תגיע ביום ${HE_DAYS[next.weekday]} ${dm(next.date)} 👍`,
          `לרשום היעדרות של ${next.child}`,
        );
      }
      case 'book_makeup': {
        const credits =
          (await use<{ creditId: string; child: string; status: string }[]>(
            'family_makeups',
            {},
          )) ?? [];
        const credit =
          credits.find((c) => c.status === 'open' && input.prompt.includes(c.child)) ??
          credits.find((c) => c.status === 'open');
        if (!credit) return reply('כרגע אין שיעורי השלמה פתוחים לקבוע.');
        const [first] =
          (await use<{ sessionId: string; date: string; time: string; group: string }[]>(
            'makeup_options',
            { creditId: credit.creditId },
          )) ?? [];
        if (!first) return handoff(`ההורה רוצה לקבוע השלמה ל${credit.child} ואין מקום פנוי מתאים`);
        const out = await use<ActOut>('book_makeup', {
          creditId: credit.creditId,
          sessionId: first.sessionId,
        });
        return afterAct(
          out,
          `קבענו ל${credit.child} השלמה ב-${dm(first.date)} בשעה ${first.time}, ${first.group} 🏊`,
          `לקבוע השלמה ל${credit.child}`,
        );
      }
      case 'freeze': {
        const dates = fakeFreezeDates(input.prompt);
        const [place] = await lessonsOfNamed();
        if (!dates || !place) return handoff(`בקשת הקפאה: "${input.prompt}"`);
        const out = await use<ActOut>('request_freeze', {
          placeId: place.placeId,
          fromDate: dates.from,
          toDate: dates.to,
          reason: 'other',
        });
        return afterAct(
          out,
          `רשמנו הקפאה ל${place.child} מ-${dm(dates.from)} עד ${dm(dates.to)}.`,
          `להקפיא את ${place.child}`,
        );
      }
      case 'lessons': {
        const l = (await use<Lesson[]>('family_lessons', {})) ?? [];
        const next = l.filter((x) => x.status === 'scheduled');
        if (!next.length)
          return handoff(
            `ההורה שואל/ת על שיעורים ואין שיעור מתוכנן בשבועיים הקרובים: "${input.prompt}"`,
          );
        const firsts = [...new Map(next.map((x) => [x.child, x])).values()];
        return reply(
          firsts
            .map(
              (x) =>
                `השיעור הבא של ${x.child}: יום ${HE_DAYS[x.weekday]} ${dm(x.date)} בשעה ${x.startsAt}, ${x.group} ב${x.pool}.`,
            )
            .join('\n'),
        );
      }
      case 'pay': {
        const out = await use<
          | ActOut
          | { status: 'already_sent'; url: string | null }
          | { status: 'nothing_to_pay' | 'pays_by_standing_order' | 'office_checking' }
        >('pay_balance', {});
        if (out?.status === 'nothing_to_pay') return reply('אין יתרה פתוחה, אין מה לשלם כרגע 🙂');
        if (out?.status === 'pays_by_standing_order')
          return reply('התשלום החודשי שלכם יורד בהוראת הקבע הקיימת, אין צורך לשלם בנפרד 🙂');
        if (out?.status === 'office_checking')
          return handoff(`בקשה לשלם ממשפחה עם שתי הוראות קבע: "${input.prompt}"`);
        if (out?.status === 'already_sent')
          return reply(
            'url' in out && out.url
              ? `הנה הקישור לתשלום: ${out.url}`
              : 'קישור לתשלום כבר בדרך אליכם בהודעה נפרדת 🙏',
          );
        return afterAct(
          out as ActOut | null,
          'שלחנו לכם קישור לתשלום בהודעה נפרדת 🙏',
          'לשלוח קישור לתשלום',
        );
      }
      case 'receipts': {
        const d =
          (await use<{ date: string; number: string | null; agorot: number; link: string }[]>(
            'family_receipts',
            {},
          )) ?? [];
        if (!d.length) return reply('עוד לא הופקו לכם קבלות.');
        return reply(
          d
            .slice(0, 3)
            .map(
              (x) =>
                `קבלה${x.number ? ` ${x.number}` : ''} מ-${dm(x.date)} על ${Math.round(x.agorot / 100)} ₪: ${x.link}`,
            )
            .join('\n'),
        );
      }
      case 'forms': {
        const f = await use<{ missing: { form: string; child: string | null }[]; link: string }>(
          'missing_forms',
          {},
        );
        if (!f) return handoff(`שאלה על טפסים: "${input.prompt}"`);
        if (!f.missing.length) return reply('כל הטפסים חתומים, הכול מסודר 👍');
        return reply(
          `נשאר לחתום על: ${f.missing.map((m) => (m.child ? `${m.form} (${m.child})` : m.form)).join(', ')}.\nאפשר לחתום כאן: ${f.link}`,
        );
      }
      case 'transport': {
        const t =
          (await use<
            {
              child: string;
              route: string;
              weekdays: number[];
              leavesSchoolAt: string;
              school: string;
              dropoffPoint: string | null;
              todayRun: string | null;
            }[]
          >('family_transport', {})) ?? [];
        if (!t.length) return handoff(`שאלה על הסעה, ואין לילדים הסעה רשומה: "${input.prompt}"`);
        const RUN: Record<string, string> = {
          planned: 'ההסעה של היום מתוכננת כרגיל',
          underway: 'ההסעה של היום כבר בדרך',
          done: 'ההסעה של היום הגיעה',
          cancelled: 'ההסעה של היום בוטלה',
        };
        return reply(
          t
            .map(
              (x) =>
                `${x.child}: ${x.route}, בימי ${x.weekdays.map((w) => HE_DAYS[w]).join(', ')}, יוצאת מ${x.school} ב-${x.leavesSchoolAt}${x.dropoffPoint ? `, ירידה ב${x.dropoffPoint}` : ''}.${x.todayRun ? ` ${RUN[x.todayRun] ?? ''}.` : ''}`,
            )
            .join('\n'),
        );
      }
      case 'balance': {
        const b = await use<{ paysBy: string; balanceAgorot: number | null }>('family_balance', {});
        if (!b) return handoff(`שאלה על תשלום: "${input.prompt}"`);
        if (b.paysBy === 'standing_order_at_processor')
          return reply(
            'התשלום החודשי שלכם יורד בהוראת הקבע הקיימת. לשאלה על סכום מסוים, המשרד יחזור אליכם.',
          );
        if (b.balanceAgorot == null) return handoff(`שאלה על תשלום: "${input.prompt}"`);
        const nis = Math.abs(Math.round(b.balanceAgorot / 100));
        return reply(
          b.balanceAgorot > 0
            ? `היתרה לתשלום כרגע היא ${nis} ₪.`
            : b.balanceAgorot < 0
              ? `יש לכם זיכוי של ${nis} ₪, אין מה לשלם כרגע.`
              : 'אין יתרה פתוחה, הכול שולם 🙂',
        );
      }
      case 'makeups': {
        const c =
          (await use<{ child: string; status: string; expiresOn: string; booked: string | null }[]>(
            'family_makeups',
            {},
          )) ?? [];
        if (!c.length) return reply('כרגע אין שיעורי השלמה פתוחים.');
        return reply(
          c
            .map((x) =>
              x.booked
                ? `ל${x.child} נקבעה השלמה: ${x.booked}.`
                : `ל${x.child} יש השלמה פתוחה עד ${dm(x.expiresOn)}. אפשר לקבוע אותה באזור האישי.`,
            )
            .join('\n'),
        );
      }
      default:
        return handoff(`שאלה שאין לי עליה תשובה: "${input.prompt}"`);
    }
  }
}

// ─── The office's side ──────────────────────────────────────────────────────

/** The bot's recent work, newest first, with the family's message. */
export async function listBotReplies(
  tx: Tx,
  q: { outcome?: 'answered' | 'handed_off'; review?: BotReview; limit?: number } = {},
) {
  const list = await tx
    .select({
      reply: botReplies,
      body: inboundMessages.body,
      receivedAt: inboundMessages.receivedAt,
      inboundStatus: inboundMessages.status,
    })
    .from(botReplies)
    .innerJoin(inboundMessages, eq(inboundMessages.id, botReplies.inboundMessageId))
    .where(
      and(
        q.outcome ? eq(botReplies.outcome, q.outcome) : undefined,
        q.review ? eq(botReplies.review, q.review) : undefined,
      ),
    )
    .orderBy(desc(botReplies.createdAt))
    .limit(q.limit ?? 100);
  const households = [...new Set(list.map((r) => r.reply.householdId).filter((h) => h !== null))];
  const names = households.length
    ? await tx
        .select({ id: schema.households.id, n: schema.households.displayName })
        .from(schema.households)
        .where(inArray(schema.households.id, households))
    : [];
  // New customers (W2): the lead's name or phone, linked to its page.
  const leadIds = [...new Set(list.map((r) => r.reply.leadId).filter((l) => l !== null))];
  const leadNames = leadIds.length
    ? await tx
        .select({ id: schema.leads.id, name: schema.leads.name, phone: schema.leads.phoneE164 })
        .from(schema.leads)
        .where(inArray(schema.leads.id, leadIds))
    : [];
  // A club's divers (W6).
  const diverIds = [...new Set(list.map((r) => r.reply.diverId).filter((d) => d !== null))];
  const diverNames = diverIds.length
    ? await tx
        .select({
          id: schema.diveDivers.id,
          first: schema.diveDivers.firstName,
          last: schema.diveDivers.lastName,
        })
        .from(schema.diveDivers)
        .where(inArray(schema.diveDivers.id, diverIds))
    : [];
  // What the bot did through the brain; the journal is the owner's, so the office sees none.
  const inboundIds = list.map((r) => r.reply.inboundMessageId);
  const actions = inboundIds.length
    ? await tx
        .select({
          id: schema.copilotActions.id,
          inboundMessageId: schema.copilotActions.inboundMessageId,
          kind: schema.copilotActions.kind,
          status: schema.copilotActions.status,
          summary: schema.copilotActions.summary,
        })
        .from(schema.copilotActions)
        .where(inArray(schema.copilotActions.inboundMessageId, inboundIds))
    : [];
  return list.map((r) => ({
    ...r.reply,
    body: r.body,
    receivedAt: r.receivedAt,
    inboundStatus: r.inboundStatus,
    family:
      names.find((n) => n.id === r.reply.householdId)?.n ??
      ((d) => (d ? `${d.first} ${d.last}` : null))(
        diverNames.find((d) => d.id === r.reply.diverId),
      ),
    lead: leadNames.find((l) => l.id === r.reply.leadId) ?? null,
    actions: actions
      .filter((a) => a.inboundMessageId === r.reply.inboundMessageId)
      .map((a) => ({
        id: a.id,
        kind: a.kind as AgentActionKind,
        status: a.status as CopilotActionStatus,
        summary: a.summary as { code: string; params: Record<string, string | number> },
      })),
  }));
}

/** Counts for the bot screen's header. */
export async function botStats(tx: Tx) {
  const [s] = await rows<{
    answered: number;
    handedOff: number;
    unreviewed: number;
    bad: number;
    suggestions: number;
  }>(
    tx,
    sql`select count(*) filter (where outcome = 'answered')::int answered,
               count(*) filter (where outcome = 'handed_off')::int "handedOff",
               count(*) filter (where outcome = 'answered' and review = 'unreviewed')::int unreviewed,
               count(*) filter (where review = 'bad')::int bad,
               (select count(*) from bot_knowledge where status = 'suggested')::int suggestions
        from bot_replies where created_at > now() - interval '30 days'`,
  );
  return s as NonNullable<typeof s>;
}

export const BotReviewInput = z.object({ id: z.uuid(), review: z.enum(['good', 'bad']) });

/** The office marks an answer good or bad. */
export async function reviewBotReply(
  tx: Tx,
  ctx: ServiceContext,
  raw: z.input<typeof BotReviewInput>,
) {
  const input = BotReviewInput.parse(raw);
  const r = await tx
    .update(botReplies)
    .set({ review: input.review, reviewedBy: ctx.userId, reviewedAt: new Date() })
    .where(and(eq(botReplies.id, input.id), eq(botReplies.outcome, 'answered')))
    .returning({ id: botReplies.id });
  if (!r.length) throw new DomainError('common.errors.notFound');
}

export async function listKnowledge(tx: Tx, statuses: BotKnowledgeStatus[]) {
  return tx
    .select()
    .from(botKnowledge)
    .where(inArray(botKnowledge.status, statuses))
    .orderBy(desc(botKnowledge.updatedAt));
}

export const KnowledgeInput = z.object({
  /** Empty for a new entry. */
  id: z.union([z.uuid(), z.literal('')]).default(''),
  question: requiredText(500),
  answer: requiredText(1000),
  /** A suggestion saved with this ticked becomes active. */
  approve: checkbox().default(false),
});
export type KnowledgeInput = z.input<typeof KnowledgeInput>;

/**
 * The office writes or edits an entry. A new entry is active at once; editing a suggestion keeps it a suggestion unless
 * it is approved in the same step.
 */
export async function saveKnowledge(tx: Tx, ctx: ServiceContext, raw: KnowledgeInput) {
  const input = KnowledgeInput.parse(raw);
  if (!input.id) {
    const [r] = await tx
      .insert(botKnowledge)
      .values({
        organizationId: ctx.orgId,
        question: input.question,
        answer: input.answer,
        status: 'active',
        source: 'office',
        createdBy: ctx.userId,
        decidedBy: ctx.userId,
        decidedAt: new Date(),
      })
      .returning({ id: botKnowledge.id });
    return (r as { id: string }).id;
  }
  const [cur] = await tx.select().from(botKnowledge).where(eq(botKnowledge.id, input.id));
  if (!cur) throw new DomainError('common.errors.notFound');
  const activate = input.approve && cur.status === 'suggested';
  await tx
    .update(botKnowledge)
    .set({
      question: input.question,
      answer: input.answer,
      ...(activate ? { status: 'active', decidedBy: ctx.userId, decidedAt: new Date() } : {}),
    })
    .where(eq(botKnowledge.id, input.id));
  return input.id;
}

export const KnowledgeStatusInput = z.object({
  id: z.uuid(),
  status: z.enum(['active', 'archived']),
});

/** Approve a suggestion as it is, archive an entry (or a suggestion), or bring an archived entry back. */
export async function setKnowledgeStatus(
  tx: Tx,
  ctx: ServiceContext,
  raw: z.input<typeof KnowledgeStatusInput>,
) {
  const input = KnowledgeStatusInput.parse(raw);
  const r = await tx
    .update(botKnowledge)
    .set({ status: input.status, decidedBy: ctx.userId, decidedAt: new Date() })
    .where(eq(botKnowledge.id, input.id))
    .returning({ id: botKnowledge.id });
  if (!r.length) throw new DomainError('common.errors.notFound');
}

/** Every question the knowledge base has, whatever its status (the WhatsApp scan skips them). */
export async function knowledgeQuestions(tx: Tx): Promise<string[]> {
  const r = await tx.select({ q: botKnowledge.question }).from(botKnowledge);
  return r.map((x) => x.q);
}

const sameQuestion = (q: string) => q.replace(/[\s?!.,״"׳']+/g, ' ').trim();

/**
 * The answers the WhatsApp scan read from the business's own chats, kept as suggestions for the owner's approval (the
 * bot never uses a suggestion). A question the knowledge base already has, in any status, is skipped, so a second
 * scan adds only what is new. Answers how many it added.
 */
export async function suggestScannedKnowledge(
  tx: Tx,
  ctx: ServiceContext,
  entries: readonly { question: string; answer: string }[],
): Promise<number> {
  const seen = new Set((await knowledgeQuestions(tx)).map(sameQuestion));
  let added = 0;
  for (const e of entries) {
    const question = e.question.trim().slice(0, 500);
    const answer = e.answer.trim().slice(0, 1000);
    if (!question || !answer || seen.has(sameQuestion(question))) continue;
    seen.add(sameQuestion(question));
    await tx.insert(botKnowledge).values({
      organizationId: ctx.orgId,
      question,
      answer,
      status: 'suggested',
      source: 'whatsapp',
      createdBy: ctx.userId,
    });
    added++;
  }
  return added;
}

/** The owner approves every waiting suggestion at once. Answers how many became active. */
export async function approveAllKnowledge(tx: Tx, ctx: ServiceContext): Promise<number> {
  const r = await tx
    .update(botKnowledge)
    .set({ status: 'active', decidedBy: ctx.userId, decidedAt: new Date() })
    .where(eq(botKnowledge.status, 'suggested'))
    .returning({ id: botKnowledge.id });
  return r.length;
}
