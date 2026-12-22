/** Households, guardians and students as the signed-in owner: search, intake, CRM events, relations. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, type Tx } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { DomainError, type ServiceContext } from '@rswim/domain-core';
import {
  addStudent,
  countHouseholds,
  createHousehold,
  getHousehold,
  optInAllFamilies,
  GuardianInput,
  relateStudents,
  searchHouseholds,
  StudentInput,
  unrelateStudents,
  updateGuardian,
} from '../src/services';

let t: TestDatabase;
let ctx: ServiceContext;
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: ctx.userId as string, org_id: ctx.orgId }, fn);

beforeAll(async () => {
  t = await createTestDatabase();
  const q = async (text: string, params: unknown[] = []) =>
    (await t.pool.query(text, params)).rows[0];
  const orgId = (
    await q(`insert into organizations (slug, name) values ('p', 'בדיקה') returning id`)
  ).id;
  const userId = (await q(`insert into auth.users (email) values ('o@example.test') returning id`))
    .id;
  await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')`, [
    orgId,
    userId,
  ]);
  ctx = { orgId, userId };
});
afterAll(async () => {
  await t.drop();
});

const guardian = (over: Record<string, unknown> = {}) =>
  GuardianInput.parse({ firstName: 'מיכל', lastName: 'כהן', phoneE164: '050-000-0106', ...over });
const student = (firstName: string, dob: string) =>
  StudentInput.parse({
    firstName,
    lastName: 'כהן',
    dob,
    gender: 'female',
    levelId: '',
    preferredStaffId: '',
  });

describe('families', () => {
  let householdId: string;
  let guardianId: string;

  it('needs a phone or an email for a guardian', () => {
    const r = GuardianInput.safeParse({ firstName: 'א', lastName: 'ב', phoneE164: '', email: '' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('people.errors.contactRequired');
  });

  it('creates a family with its billing guardian and queues a CRM push', async () => {
    ({ householdId, guardianId } = await owner((tx) =>
      createHousehold(
        tx,
        ctx,
        { displayName: 'משפחת כהן', preferredLocale: 'he', notes: null },
        guardian(),
      ),
    ));
    const family = await owner((tx) => getHousehold(tx, householdId));
    expect(family?.guardians).toMatchObject([
      { phoneE164: '+972500000106', isBillingContact: true },
    ]);
    await owner((tx) =>
      updateGuardian(tx, ctx, guardianId, guardian({ email: 'michal@example.test' })),
    );
    const { rows } = await t.pool.query(
      `select payload->>'source' as source from outbox where event_type = 'people.guardian_upserted' and payload->>'guardianId' = $1`,
      [guardianId],
    );
    expect(rows.map((r) => r.source)).toEqual(['os', 'os']);
  });

  it('finds the family by its name, a guardian’s phone or a child’s name', async () => {
    await owner((tx) => addStudent(tx, ctx, householdId, student('נועה', '2018-03-01')));
    for (const q of ['כהן', '0500000106', 'נועה', '']) {
      const found = await owner((tx) => searchHouseholds(tx, q));
      expect(found.map((h) => h.id)).toContain(householdId);
    }
    expect(await owner((tx) => searchHouseholds(tx, 'אין כזה'))).toEqual([]);
  });

  it('lists every family a page at a time, with the total', async () => {
    await owner((tx) =>
      createHousehold(
        tx,
        ctx,
        { displayName: 'משפחת לוי', preferredLocale: 'he', notes: null },
        guardian({ firstName: 'רון', lastName: 'לוי', phoneE164: '050-000-0107' }),
      ),
    );
    const total = await owner((tx) => countHouseholds(tx, ''));
    expect(total).toBe(2);
    const first = await owner((tx) => searchHouseholds(tx, '', 1, 0));
    const second = await owner((tx) => searchHouseholds(tx, '', 1, 1));
    expect([...first, ...second].map((h) => h.displayName)).toEqual(['משפחת כהן', 'משפחת לוי']);
    expect(await owner((tx) => searchHouseholds(tx, '', 1, 2))).toEqual([]);
    expect(await owner((tx) => countHouseholds(tx, 'לוי'))).toBe(1);
    // A filter keeps the list to some families, and an empty filter shows none.
    const levi = second[0]?.id as string;
    expect(await owner((tx) => countHouseholds(tx, '', [levi]))).toBe(1);
    expect(
      (await owner((tx) => searchHouseholds(tx, 'כהן', 50, 0, [levi]))).map((h) => h.id),
    ).toEqual([]);
    expect(await owner((tx) => countHouseholds(tx, '', []))).toBe(0);
  });

  it('records siblings once per pair, in either order, and refuses a self relation', async () => {
    const a = await owner((tx) => addStudent(tx, ctx, householdId, student('יואב', '2020-05-01')));
    const family = await owner((tx) => getHousehold(tx, householdId));
    const b = family?.students.find((s) => s.firstName === 'נועה')?.id as string;
    await owner((tx) => relateStudents(tx, ctx, a, b, 'sibling'));
    await owner((tx) => relateStudents(tx, ctx, b, a, 'sibling'));
    expect((await owner((tx) => getHousehold(tx, householdId)))?.relations).toHaveLength(1);
    await expect(owner((tx) => relateStudents(tx, ctx, a, a, 'sibling'))).rejects.toBeInstanceOf(
      DomainError,
    );
    await owner((tx) => unrelateStudents(tx, b, a, 'sibling'));
    expect((await owner((tx) => getHousehold(tx, householdId)))?.relations).toHaveLength(0);
  });

  it('marks every guardian with a phone as agreeing to WhatsApp service messages, once', async () => {
    await owner((tx) =>
      createHousehold(
        tx,
        ctx,
        { displayName: 'לוי', preferredLocale: 'he', notes: null },
        guardian({
          firstName: 'רון',
          lastName: 'לוי',
          phoneE164: '050-000-0107',
          whatsappOptIn: false,
        }),
      ),
    );
    await owner((tx) =>
      createHousehold(
        tx,
        ctx,
        { displayName: 'גל', preferredLocale: 'he', notes: null },
        guardian({
          firstName: 'גל',
          lastName: 'גל',
          phoneE164: '',
          email: 'gal@example.test',
          whatsappOptIn: false,
        }),
      ),
    );
    const before = (
      await t.pool.query(
        `select count(*)::int as n from guardians where not whatsapp_opt_in and phone_e164 is not null`,
      )
    ).rows[0].n as number;
    expect(before).toBeGreaterThan(0);
    expect(await owner((tx) => optInAllFamilies(tx, ctx))).toBe(before);
    const left = (
      await t.pool.query(
        `select count(*)::int as n from guardians where not whatsapp_opt_in and phone_e164 is not null`,
      )
    ).rows[0].n;
    expect(left).toBe(0);
    // The guardian with no phone stays as it was; a second press marks nobody.
    const noPhone = (
      await t.pool.query(`select whatsapp_opt_in from guardians where email = 'gal@example.test'`)
    ).rows[0].whatsapp_opt_in;
    expect(noPhone).toBe(false);
    expect(await owner((tx) => optInAllFamilies(tx, ctx))).toBe(0);
  });

  it('reports a missing guardian as not found', async () => {
    await expect(
      owner((tx) => updateGuardian(tx, ctx, '00000000-0000-0000-0000-000000000000', guardian())),
    ).rejects.toMatchObject({ code: 'common.errors.notFound' });
  });
});
