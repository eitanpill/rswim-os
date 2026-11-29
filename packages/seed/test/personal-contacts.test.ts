/**
 * The owner's personal contacts on the fake demo school, against a real database with RLS: a number on the list is
 * not the business's, so its WhatsApp messages are not stored, open no lead and wake no bot, while a family on file
 * is always the business's. Every phone is fake.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, type Tx } from '@rswim/db';
import { DEMO_ORG, PERSONAS } from '@rswim/db/personas';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { getChat, intakeInbound } from '@rswim/domain-comms';
import type { ServiceContext } from '@rswim/domain-core';
import {
  addPersonalContact,
  isPersonalContact,
  listPersonalContacts,
  removePersonalContact,
} from '@rswim/domain-crm';
import { seedDemo } from '../src/demo';

let t: TestDatabase;
const office: ServiceContext = { orgId: DEMO_ORG.id, userId: PERSONAS.owner.userId };
const worker: ServiceContext = { orgId: DEMO_ORG.id, userId: null };
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: PERSONAS.owner.userId, org_id: DEMO_ORG.id }, fn);
const system = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(t.db, DEMO_ORG.id, fn);
const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;

const FRIEND = '+972508558001';
const TRIAL = '+972508558002';
const write = (phone: string, body: string) =>
  system((tx) =>
    intakeInbound(tx, worker, {
      provider: 'ghl',
      externalId: randomUUID(),
      phoneE164: phone,
      ghlContactId: null,
      body,
      receivedAt: new Date(),
    }),
  );
const stored = (phone: string) =>
  q(`select status from inbound_messages where from_phone_e164 = $1 order by received_at`, [phone]);
const leadOf = async (phone: string) =>
  (await q(`select stage from leads where phone_e164 = $1`, [phone]))[0] as
    { stage: string } | undefined;

beforeAll(async () => {
  t = await createTestDatabase();
  await seedDemo(t.pool, { masterKey: randomBytes(32) });
}, 240_000);
afterAll(async () => {
  await t.drop();
});

describe('marking a number personal', () => {
  it('clears the lead and the waiting message the number opened, and keeps the next ones out', async () => {
    expect((await write(FRIEND, 'היי, מה נשמע?')).outcome).toBe('stored');
    expect(await leadOf(FRIEND)).toBeDefined();

    // Typed the local way, kept as E.164; adding it twice changes nothing.
    await owner((tx) => addPersonalContact(tx, office, { phone: '050-855-8001', name: 'אחותי' }));
    await owner((tx) => addPersonalContact(tx, office, { phone: FRIEND, name: '' }));
    expect(await owner((tx) => listPersonalContacts(tx))).toMatchObject([
      { phone: FRIEND, name: 'אחותי', fromImport: null },
    ]);
    expect(await leadOf(FRIEND)).toBeUndefined();
    expect(await stored(FRIEND)).toEqual([{ status: 'dismissed' }]);

    expect(await write(FRIEND, 'נתראה בשבת?')).toEqual({ outcome: 'personal' });
    expect(await stored(FRIEND)).toHaveLength(1);
    expect(await leadOf(FRIEND)).toBeUndefined();
    expect((await owner((tx) => getChat(tx, FRIEND)))?.personal).toBe(true);
  });

  it('keeps a lead that already booked a trial', async () => {
    await write(TRIAL, 'אפשר שיעור ניסיון?');
    await q(`update leads set stage = 'trial_booked' where phone_e164 = $1`, [TRIAL]);
    await owner((tx) => addPersonalContact(tx, office, { phone: TRIAL }));
    expect(await leadOf(TRIAL)).toEqual({ stage: 'trial_booked' });
  });

  it('never hides a family on file', async () => {
    const [g] = await q(
      `select phone_e164 phone from guardians where organization_id = $1 and phone_e164 is not null limit 1`,
      [DEMO_ORG.id],
    );
    await owner((tx) => addPersonalContact(tx, office, { phone: g.phone }));
    expect(await system((tx) => isPersonalContact(tx, g.phone))).toBe(true);
    expect((await write(g.phone, 'מחר אנחנו לא מגיעים')).outcome).toBe('stored');
  });

  it('refuses a number that is not a phone', async () => {
    await expect(owner((tx) => addPersonalContact(tx, office, { phone: 'abc' }))).rejects.toThrow(
      'common.errors.invalidPhone',
    );
  });

  it('gives the number back to the business', async () => {
    await owner((tx) => removePersonalContact(tx, { phone: '0508558001' }));
    expect(await system((tx) => isPersonalContact(tx, FRIEND))).toBe(false);
    expect((await write(FRIEND, 'שאלה על חוגים')).outcome).toBe('stored');
    expect(await leadOf(FRIEND)).toBeDefined();
  });
});
