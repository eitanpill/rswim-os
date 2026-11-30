/** GHL is reached only through a business's own connection: nothing in the environment stands in for one. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Tx } from '@rswim/db';
import { FakeGhlClient, HttpGhlClient } from '@rswim/integrations';

const state = vi.hoisted(() => ({
  bridge: null as null | {
    connectionId: string;
    locationId: string;
    token: string;
    mode: 'shadow' | 'live';
    whatsapp: boolean;
    writeBack: boolean;
    connectedAt: Date;
  },
  settings: { locationId: 'loc-in-settings', tagMap: {} } as null | {
    locationId: string;
    tagMap: Record<string, never>;
  },
}));

vi.mock('@rswim/domain-comms', () => ({
  loadGhlBridge: async () => state.bridge,
  loadWhatsApp: async () => null,
  recordGhlBridgeError: async () => undefined,
  recordWhatsAppError: async () => undefined,
}));
vi.mock('@rswim/domain-crm', () => ({ ghlSettings: async () => state.settings }));

import { ghlFor, messagingFor } from '../src/ghl';

const tx = {} as Tx;
const ORG = '11111111-2222-4333-8444-555555555555';
const connection = (whatsapp: boolean, writeBack = false) => ({
  connectionId: 'c-1',
  locationId: 'loc-own',
  token: 'own-token',
  mode: 'shadow' as const,
  whatsapp,
  writeBack,
  connectedAt: new Date('2026-11-29T08:00:00Z'),
});

afterEach(() => {
  vi.unstubAllEnvs();
  state.bridge = null;
  state.settings = { locationId: 'loc-in-settings', tagMap: {} };
});

describe('the GHL client for a business', () => {
  it('is none without its own connection, whatever the environment holds', async () => {
    vi.stubEnv('GHL_API_TOKEN', 'a-token-in-the-environment');
    expect(await ghlFor(tx, ORG)).toBeNull();
    expect(await messagingFor(tx, ORG)).toBeNull();
  });

  it('is none before the business named its location', async () => {
    state.settings = null;
    state.bridge = connection(true);
    expect(await ghlFor(tx, ORG)).toBeNull();
  });

  it("uses the connection's own token and its write-back choice", async () => {
    state.bridge = connection(false);
    const off = await ghlFor(tx, ORG);
    expect(off?.client).toBeInstanceOf(HttpGhlClient);
    expect(off?.writeBack).toBe(false);
    state.bridge = connection(false, true);
    expect((await ghlFor(tx, ORG))?.writeBack).toBe(true);
  });

  it('sends WhatsApp through the connection only once the owner turned that on', async () => {
    state.bridge = connection(false);
    expect(await messagingFor(tx, ORG)).toBeNull();
    state.bridge = connection(true);
    expect(await messagingFor(tx, ORG)).toMatchObject({ send: expect.any(Function) });
  });

  it('is the in-memory account in fake mode', async () => {
    vi.stubEnv('RSWIM_GHL_FAKE', '1');
    const shared = await ghlFor(tx, ORG);
    expect(shared?.client).toBeInstanceOf(FakeGhlClient);
    expect(shared?.writeBack).toBe(true);
    state.bridge = connection(false);
    const own = await ghlFor(tx, ORG);
    expect(own?.client).not.toBe(shared?.client);
    expect(own?.writeBack).toBe(false);
  });
});
