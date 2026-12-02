/**
 * Support access: a platform admin enters a school from the console and works in it as its owner, with every screen
 * the owner has (docs/PLATFORM-SUPPORT.md). Nobody shares a password: the admin keeps their own sign-in, and the
 * visit gives them an owner membership in that school for as long as it lasts. Leaving takes it away again, or puts
 * back what they had there before.
 *
 * Every visit is a row in `platform_support_sessions` (the platform's own database), and the school's own audit log
 * records the entry, the exit and, through the web app, each change the admin saved there. Works for a shared school
 * and for a school with its own database (`school` is then that database; the directory is updated so the next
 * token carries the school).
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { sql, type Db, type Tx } from '@rswim/db';
import { DomainError } from '@rswim/domain-core';
import { mirrorUsers, syncUp } from './sync';

export interface SupportVisit {
  id: string;
  organizationId: string;
  startedAt: Date;
}

export interface EnteredSchool {
  visitId: string;
  organizationId: string;
  name: string;
  vertical: 'swim' | 'freediving';
}

/** Finds the database that holds a school's data (the platform's own one for a shared school). */
export type SchoolDb = (orgId: string) => Promise<Db>;

type Row = Record<string, unknown>;

const rows = async <T extends Row>(tx: Tx, q: ReturnType<typeof sql>): Promise<T[]> =>
  (await tx.execute<T>(q)).rows as T[];

/** Statements below run as the web server's own connection; the claims only name the actor for the audit triggers. */
const actAs = (tx: Tx, userId: string, orgId: string) =>
  tx.execute(
    sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, org_id: orgId })}, true)`,
  );

const audit = (tx: Tx, orgId: string, userId: string, action: string, visitId: string, diff: Row) =>
  tx.execute(
    sql`insert into audit_log (organization_id, actor_id, action, subject_type, subject_id, diff)
        values (${orgId}::uuid, ${userId}::uuid, ${action}, 'platform_support', ${visitId}, ${JSON.stringify(diff)}::jsonb)`,
  );

/** Read live from the table: a token that still says "platform admin" after removal is not enough. */
async function assertPlatformAdmin(tx: Tx, userId: string): Promise<void> {
  const [row] = await rows<{ ok: boolean }>(
    tx,
    sql`select exists (select 1 from platform_admins where user_id = ${userId}::uuid) ok`,
  );
  if (!row?.ok) throw new DomainError('common.errors.forbidden');
}

/** The admin's open visits (normally at most one). */
export async function openSupportVisits(control: Db, userId: string): Promise<SupportVisit[]> {
  return control.transaction(async (tx) =>
    rows<SupportVisit & Row>(
      tx,
      sql`select id, organization_id "organizationId", started_at "startedAt"
          from platform_support_sessions where user_id = ${userId}::uuid and ended_at is null
          order by started_at`,
    ),
  );
}

/** The admin's open visit in this school, or null: the app shows the "you are inside as platform admin" banner. */
export async function openSupportVisit(
  control: Db,
  userId: string,
  orgId: string,
): Promise<SupportVisit | null> {
  return (await openSupportVisits(control, userId)).find((v) => v.organizationId === orgId) ?? null;
}

/**
 * Enters a school as its owner. Leaves any other school the admin was visiting first (one school at a time), then
 * gives them an owner membership there (remembering any membership they had) and makes it the school their next
 * token carries.
 */
export async function enterSchool(
  control: Db,
  schoolDb: SchoolDb,
  userId: string,
  orgIdInput: string,
): Promise<EnteredSchool> {
  const parsed = z.uuid().safeParse(orgIdInput);
  if (!parsed.success) throw new DomainError('common.errors.forbidden');
  const orgId = parsed.data;
  const org = await control.transaction(async (tx) => {
    await assertPlatformAdmin(tx, userId);
    const [o] = await rows<{ name: string; vertical: string }>(
      tx,
      sql`select name, vertical from organizations where id = ${orgId}::uuid`,
    );
    if (!o) throw new DomainError('common.errors.notFound');
    return o;
  });
  const vertical = org.vertical === 'freediving' ? 'freediving' : 'swim';

  for (const v of await openSupportVisits(control, userId)) {
    if (v.organizationId !== orgId) await leaveSchool(control, schoolDb, userId, v.organizationId);
  }
  const open = await openSupportVisit(control, userId, orgId);
  const school = await schoolDb(orgId);
  const own = school !== control;
  let visitId = open?.id;

  if (!visitId) {
    visitId = randomUUID();
    const id = visitId;
    if (own) await mirrorUsers(control, school, [userId]);
    const prior = await school.transaction(async (tx) => {
      await actAs(tx, userId, orgId);
      const [m] = await rows<{ role: string; status: string }>(
        tx,
        sql`select role, status from memberships
            where organization_id = ${orgId}::uuid and user_id = ${userId}::uuid for update`,
      );
      const added = !(m?.role === 'owner' && m.status === 'active');
      if (added) {
        await tx.execute(
          sql`insert into memberships (organization_id, user_id, role, status)
              values (${orgId}::uuid, ${userId}::uuid, 'owner', 'active')
              on conflict (organization_id, user_id) do update set role = 'owner', status = 'active'`,
        );
      }
      await audit(tx, orgId, userId, 'support_enter', id, { added, priorRole: m?.role ?? null });
      return { added, role: m?.role ?? null, status: m?.status ?? null };
    });
    await control.transaction(async (tx) => {
      await tx.execute(
        sql`insert into platform_support_sessions
              (id, user_id, organization_id, added_membership, prior_role, prior_status)
            values (${id}::uuid, ${userId}::uuid, ${orgId}::uuid, ${prior.added}, ${prior.role}, ${prior.status})`,
      );
    });
  }

  if (own) await syncUp(control, school, orgId);
  await control.transaction((tx) =>
    tx.execute(
      sql`update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
            || jsonb_build_object('active_org_id', ${orgId}::uuid) where id = ${userId}::uuid`,
    ),
  );
  return { visitId, organizationId: orgId, name: org.name, vertical };
}

/**
 * Ends the admin's visit in a school: the owner membership the visit added is removed (or set back to the role the
 * admin had there), the exit is audited, and their next token no longer points at the school. Does nothing when
 * there is no open visit.
 */
export async function leaveSchool(
  control: Db,
  schoolDb: SchoolDb,
  userId: string,
  orgId: string,
): Promise<boolean> {
  const visit = await control.transaction(async (tx) => {
    const [v] = await rows<{
      id: string;
      added: boolean;
      priorRole: string | null;
      priorStatus: string | null;
    }>(
      tx,
      sql`select id, added_membership added, prior_role "priorRole", prior_status "priorStatus"
          from platform_support_sessions
          where user_id = ${userId}::uuid and organization_id = ${orgId}::uuid and ended_at is null
          for update`,
    );
    return v ?? null;
  });
  if (!visit) return false;

  const school = await schoolDb(orgId);
  await school.transaction(async (tx) => {
    await actAs(tx, userId, orgId);
    if (visit.added) {
      await tx.execute(
        visit.priorRole
          ? sql`update memberships set role = ${visit.priorRole}, status = ${visit.priorStatus ?? 'active'}
                where organization_id = ${orgId}::uuid and user_id = ${userId}::uuid`
          : sql`delete from memberships
                where organization_id = ${orgId}::uuid and user_id = ${userId}::uuid`,
      );
    }
    await audit(tx, orgId, userId, 'support_exit', visit.id, { restored: visit.priorRole });
  });
  if (school !== control) await syncUp(control, school, orgId);
  await control.transaction(async (tx) => {
    await tx.execute(
      sql`update platform_support_sessions set ended_at = now() where id = ${visit.id}::uuid`,
    );
    await tx.execute(
      sql`update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'active_org_id'
          where id = ${userId}::uuid
            and raw_app_meta_data ->> 'active_org_id' = ${orgId}`,
    );
  });
  return true;
}

/** How long a support visit stays open. A visit someone forgot ends by itself after this. */
export const SUPPORT_VISIT_MINUTES = 60;

/**
 * Ends every visit that has been open longer than `SUPPORT_VISIT_MINUTES` (the worker runs it every few minutes):
 * the owner membership it added goes away and the school's audit log gets the exit, as when the admin leaves.
 * Returns how many visits it ended.
 */
export async function expireSupportVisits(
  control: Db,
  schoolDb: SchoolDb,
  now: Date = new Date(),
): Promise<number> {
  const due = await control.transaction((tx) =>
    rows<{ userId: string; organizationId: string }>(
      tx,
      sql`select user_id "userId", organization_id "organizationId" from platform_support_sessions
          where ended_at is null
            and started_at <= ${now.toISOString()}::timestamptz - make_interval(mins => ${SUPPORT_VISIT_MINUTES})`,
    ),
  );
  let ended = 0;
  for (const v of due) {
    if (await leaveSchool(control, schoolDb, v.userId, v.organizationId)) ended++;
  }
  return ended;
}

/**
 * Records one change the admin saved inside a school during a visit (the screen and the names of the fields, never
 * their values). Runs in the same transaction as the change, as the admin, so it lands in the school's audit log.
 */
export async function recordSupportWrite(
  tx: Tx,
  orgId: string,
  userId: string,
  page: string,
  fields: string[],
): Promise<void> {
  await tx.execute(
    sql`insert into audit_log (organization_id, actor_id, action, subject_type, subject_id, diff)
        values (${orgId}::uuid, ${userId}::uuid, 'support_write', 'platform_support', ${page.slice(0, 200)},
                ${JSON.stringify({ fields: fields.slice(0, 50) })}::jsonb)`,
  );
}

/** The console's list of visits: the latest first, with the admin's email and the school's name. */
export async function recentSupportVisits(
  control: Db,
  limit = 20,
): Promise<
  {
    id: string;
    email: string | null;
    school: string;
    startedAt: Date;
    endedAt: Date | null;
  }[]
> {
  return control.transaction((tx) =>
    rows(
      tx,
      sql`select s.id, u.email, o.name school, s.started_at "startedAt", s.ended_at "endedAt"
          from platform_support_sessions s
          join organizations o on o.id = s.organization_id
          left join auth.users u on u.id = s.user_id
          order by s.started_at desc limit ${limit}`,
    ),
  );
}

/** How long the owner's home keeps showing that the platform's support team was inside. */
export const SUPPORT_NOTICE_DAYS = 7;

/**
 * The platform's support visits to the current school in the last week, newest first, read from the school's own
 * audit log as the signed-in user (an owner, or anyone allowed to read the log; everyone else gets none).
 */
export async function supportVisitsHere(
  tx: Tx,
  now: Date = new Date(),
): Promise<{ at: Date; ended: Date | null }[]> {
  const found = await rows<{ at: string; ended: string | null }>(
    tx,
    sql`select e.at, (select min(x.at) from audit_log x
                       where x.organization_id = e.organization_id and x.action = 'support_exit'
                         and x.subject_id = e.subject_id) ended
          from audit_log e
         where e.organization_id = app.current_org() and e.action = 'support_enter'
           and e.at > ${now.toISOString()}::timestamptz - make_interval(days => ${SUPPORT_NOTICE_DAYS})
         order by e.at desc limit 5`,
  );
  return found.map((r) => ({ at: new Date(r.at), ended: r.ended ? new Date(r.ended) : null }));
}
