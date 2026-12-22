/**
 * The ongoing sync from a business's own GHL sub-account (feature A4) on the fake demo school, against a real database
 * with RLS:
 * 1. the owner turns it on only after a passed check, and the first run only notes the moment;
 * 2. a new GHL contact becomes a lead with its pipeline stage, a contact on file is linked, a parent linked to GHL is
 *    updated, a lead on file is filled in, the owner's personal contacts stay out, and a second run brings nothing twice;
 * 3. a linked lead follows its GHL stage only when that stage moved in GHL, never undoing the office's own move;
 * 4. the WhatsApp catch-up asks to read the conversations the person wrote in since the last look, once each.
 * Every phone and name is fake; GHL is the in-memory sub-account.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, type Tx } from '@rswim/db';
import { DEMO_ORG, PERSONAS } from '@rswim/db/personas';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import {
  connectGhlBridge,
  ghlBridge,
  loadGhlBridge,
  runGhlBridgeCheck,
  runGhlChatCatchUp,
  setGhlSync,
  setGhlWhatsApp,
  type LoadedGhlBridge,
} from '@rswim/domain-comms';
import type { ServiceContext } from '@rswim/domain-core';
import { runGhlSync } from '@rswim/domain-crm';
import { FakeGhlBridgeClient } from '@rswim/integrations';
import { seedDemo } from '../src/demo';

let t: TestDatabase;
const office: ServiceContext = { orgId: DEMO_ORG.id, userId: PERSONAS.owner.userId };
const worker: ServiceContext = { orgId: DEMO_ORG.id, userId: null };
const fake = new FakeGhlBridgeClient('loc-ghl-sync');
const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: PERSONAS.owner.userId, org_id: DEMO_ORG.id }, fn);
const system = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(t.db, DEMO_ORG.id, fn);
const bridge = async () =>
  (await system((tx) => loadGhlBridge(tx, DEMO_ORG.id))) as LoadedGhlBridge;
const sync = (now: Date) =>
  system((tx) => runGhlSync(tx, worker, { crm: fake.crm, bridge: fake }, now));
const at = (min: number) => new Date(Date.UTC(2026, 11, 22, 8, min));
const iso = (min: number) => at(min).toISOString();
const lead = async (ghlId: string) =>
  (
    await q(
      `select name, phone_e164 phone, source, stage, ghl_stage "ghlStage" from leads where ghl_contact_id = $1`,
      [ghlId],
    )
  )[0];

let known: { id: string; phone: string; first: string };
let linked: { id: string; phone: string };

beforeAll(async () => {
  const master = randomBytes(32);
  process.env.RSWIM_MASTER_KEY = master.toString('base64');
  t = await createTestDatabase();
  await seedDemo(t.pool, { masterKey: master });
  const gs = await q(
    `select id, phone_e164 phone, first_name first from guardians
     where organization_id = $1 and phone_e164 is not null and ghl_contact_id is null
     order by created_at limit 2`,
    [DEMO_ORG.id],
  );
  known = gs[0];
  linked = gs[1];
  await q(`update guardians set ghl_contact_id = 'g-linked' where id = $1`, [linked.id]);
  await owner((tx) =>
    connectGhlBridge(tx, office, {
      locationId: 'loc-ghl-sync',
      token: 'pit-fake-ghl-sync-token-0001',
    }),
  );
}, 240_000);
afterAll(async () => {
  await t.drop();
});

describe('turning the sync on', () => {
  it('waits for a passed check, then starts from the first run', async () => {
    await expect(owner((tx) => setGhlSync(tx, { on: '1' }))).rejects.toMatchObject({
      code: 'ghlBridge.errors.checkFirst',
    });
    expect(await system(async (tx) => runGhlBridgeCheck(tx, await bridge(), fake))).toBe('ok');
    await owner((tx) => setGhlSync(tx, { on: '1' }));
    expect(await owner((tx) => ghlBridge(tx))).toMatchObject({ sync: true, syncState: null });
    // A contact GHL had before the sync started is the smart import's, not the sync's.
    fake.crm.contacts.set('old', {
      id: 'old',
      firstName: 'ישן',
      phone: '0508559000',
      dateUpdated: iso(0),
    });
    expect(await sync(at(1))).toMatchObject({ contacts: 0, newLeads: 0 });
    expect(await lead('old')).toBeUndefined();
  });
});

describe('what GHL changed comes in', () => {
  it('new contacts become leads, people on file are linked or updated, personal contacts stay out', async () => {
    fake.crm.contacts.set('new1', {
      id: 'new1',
      firstName: 'נועה',
      lastName: 'חדשה',
      phone: '0508559001',
      dateAdded: iso(2),
    });
    fake.crm.contacts.set('new2', {
      id: 'new2',
      contactName: 'עידו טל',
      phone: '0508559002',
      dateUpdated: iso(3),
    });
    fake.opps = [{ contactId: 'new2', pipeline: 'הרשמה', stage: 'שיעור ניסיון', status: 'open' }];
    fake.crm.contacts.set('k1', {
      id: 'k1',
      firstName: 'אחר',
      phone: known.phone,
      dateUpdated: iso(3),
    });
    fake.crm.contacts.set('g-linked', {
      id: 'g-linked',
      firstName: 'שם',
      lastName: 'מעודכן',
      phone: linked.phone,
      dateUpdated: iso(4),
    });
    await q(
      `insert into leads (organization_id, phone_e164, source, stage) values ($1, '+972508559003', 'whatsapp', 'talking')`,
      [DEMO_ORG.id],
    );
    fake.crm.contacts.set('w1', {
      id: 'w1',
      firstName: 'ליאת',
      phone: '0508559003',
      dateUpdated: iso(4),
    });
    await q(
      `insert into personal_contacts (organization_id, phone_e164, name) values ($1, '+972508559004', 'חברה')`,
      [DEMO_ORG.id],
    );
    fake.crm.contacts.set('me1', {
      id: 'me1',
      firstName: 'חברה',
      phone: '0508559004',
      dateUpdated: iso(4),
    });
    fake.crm.contacts.set('none', { id: 'none', firstName: 'בלי', dateUpdated: iso(4) });

    const state = await sync(at(5));
    expect(state).toMatchObject({
      contacts: 7,
      newLeads: 2,
      leadsUpdated: 1,
      people: 1,
      linked: 1,
      stages: 0,
      skipped: 2,
      capped: false,
      error: null,
    });
    expect(await lead('new1')).toMatchObject({ name: 'נועה חדשה', source: 'ghl', stage: 'new' });
    expect(await lead('new2')).toMatchObject({
      name: 'עידו טל',
      phone: '+972508559002',
      stage: 'trial_booked',
      ghlStage: 'הרשמה / שיעור ניסיון / open',
    });
    expect(await lead('w1')).toMatchObject({ name: 'ליאת', source: 'whatsapp', stage: 'talking' });
    expect(await lead('me1')).toBeUndefined();
    const [k] = await q(`select ghl_contact_id, first_name from guardians where id = $1`, [
      known.id,
    ]);
    // Linked, not renamed: the family's own details stay until GHL changes them again.
    expect(k).toEqual({ ghl_contact_id: 'k1', first_name: known.first });
    const [l] = await q(`select last_name from guardians where id = $1`, [linked.id]);
    expect(l.last_name).toBe('מעודכן');
    expect(await owner((tx) => ghlBridge(tx))).toMatchObject({
      syncedAt: at(4),
      syncState: { newLeads: 2 },
    });
  });

  it('a second run with nothing new brings nothing twice', async () => {
    expect(await sync(at(6))).toMatchObject({ contacts: 0, newLeads: 0, stages: 0 });
    expect(await q(`select count(*)::int n from leads where source = 'ghl'`)).toEqual([{ n: 2 }]);
  });
});

describe('pipeline stages', () => {
  it('a lead follows a stage that moved in GHL, and keeps the office move when GHL stayed put', async () => {
    // GHL moves new1 into the pipeline (its first place is only noted), and new2 to lost.
    fake.opps = [
      { contactId: 'new1', pipeline: 'הרשמה', stage: 'בשיחה', status: 'open' },
      { contactId: 'new2', pipeline: 'הרשמה', stage: 'שיעור ניסיון', status: 'lost' },
    ];
    expect(await sync(at(7))).toMatchObject({ stages: 1 });
    expect(await lead('new1')).toMatchObject({ stage: 'new', ghlStage: 'הרשמה / בשיחה / open' });
    expect(await lead('new2')).toMatchObject({ stage: 'lost' });
    // The office brings new2 back; GHL did not move, so the next run leaves it.
    await q(`update leads set stage = 'talking' where ghl_contact_id = 'new2'`);
    expect(await sync(at(8))).toMatchObject({ stages: 0 });
    expect(await lead('new2')).toMatchObject({ stage: 'talking' });
    fake.opps[0] = { contactId: 'new1', pipeline: 'הרשמה', stage: 'ניסיון', status: 'open' };
    expect(await sync(at(9))).toMatchObject({ stages: 1 });
    expect(await lead('new1')).toMatchObject({ stage: 'trial_booked' });
  });

  it('turning it off stops the runs', async () => {
    await owner((tx) => setGhlSync(tx, { on: '0' }));
    expect(await sync(at(10))).toBeNull();
  });
});

describe('the WhatsApp catch-up', () => {
  it('reads the conversations the person wrote in since the last look, once each', async () => {
    const catchUp = (now: Date) =>
      system(async (tx) => runGhlChatCatchUp(tx, worker, await bridge(), fake, now));
    expect(await catchUp(at(10))).toBeNull();
    await owner((tx) => setGhlWhatsApp(tx, { on: '1' }));
    const say = (contactId: string, min: number, direction: 'inbound' | 'outbound' = 'inbound') =>
      fake.add(contactId, '+972508559010', {
        id: `${contactId}-${min}`,
        direction,
        body: 'שלום',
        at: at(min),
        userId: null,
      });
    say('chat-before', 9);
    expect(await catchUp(at(11))).toBe(0);
    say('chat-a', 12);
    say('chat-b', 13, 'outbound');
    expect(await catchUp(at(14))).toBe(1);
    expect(await catchUp(at(15))).toBe(0);
    expect(
      await q(
        `select payload from outbox where event_type = 'comms.ghl_bridge_pull_requested' order by created_at`,
      ),
    ).toEqual([{ payload: { connectionId: (await bridge()).connectionId, contactId: 'chat-a' } }]);
  });
});
