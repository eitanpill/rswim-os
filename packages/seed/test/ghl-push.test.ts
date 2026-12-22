/**
 * A lead that moves here moves in GHL too (feature A4b) on the fake demo school, against a real database with RLS:
 * 1. the owner maps lead stages to a pipeline the check found, and turns it on only with writing to GHL and the sync on;
 * 2. a lead the office moved since the last run moves its GHL opportunity once, with won on joining;
 * 3. a lead that followed GHL is not pushed back, and a lead nobody moved is never pushed;
 * 4. with writing to GHL off nothing goes to GHL.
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
  setGhlStageMap,
  setGhlStagePush,
  setGhlSync,
  setGhlWriteBack,
  type LoadedGhlBridge,
} from '@rswim/domain-comms';
import type { ServiceContext } from '@rswim/domain-core';
import { runGhlSync } from '@rswim/domain-crm';
import { FakeGhlBridgeClient } from '@rswim/integrations';
import { seedDemo } from '../src/demo';

let t: TestDatabase;
const office: ServiceContext = { orgId: DEMO_ORG.id, userId: PERSONAS.owner.userId };
const worker: ServiceContext = { orgId: DEMO_ORG.id, userId: null };
const fake = new FakeGhlBridgeClient('loc-ghl-push');
const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const owner = <T>(fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: PERSONAS.owner.userId, org_id: DEMO_ORG.id }, fn);
const system = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(t.db, DEMO_ORG.id, fn);
const bridge = async () =>
  (await system((tx) => loadGhlBridge(tx, DEMO_ORG.id))) as LoadedGhlBridge;
const sync = (now: Date) =>
  system((tx) => runGhlSync(tx, worker, { crm: fake.crm, bridge: fake }, now));
const at = (min: number) => new Date(Date.UTC(2026, 11, 22, 9, min));
const move = (ghlId: string, stage: string, min: number) =>
  q(`update leads set stage = $2, stage_changed_at = $3 where ghl_contact_id = $1`, [
    ghlId,
    stage,
    at(min),
  ]);
const ghlStage = async (ghlId: string) =>
  (await q(`select ghl_stage from leads where ghl_contact_id = $1`, [ghlId]))[0]?.ghl_stage;

beforeAll(async () => {
  const master = randomBytes(32);
  process.env.RSWIM_MASTER_KEY = master.toString('base64');
  t = await createTestDatabase();
  await seedDemo(t.pool, { masterKey: master });
  await owner((tx) =>
    connectGhlBridge(tx, office, {
      locationId: 'loc-ghl-push',
      token: 'pit-fake-ghl-push-token-01',
    }),
  );
  for (const [id, phone] of [
    ['p1', '+972508558001'],
    ['p2', '+972508558002'],
  ])
    await q(
      `insert into leads (organization_id, phone_e164, source, stage, ghl_contact_id, stage_changed_at)
       values ($1, $2, 'ghl', 'new', $3, $4)`,
      [DEMO_ORG.id, phone, id, at(0)],
    );
}, 240_000);
afterAll(async () => {
  await t.drop();
});

describe('setting it up', () => {
  it('maps stages from the checked pipelines and turns on only with writing and the sync on', async () => {
    await expect(
      owner((tx) => setGhlStageMap(tx, { trial_booked: 'pipe-1|st-trial', wonOnJoin: '' })),
    ).rejects.toMatchObject({ code: 'ghlConnection.stageMapErrors.noPipeline' });
    expect(await system(async (tx) => runGhlBridgeCheck(tx, await bridge(), fake))).toBe('ok');
    await expect(owner((tx) => setGhlStageMap(tx, { wonOnJoin: '' }))).rejects.toMatchObject({
      code: 'ghlConnection.stageMapErrors.nothingMapped',
    });
    await expect(
      owner((tx) => setGhlStageMap(tx, { new: 'pipe-1|st-nope', wonOnJoin: '' })),
    ).rejects.toMatchObject({ code: 'ghlConnection.stageMapErrors.unknownStage' });
    await expect(
      owner((tx) =>
        setGhlStageMap(tx, { new: 'pipe-1|st-new', joined: 'pipe-2|st-joined', wonOnJoin: '' }),
      ),
    ).rejects.toMatchObject({ code: 'ghlConnection.stageMapErrors.mixedPipelines' });
    await owner((tx) =>
      setGhlStageMap(tx, {
        new: 'pipe-1|st-new',
        trial_booked: 'pipe-1|st-trial',
        joined: 'pipe-1|st-joined',
        wonOnJoin: 'on',
      }),
    );
    await expect(owner((tx) => setGhlStagePush(tx, { on: '1' }))).rejects.toMatchObject({
      code: 'ghlConnection.stagePushErrors.writeBack',
    });
    await owner((tx) => setGhlWriteBack(tx, { on: '1' }));
    await expect(owner((tx) => setGhlStagePush(tx, { on: '1' }))).rejects.toMatchObject({
      code: 'ghlConnection.stagePushErrors.sync',
    });
    await owner((tx) => setGhlSync(tx, { on: '1' }));
    await owner((tx) => setGhlStagePush(tx, { on: '1' }));
    expect(await owner((tx) => ghlBridge(tx))).toMatchObject({
      stagePush: true,
      stageMap: { pipelineId: 'pipe-1', stages: { joined: { id: 'st-joined', name: 'Joined' } } },
    });
    // The first run only notes the moment.
    await sync(at(1));
    expect(fake.crm.moves).toEqual([]);
  });
});

describe('pushing', () => {
  it('moves the opportunity of a lead the office moved since the last run, once', async () => {
    await move('p1', 'trial_booked', 2);
    expect(await sync(at(3))).toMatchObject({ pushed: 1, pushFailed: 0 });
    expect(fake.crm.moves).toEqual([
      expect.objectContaining({
        contactExternalId: 'p1',
        pipelineId: 'pipe-1',
        stageId: 'st-trial',
        status: 'open',
      }),
    ]);
    expect(await ghlStage('p1')).toBe('Fake pipeline / Trial booked / open');
    expect(await sync(at(4))).toMatchObject({ pushed: 0 });
    expect(fake.crm.moves).toHaveLength(1);
  });

  it('marks a joined lead won, and leaves a stage with no place and a lead nobody moved', async () => {
    await move('p1', 'joined', 5);
    await move('p2', 'talking', 5);
    expect(await sync(at(6))).toMatchObject({ pushed: 1 });
    expect(fake.crm.moves.at(-1)).toMatchObject({
      contactExternalId: 'p1',
      stageId: 'st-joined',
      status: 'won',
    });
    expect(fake.crm.moves.map((m) => m.contactExternalId)).not.toContain('p2');
  });

  it('with writing to GHL off nothing goes to GHL', async () => {
    await owner((tx) => setGhlWriteBack(tx, { on: '0' }));
    await move('p2', 'trial_booked', 7);
    const before = fake.crm.moves.length;
    await sync(at(8));
    expect(fake.crm.moves).toHaveLength(before);
  });
});
