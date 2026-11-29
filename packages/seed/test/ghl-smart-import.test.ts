/**
 * The smart import from a business's own GHL sub-account (feature A2) on the fake demo school, against a real database
 * with RLS:
 * 1. the worker reads contacts, opportunities and WhatsApp conversations and sorts them, and nothing is saved yet;
 * 2. the owner corrects the sort and brings it in: a family on file is linked (nothing goes to GHL), a new customer
 *    becomes a family with the children the conversation named, leads go to the board with their stage;
 * 3. the contacts sorted "not relevant" join the personal contacts, which no bot answers;
 * 4. the import is taken back within a day;
 * 5. changes made here go to GHL only after the owner turns that on.
 * Every phone and name is fake; GHL is the in-memory sub-account and Claude its rules-only stand-in.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, type Tx } from '@rswim/db';
import { DEMO_ORG, PERSONAS } from '@rswim/db/personas';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { connectGhlBridge, loadGhlBridge, setGhlWriteBack } from '@rswim/domain-comms';
import type { ServiceContext } from '@rswim/domain-core';
import {
  addSmartImportPersonal,
  applySmartImport,
  getSmartImport,
  requestSmartImport,
  runSmartImport,
  saveSmartClasses,
  syncHash,
  undoSmartImport,
} from '@rswim/domain-crm';
import { FakeContactClassifier, FakeGhlBridgeClient } from '@rswim/integrations';
import { seedDemo } from '../src/demo';

let t: TestDatabase;
const office: ServiceContext = { orgId: DEMO_ORG.id, userId: PERSONAS.owner.userId };
const worker: ServiceContext = { orgId: DEMO_ORG.id, userId: null };
const fake = new FakeGhlBridgeClient('loc-smart-import');
const ai = new FakeContactClassifier();
const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: PERSONAS.owner.userId, org_id: DEMO_ORG.id }, fn);
const system = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(t.db, DEMO_ORG.id, fn);
const TEXTS = { from: 'יובא מ-GHL', past: 'לקוח/ה לשעבר ב-GHL' };
const say = (contactId: string, phone: string, body: string, minutes: number) =>
  fake.add(contactId, phone, {
    id: `${contactId}-${minutes}`,
    direction: 'inbound',
    body,
    at: new Date(Date.UTC(2026, 10, 20, 8, minutes)),
    userId: null,
  });

let known: { id: string; phone: string; first: string; last: string; email: string | null };
let runId: string;

beforeAll(async () => {
  const master = randomBytes(32);
  process.env.RSWIM_MASTER_KEY = master.toString('base64');
  t = await createTestDatabase();
  await seedDemo(t.pool, { masterKey: master });
  const [g] = await q(
    `select id, phone_e164 phone, first_name first, last_name last, email from guardians
     where organization_id = $1 and phone_e164 is not null and ghl_contact_id is null limit 1`,
    [DEMO_ORG.id],
  );
  known = g;
  await owner((tx) =>
    connectGhlBridge(tx, office, {
      locationId: 'loc-smart-import',
      token: 'pit-fake-smart-import-token',
    }),
  );
  // The family on file, under another name in GHL.
  fake.crm.contacts.set('k1', { id: 'k1', firstName: 'שם', lastName: 'אחר', phone: known.phone });
  // A customer GHL marked won, whose conversation names her children.
  fake.crm.contacts.set('n1', { id: 'n1', contactName: 'מיכל ברק', phone: '0508557001' });
  say('n1', '+972508557001', 'יובל בן 7, שירה בת 5', 1);
  say('n1', '+972508557001', 'מה עם השיעור של יובל ביום שני?', 2);
  // A lead with a trial booked, and her question.
  fake.crm.contacts.set('l1', {
    id: 'l1',
    firstName: 'רונית',
    lastName: 'גל',
    phone: '0508557002',
  });
  say('l1', '+972508557002', 'יש מקום בשיעור ניסיון לתינוק?', 3);
  // A customer of before (a tag), a wrong number (the conversation), and the same person twice.
  fake.crm.contacts.set('p1', {
    id: 'p1',
    firstName: 'אבי',
    phone: '0508557003',
    tags: ['לקוח עבר'],
  });
  fake.crm.contacts.set('s1', { id: 's1', firstName: 'משה', phone: '0508557004' });
  say('s1', '+972508557004', 'טעות במספר', 4);
  fake.crm.contacts.set('d1', {
    id: 'd1',
    firstName: 'רונית',
    phone: '050-855-7002',
    dateAdded: '2026-12-01',
  });
  fake.opps = [
    { contactId: 'n1', pipeline: 'הרשמה', stage: 'נרשם', status: 'won' },
    { contactId: 'l1', pipeline: 'הרשמה', stage: 'נקבע שיעור ניסיון', status: 'open' },
  ];
}, 240_000);
afterAll(async () => {
  await t.drop();
});

describe('reading the sub-account', () => {
  it('sorts every contact and saves nothing', async () => {
    const before = await q(
      `select (select count(*) from households) h, (select count(*) from leads) l`,
    );
    runId = await owner((tx) => requestSmartImport(tx, office, { useAi: 'on' }));
    await expect(owner((tx) => requestSmartImport(tx, office, { useAi: 'on' }))).rejects.toThrow(
      'ghlImport.errors.running',
    );
    const [event] = await q(
      `select payload from outbox where event_type = 'crm.smart_import_requested'`,
    );
    expect(event.payload).toEqual({ importRunId: runId });

    const stats = await system((tx) =>
      runSmartImport(
        tx,
        worker,
        { crm: fake.crm, bridge: fake, classify: (i) => ai.classify(i), reader: ai.name },
        runId,
      ),
    );
    expect(stats).toMatchObject({ customer: 2, lead: 1, past: 1, skip: 1, duplicates: 1, read: 3 });
    // A second delivery of the event does nothing.
    expect(
      await system((tx) =>
        runSmartImport(
          tx,
          worker,
          { crm: fake.crm, bridge: fake, classify: null, reader: null },
          runId,
        ),
      ),
    ).toBeNull();

    const run = await owner((tx) => getSmartImport(tx, runId));
    expect(run).toMatchObject({ status: 'draft', useAi: true, reader: 'fake' });
    const by = Object.fromEntries((run?.items ?? []).map((i) => [i.ghlId, i]));
    expect(by.k1).toMatchObject({ class: 'customer', reason: 'existing', existingId: known.id });
    expect(by.n1).toMatchObject({
      class: 'customer',
      reason: 'won',
      children: [
        { name: 'יובל', age: 7 },
        { name: 'שירה', age: 5 },
      ],
    });
    expect(by.l1).toMatchObject({
      class: 'lead',
      reason: 'ai',
      leadStage: 'trial_booked',
      interest: 'שחיית תינוקות',
      question: 'יש מקום בשיעור ניסיון לתינוק?',
    });
    expect(by.p1).toMatchObject({ class: 'past', reason: 'tag', leadStage: 'lost' });
    expect(by.s1).toMatchObject({ class: 'skip', reason: 'ai' });
    expect(
      await q(`select (select count(*) from households) h, (select count(*) from leads) l`),
    ).toEqual(before);
  });
});

describe('bringing it in', () => {
  it('takes the owner’s corrections, then links, creates and opens leads, writing nothing to GHL', async () => {
    expect(
      await owner((tx) =>
        saveSmartClasses(tx, { importId: runId, c_p1: 'lead', c_k1: 'customer' }),
      ),
    ).toEqual({ changed: 1 });
    const corrected = await owner((tx) => getSmartImport(tx, runId));
    expect(corrected?.items.find((i) => i.ghlId === 'p1')).toMatchObject({
      class: 'lead',
      reason: 'owner',
    });
    const calls = fake.crm.calls.length;
    const applied = await owner((tx) => applySmartImport(tx, office, runId, TEXTS));
    expect(applied).toEqual({
      households: 1,
      divers: 0,
      leads: 2,
      linked: 1,
      existingLeads: 0,
      personal: 1,
    });
    await expect(owner((tx) => applySmartImport(tx, office, runId, TEXTS))).rejects.toThrow(
      'common.errors.notFound',
    );

    const [linked] = await q(`select * from guardians where id = $1`, [known.id]);
    expect(linked.ghl_contact_id).toBe('k1');
    expect(linked.first_name).toBe(known.first);
    expect(linked.ghl_synced_hash).toBe(
      syncHash({
        firstName: linked.first_name,
        lastName: linked.last_name,
        phoneE164: linked.phone_e164,
        email: linked.email,
      }),
    );
    const [family] = await q(
      `select h.notes, g.first_name, g.last_name, g.ghl_contact_id,
              (select array_agg(s.first_name order by s.first_name) from students s where s.household_id = h.id) kids
       from households h join guardians g on g.household_id = h.id where g.phone_e164 = '+972508557001'`,
    );
    expect(family).toMatchObject({
      first_name: 'מיכל',
      last_name: 'ברק',
      ghl_contact_id: 'n1',
      kids: ['יובל', 'שירה'],
    });
    expect(family.notes).toContain('יובל (7)');
    const leads = await q(
      `select phone_e164, source, stage, interest, note, details from leads where source = 'ghl'
       order by phone_e164`,
    );
    expect(leads).toMatchObject([
      {
        phone_e164: '+972508557002',
        stage: 'trial_booked',
        interest: 'שחיית תינוקות',
        note: 'יש מקום בשיעור ניסיון לתינוק?',
        details: { ghlContactId: 'l1', stage: 'נקבע שיעור ניסיון' },
      },
      { phone_e164: '+972508557003', stage: 'new' },
    ]);
    expect(await q(`select 1 from leads where phone_e164 = '+972508557004'`)).toHaveLength(0);
    // The wrong number joined the personal contacts: when it writes again, no bot answers it.
    expect(await q(`select phone_e164, name, import_run_id from personal_contacts`)).toEqual([
      { phone_e164: '+972508557004', name: 'משה', import_run_id: runId },
    ]);
    // Bringing it in again after the list existed adds nothing twice.
    expect(await owner((tx) => addSmartImportPersonal(tx, office, runId))).toEqual({ added: 0 });
    // Nothing was sent to GHL, and nothing asks the worker to.
    expect(fake.crm.calls.length).toBe(calls);
    expect(
      await q(
        `select 1 from outbox where event_type = 'people.guardian_upserted'
         and payload->>'guardianId' in (select id::text from guardians where ghl_contact_id in ('k1', 'n1'))`,
      ),
    ).toHaveLength(0);
  });

  it('is taken back within a day', async () => {
    const undone = await owner((tx) => undoSmartImport(tx, runId));
    expect(undone).toEqual({ removed: 3, kept: 0 });
    expect(await q(`select 1 from guardians where phone_e164 = '+972508557001'`)).toHaveLength(0);
    expect(await q(`select 1 from leads where source = 'ghl'`)).toHaveLength(0);
    const [g] = await q(`select ghl_contact_id from guardians where id = $1`, [known.id]);
    expect(g.ghl_contact_id).toBeNull();
    expect(await q(`select 1 from personal_contacts`)).toHaveLength(0);
    expect((await owner((tx) => getSmartImport(tx, runId)))?.status).toBe('undone');
    await expect(owner((tx) => undoSmartImport(tx, runId))).rejects.toThrow(
      'imports.errors.undoClosed',
    );
  });
});

describe('writing back to GHL', () => {
  it('is off until the owner turns it on', async () => {
    const load = () => system((tx) => loadGhlBridge(tx, DEMO_ORG.id));
    expect((await load())?.writeBack).toBe(false);
    await owner((tx) => setGhlWriteBack(tx, { on: '1' }));
    expect((await load())?.writeBack).toBe(true);
    await owner((tx) => setGhlWriteBack(tx, { on: '0' }));
    expect((await load())?.writeBack).toBe(false);
  });
});
