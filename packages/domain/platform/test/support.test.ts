/**
 * Support access: a platform admin enters a school from the console as its owner, every visit is recorded, and
 * leaving puts everything back. A shared school, and a school whose data lives in another database.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, sql, type Db } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { DomainError } from '@rswim/domain-core';
import {
  enterSchool,
  expireSupportVisits,
  leaveSchool,
  SUPPORT_VISIT_MINUTES,
  openSupportVisit,
  recentSupportVisits,
  recordSupportWrite,
  supportVisitsHere,
} from '../src/support';

let t: TestDatabase;
let other: TestDatabase;
let admin: string;
let stranger: string;
let ownerUser: string;
let shared: string;
let ownDb: string;
const schoolDb = (orgId: string): Promise<Db> => Promise.resolve(orgId === ownDb ? other.db : t.db);

const newUser = async (db: TestDatabase, label: string, id: string = randomUUID()) => {
  await db.pool.query(`insert into auth.users (id, email) values ($1, $2)`, [
    id,
    `${label}-${id.slice(0, 8)}@example.test`,
  ]);
  return id;
};

const newOrg = async (db: TestDatabase, slug: string, id: string = randomUUID()) => {
  await db.pool.query(`insert into organizations (id, slug, name) values ($1, $2, $3)`, [
    id,
    slug,
    `school ${slug}`,
  ]);
  return id;
};

const q = async <T>(db: TestDatabase, text: string, params: unknown[] = []) =>
  (await db.pool.query(text, params)).rows as T[];

beforeAll(async () => {
  t = await createTestDatabase();
  other = await createTestDatabase();
  admin = await newUser(t, 'admin');
  stranger = await newUser(t, 'stranger');
  ownerUser = await newUser(t, 'owner');
  await t.pool.query(`insert into platform_admins (user_id) values ($1)`, [admin]);
  shared = await newOrg(t, 'shared-school');
  await t.pool.query(
    `insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')`,
    [shared, ownerUser],
  );
  ownDb = await newOrg(t, 'own-db-school');
  await newOrg(other, 'own-db-school', ownDb);
});

afterAll(async () => {
  await t.drop();
  await other.drop();
});

describe('support access in a shared school', () => {
  it('refuses anyone who is not a platform admin', async () => {
    await expect(enterSchool(t.db, schoolDb, stranger, shared)).rejects.toBeInstanceOf(DomainError);
    await expect(enterSchool(t.db, schoolDb, admin, 'not-a-uuid')).rejects.toBeInstanceOf(
      DomainError,
    );
    await expect(enterSchool(t.db, schoolDb, admin, randomUUID())).rejects.toBeInstanceOf(
      DomainError,
    );
  });

  it('enters as owner, records the visit and points the next token at the school', async () => {
    const r = await enterSchool(t.db, schoolDb, admin, shared);
    expect(r).toMatchObject({ organizationId: shared, vertical: 'swim' });
    expect(
      await q(
        t,
        `select role, status from memberships where organization_id = $1 and user_id = $2`,
        [shared, admin],
      ),
    ).toEqual([{ role: 'owner', status: 'active' }]);
    expect(await openSupportVisit(t.db, admin, shared)).toMatchObject({ id: r.visitId });
    const [u] = await q<{ m: { active_org_id: string } }>(
      t,
      `select raw_app_meta_data m from auth.users where id = $1`,
      [admin],
    );
    expect(u?.m.active_org_id).toBe(shared);
    const audit = await q<{ action: string; actor_id: string }>(
      t,
      `select action, actor_id from audit_log where organization_id = $1 and subject_type = 'platform_support'`,
      [shared],
    );
    expect(audit).toEqual([{ action: 'support_enter', actor_id: admin }]);
    // Entering again keeps the same visit.
    expect((await enterSchool(t.db, schoolDb, admin, shared)).visitId).toBe(r.visitId);
  });

  it('works in the school like its owner, and each saved change is audited', async () => {
    await asUser(t.db, { sub: admin, org_id: shared }, async (tx) => {
      const [m] = (
        await tx.execute<{ org: string; role: string }>(
          sql`select (app.current_membership()).organization_id org, (app.current_membership()).role role`,
        )
      ).rows;
      expect(m).toEqual({ org: shared, role: 'owner' });
      await recordSupportWrite(tx, shared, admin, '/admin/families', ['name']);
    });
    const [w] = await q<{ subject_id: string; diff: { fields: string[] } }>(
      t,
      `select subject_id, diff from audit_log where action = 'support_write'`,
    );
    expect(w).toEqual({ subject_id: '/admin/families', diff: { fields: ['name'] } });
  });

  it('leaving removes the membership the visit added and closes the visit', async () => {
    expect(await leaveSchool(t.db, schoolDb, admin, shared)).toBe(true);
    expect(await leaveSchool(t.db, schoolDb, admin, shared)).toBe(false);
    expect(
      await q(t, `select 1 from memberships where organization_id = $1 and user_id = $2`, [
        shared,
        admin,
      ]),
    ).toEqual([]);
    expect(await openSupportVisit(t.db, admin, shared)).toBeNull();
    const [u] = await q<{ m: Record<string, unknown> }>(
      t,
      `select raw_app_meta_data m from auth.users where id = $1`,
      [admin],
    );
    expect(u?.m).not.toHaveProperty('active_org_id');
    const visits = await recentSupportVisits(t.db);
    expect(visits[0]).toMatchObject({ school: 'school shared-school' });
    expect(visits[0]?.endedAt).not.toBeNull();
  });

  it("the school's owner sees the visit on her home for a week; others in the school do not", async () => {
    const asOwner = (now?: Date) =>
      asUser(t.db, { sub: ownerUser, org_id: shared }, (tx) => supportVisitsHere(tx, now));
    const seen = await asOwner();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]?.ended).not.toBeNull();
    expect(await asOwner(new Date(Date.now() + 8 * 86_400_000))).toEqual([]);
    expect(
      await asUser(t.db, { sub: stranger, org_id: shared }, (tx) => supportVisitsHere(tx)),
    ).toEqual([]);
  });

  it('puts back a role the admin already had there', async () => {
    await t.pool.query(
      `insert into memberships (organization_id, user_id, role) values ($1, $2, 'instructor')`,
      [shared, admin],
    );
    await enterSchool(t.db, schoolDb, admin, shared);
    await leaveSchool(t.db, schoolDb, admin, shared);
    expect(
      await q(t, `select role from memberships where organization_id = $1 and user_id = $2`, [
        shared,
        admin,
      ]),
    ).toEqual([{ role: 'instructor' }]);
  });

  it('a visit left open ends by itself after an hour, and not before', async () => {
    await t.pool.query(`delete from memberships where organization_id = $1 and user_id = $2`, [
      shared,
      admin,
    ]);
    const r = await enterSchool(t.db, schoolDb, admin, shared);
    const started = new Date();
    const later = (min: number) => new Date(started.getTime() + min * 60_000);
    expect(await expireSupportVisits(t.db, schoolDb, later(SUPPORT_VISIT_MINUTES - 1))).toBe(0);
    expect(await openSupportVisit(t.db, admin, shared)).toMatchObject({ id: r.visitId });
    expect(await expireSupportVisits(t.db, schoolDb, later(SUPPORT_VISIT_MINUTES + 1))).toBe(1);
    expect(await openSupportVisit(t.db, admin, shared)).toBeNull();
    expect(
      await q(t, `select 1 from memberships where organization_id = $1 and user_id = $2`, [
        shared,
        admin,
      ]),
    ).toEqual([]);
    expect(await expireSupportVisits(t.db, schoolDb, later(SUPPORT_VISIT_MINUTES + 2))).toBe(0);
  });
});

describe('support access in a school with its own database', () => {
  it('adds the membership there, tells the directory, and leaves the previous school first', async () => {
    await enterSchool(t.db, schoolDb, admin, shared);
    await enterSchool(t.db, schoolDb, admin, ownDb);
    expect(await openSupportVisit(t.db, admin, shared)).toBeNull();
    expect(
      await q(other, `select role from memberships where organization_id = $1 and user_id = $2`, [
        ownDb,
        admin,
      ]),
    ).toEqual([{ role: 'owner' }]);
    expect(
      await q(t, `select role from directory_memberships where organization_id = $1`, [ownDb]),
    ).toEqual([{ role: 'owner' }]);
    expect(
      await q(other, `select action from audit_log where subject_type = 'platform_support'`),
    ).toEqual([{ action: 'support_enter' }]);

    await leaveSchool(t.db, schoolDb, admin, ownDb);
    expect(await q(other, `select 1 from memberships where organization_id = $1`, [ownDb])).toEqual(
      [],
    );
    expect(
      await q(t, `select 1 from directory_memberships where organization_id = $1`, [ownDb]),
    ).toEqual([]);
  });
});
