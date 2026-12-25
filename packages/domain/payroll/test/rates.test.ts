/**
 * The rates board (payroll screen): the owner sets one rate per instructor, per hour or per lesson, and sees what the
 * month comes to from the lessons held. Pit's example: ₪80 an hour, three 45-minute lessons = 2.25 hours = ₪180 gross.
 * Every person is fake.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORG_RULES } from '@rswim/contracts';
import { asUser, type Tx } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import { routingForEmployment, setBaseRate } from '@rswim/domain-staff';
import { previousPeriod, rateBoard } from '../src';

let t: TestDatabase;
let ctx: ServiceContext;
let period = '';
let today = '';
const staff = { ronit: '', yoni: '' };

const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: ctx.userId as string, org_id: ctx.orgId }, fn);
const board = async () => {
  const rows = await owner((tx) => rateBoard(tx, period, today));
  return Object.fromEntries(rows.map((r) => [r.staffId, r]));
};
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const de = toDomainError(e);
    if (de) return de.code;
    throw e;
  }
  return null;
};

beforeAll(async () => {
  t = await createTestDatabase();
  const [org] = await q(
    `insert into organizations (slug, name) values ('rates', 'שחייה דמו') returning id`,
  );
  const [u] = await q(`insert into auth.users (email) values ('owner@example.test') returning id`);
  await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')`, [
    org.id,
    u.id,
  ]);
  ctx = { orgId: org.id, userId: u.id };
  await q(
    `insert into policy_sets (organization_id, scope_type, effective_from, rules) values ($1, 'org', '2025-01-01', $2)`,
    [ctx.orgId, JSON.stringify(DEFAULT_ORG_RULES)],
  );
  const [d] = await q(`select app.today()::text as d`);
  today = d.d as string;
  period = previousPeriod(today.slice(0, 7));
  for (const [key, first, type] of [
    ['ronit', 'רונית', 'employee'],
    ['yoni', 'יוני', 'freelancer_exempt'],
  ] as const) {
    const [s] = await q(
      `insert into staff_members (organization_id, first_name, last_name, gender, employment_type)
       values ($1, $2, 'דמו', 'female', $3) returning id`,
      [ctx.orgId, first, type],
    );
    staff[key] = s.id;
  }
  const [v] = await q(
    `insert into venues (organization_id, name) values ($1, 'בריכה (דמו)') returning id`,
    [ctx.orgId],
  );
  const [pool] = await q(
    `insert into pools (organization_id, venue_id, name) values ($1, $2, 'ראשית') returning id`,
    [ctx.orgId, v.id],
  );
  const [p] = await q(
    `insert into programs (organization_id, code, kind, name_he, default_duration_min, default_capacity)
     values ($1, 'kids', 'group_kids', 'קבוצת ילדים', 45, 6) returning id`,
    [ctx.orgId],
  );
  const [tpl] = await q(
    `insert into class_templates (organization_id, name, program_id, venue_id, pool_id, weekday, starts_at,
                                  duration_min, capacity, effective_from)
     values ($1, 'צפרדעים', $2, $3, $4, 2, '16:00', 45, 6, '2025-01-01') returning id`,
    [ctx.orgId, p.id, v.id, pool.id],
  );
  const lesson = async (day: string, who: string, status = 'scheduled') => {
    const date = `${period}-${day}`;
    const [s] = await q(
      `insert into sessions (organization_id, class_template_id, venue_id, date, starts_at, ends_at, status)
       values ($1, $2, $3, $4::date, ($4::date + '16:00'::time) at time zone 'Asia/Jerusalem',
               ($4::date + '16:45'::time) at time zone 'Asia/Jerusalem', $5) returning id`,
      [ctx.orgId, tpl.id, v.id, date, status],
    );
    await q(
      `insert into session_staff (organization_id, session_id, staff_member_id, role) values ($1, $2, $3, 'lead')`,
      [ctx.orgId, s.id, who],
    );
  };
  await lesson('05', staff.ronit);
  await lesson('12', staff.ronit);
  await lesson('19', staff.ronit);
  await lesson('26', staff.ronit, 'cancelled_by_school'); // not held: not paid
  await lesson('06', staff.yoni);
  await lesson('13', staff.yoni);
});

afterAll(async () => {
  await t?.drop();
});

describe('rates board', () => {
  it('shows every active instructor without a rate, with the lessons held and nothing priced', async () => {
    const b = await board();
    expect(b[staff.ronit]).toMatchObject({
      rate: null,
      hasAnyRate: false,
      lessons: 3,
      minutes: 135,
      grossAgorot: 0,
      unpriced: 3,
    });
  });

  it('₪80 an hour: three 45-minute lessons are 2.25 hours, ₪180 gross', async () => {
    await owner((tx) =>
      setBaseRate(tx, ctx, {
        staffMemberId: staff.ronit,
        basis: 'per_hour',
        amountAgorot: 8000,
        effectiveFrom: `${period}-01`,
      }),
    );
    const r = (await board())[staff.ronit];
    expect(r?.rate).toMatchObject({ basis: 'per_hour', amountAgorot: 8000, routing: 'payslip' });
    expect(r).toMatchObject({ grossAgorot: 18000, unpriced: 0, hasAnyRate: true });
  });

  it('per lesson: the amount times the lessons held; a freelancer is paid by transfer', async () => {
    await owner((tx) =>
      setBaseRate(tx, ctx, {
        staffMemberId: staff.yoni,
        basis: 'per_session',
        amountAgorot: 7000,
        effectiveFrom: `${period}-01`,
      }),
    );
    const r = (await board())[staff.yoni];
    expect(r?.rate).toMatchObject({ basis: 'per_session', routing: 'transfer' });
    expect(r?.grossAgorot).toBe(14000);
  });

  it('saving again on the same date corrects the rate in place, even from per hour to per lesson', async () => {
    await owner((tx) =>
      setBaseRate(tx, ctx, {
        staffMemberId: staff.ronit,
        basis: 'per_session',
        amountAgorot: 6500,
        effectiveFrom: `${period}-01`,
      }),
    );
    const rows = await q(`select * from pay_rules where staff_member_id = $1`, [staff.ronit]);
    expect(rows).toHaveLength(1);
    expect((await board())[staff.ronit]?.grossAgorot).toBe(19500);
  });

  it('a new rate from a later date ends the old one there; lessons before it keep the old rate', async () => {
    await owner((tx) =>
      setBaseRate(tx, ctx, {
        staffMemberId: staff.ronit,
        basis: 'per_hour',
        amountAgorot: 8000,
        effectiveFrom: `${period}-15`,
      }),
    );
    // 5th and 12th at ₪65 a lesson, the 19th: 45 min at ₪80 an hour = ₪60.
    const r = (await board())[staff.ronit];
    expect(r?.grossAgorot).toBe(6500 * 2 + 6000);
    expect(r?.rate).toMatchObject({ basis: 'per_hour', amountAgorot: 8000 });
    const rows = await q(
      `select effective_from::text as f, effective_to::text as e from pay_rules where staff_member_id = $1 order by 1`,
      [staff.ronit],
    );
    expect(rows).toEqual([
      { f: `${period}-01`, e: `${period}-15` },
      { f: `${period}-15`, e: null },
    ]);
  });

  it('refuses a rate dated before one that starts later', async () => {
    expect(
      await codeOf(
        owner((tx) =>
          setBaseRate(tx, ctx, {
            staffMemberId: staff.ronit,
            basis: 'per_hour',
            amountAgorot: 9000,
            effectiveFrom: `${period}-10`,
          }),
        ),
      ),
    ).toBe('settings.errors.laterRateExists');
  });

  it('routes freelancers by transfer and everyone else on the payslip', () => {
    expect(routingForEmployment('freelancer_exempt')).toBe('transfer');
    expect(routingForEmployment('freelancer_licensed')).toBe('transfer');
    expect(routingForEmployment('employee')).toBe('payslip');
    expect(routingForEmployment('hybrid')).toBe('payslip');
  });
});
