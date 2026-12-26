/** The GHL bridge's adapter: GHL's current webhook signature, reading a conversation, and the in-memory sub-account. */
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  FakeGhlBridgeClient,
  GhlApiError,
  HttpGhlBridgeClient,
  toGhlChatMessage,
  verifyGhlEd25519,
  verifyGhlWebhook,
} from '../src/ghl';

const ed = generateKeyPairSync('ed25519');
const edPem = ed.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const rsaPem = rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const body = JSON.stringify({ type: 'InboundMessage', messageId: 'm1' });
const edSig = sign(null, Buffer.from(body), ed.privateKey).toString('base64');
const rsaSig = sign('sha256', Buffer.from(body), rsa.privateKey).toString('base64');

describe('GHL webhook signatures', () => {
  it('accepts X-GHL-Signature (Ed25519) over the raw body and refuses a changed body', () => {
    expect(verifyGhlEd25519(body, edSig, edPem)).toBe(true);
    expect(verifyGhlEd25519(`${body} `, edSig, edPem)).toBe(false);
    expect(verifyGhlEd25519(body, null, edPem)).toBe(false);
    expect(verifyGhlEd25519(body, edSig, 'not a key')).toBe(false);
    // GHL's own published key does not take a signature of ours.
    expect(verifyGhlEd25519(body, edSig)).toBe(false);
  });

  it('prefers the current header and falls back to the legacy RSA one only with its key', () => {
    expect(
      verifyGhlWebhook(body, { ghlSignature: edSig, whSignature: null }, { ed25519: edPem }),
    ).toBe(true);
    expect(
      verifyGhlWebhook(body, { ghlSignature: null, whSignature: rsaSig }, { rsa: rsaPem }),
    ).toBe(true);
    expect(verifyGhlWebhook(body, { ghlSignature: null, whSignature: rsaSig }, {})).toBe(false);
    expect(verifyGhlWebhook(body, { ghlSignature: null, whSignature: rsaSig })).toBe(false);
    // With no key given, the current header is checked against GHL's published key.
    expect(verifyGhlWebhook(body, { ghlSignature: edSig, whSignature: null })).toBe(false);
    // A bad current signature is not saved by a good legacy one.
    expect(
      verifyGhlWebhook(
        body,
        { ghlSignature: 'AAAA', whSignature: rsaSig },
        { ed25519: edPem, rsa: rsaPem },
      ),
    ).toBe(false);
  });
});

describe('reading a GHL conversation', () => {
  it('places GHL messages and drops the ones it cannot', () => {
    expect(
      toGhlChatMessage({
        id: 'a',
        direction: 'inbound',
        messageType: 'TYPE_WHATSAPP',
        body: 'שלום',
        dateAdded: '2026-11-27T08:00:00Z',
      }),
    ).toEqual({
      id: 'a',
      direction: 'inbound',
      whatsapp: true,
      body: 'שלום',
      at: new Date('2026-11-27T08:00:00Z'),
      userId: null,
    });
    expect(
      toGhlChatMessage({
        id: 'b',
        direction: 'outbound',
        messageType: 'TYPE_SMS',
        dateAdded: '2026-11-27T08:00:00Z',
        userId: 'u',
      }),
    ).toMatchObject({ whatsapp: false, body: '', userId: 'u' });
    expect(
      toGhlChatMessage({
        id: 'c',
        direction: 'inbound',
        type: 'WhatsApp',
        dateAdded: '2026-11-27T08:00:00Z',
      })?.whatsapp,
    ).toBe(true);
    expect(
      toGhlChatMessage({ direction: 'inbound', dateAdded: '2026-11-27T08:00:00Z' }),
    ).toBeNull();
    expect(
      toGhlChatMessage({ id: 'd', direction: 'sideways', dateAdded: '2026-11-27T08:00:00Z' }),
    ).toBeNull();
    expect(toGhlChatMessage({ id: 'e', direction: 'inbound', dateAdded: 'soon' })).toBeNull();
    expect(toGhlChatMessage({ id: 'f', direction: 'inbound' })).toBeNull();
  });

  it('asks GHL with the token for the location, the contact and its conversation', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const reply = (json: unknown, status = 200) =>
      new Response(JSON.stringify(json), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('/locations/'))
        return reply({ location: { id: 'loc123', name: 'בית ספר' } });
      if (url.includes('/contacts/c-other'))
        return reply({ contact: { phone: '+972500000001', locationId: 'zzz' } });
      if (url.includes('/contacts/'))
        return reply({ contact: { phone: '050-555-1234', locationId: 'loc123' } });
      if (url.includes('/conversations/search')) return reply({ conversations: [{ id: 'conv1' }] });
      if (url.includes('/conversations/conv1/messages'))
        return reply({
          messages: {
            messages: [
              {
                id: 'm1',
                direction: 'inbound',
                messageType: 'TYPE_WHATSAPP',
                body: 'א',
                dateAdded: '2026-11-27T08:00:00Z',
              },
              {
                id: 'm2',
                direction: 'outbound',
                messageType: 'TYPE_WHATSAPP',
                body: 'ב',
                dateAdded: '2026-11-27T08:01:00Z',
              },
              { direction: 'inbound' },
            ],
          },
        });
      return reply({ message: 'nope' }, 401);
    }) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({
      token: 'pit-token',
      locationId: 'loc123',
      fetch: fetchImpl,
    });
    expect(await client.location()).toEqual({ id: 'loc123', name: 'בית ספר' });
    expect(await client.contactPhone('c1')).toBe('050-555-1234');
    expect(await client.contactPhone('c-other')).toBeNull();
    const list = await client.recentMessages('c1');
    expect(list.map((m) => m.id)).toEqual(['m2', 'm1']);
    const search = calls.find((c) => c.url.includes('/conversations/search'));
    expect(search?.url).toContain('contactId=c1');
    expect(search?.url).toContain('locationId=loc123');
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer pit-token',
    );
  });

  it('copes with GHL leaving fields out, and with messages as a bare list', async () => {
    let n = 0;
    const fetchImpl = (async (url: string) => {
      const json = url.includes('/conversations/search')
        ? n++ === 0
          ? {}
          : { conversations: [{ id: 'a' }, { id: 'b' }] }
        : url.includes('/conversations/a/')
          ? {
              messages: [
                {
                  id: 'x',
                  direction: 'inbound',
                  type: 'WhatsApp',
                  dateAdded: '2026-11-27T08:00:00Z',
                },
              ],
            }
          : {};
      return new Response(JSON.stringify(json), { status: 200 });
    }) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc123', fetch: fetchImpl });
    expect(await client.location()).toEqual({ id: 'loc123', name: '' });
    expect(await client.contactPhone('c1')).toBeNull();
    expect(await client.recentMessages('c1')).toEqual([]);
    expect((await client.recentMessages('c1')).map((m) => m.id)).toEqual(['x']);
    // Without a fetch of its own it uses the platform's.
    expect(new HttpGhlBridgeClient({ token: 'x', locationId: 'loc123' })).toBeInstanceOf(
      HttpGhlBridgeClient,
    );
  });

  it('turns GHL’s refusal into an error that says why', async () => {
    const fetchImpl = (async () =>
      new Response('{"message":"Invalid JWT"}', { status: 401 })) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc123', fetch: fetchImpl });
    await expect(client.location()).rejects.toBeInstanceOf(GhlApiError);
  });

  it('keeps an in-memory sub-account for demos and tests', async () => {
    const fake = new FakeGhlBridgeClient('loc-fake');
    expect((await fake.location()).id).toBe('loc-fake');
    await expect(new FakeGhlBridgeClient('bad-loc').location()).rejects.toBeInstanceOf(GhlApiError);
    fake.add('c1', '+972500000002', {
      id: 'x1',
      direction: 'inbound',
      body: 'hi',
      at: new Date(1000),
      userId: null,
    });
    fake.add('c1', '+972500000002', {
      id: 'x2',
      direction: 'outbound',
      body: 'yo',
      at: new Date(2000),
      userId: null,
    });
    expect(await fake.contactPhone('c1')).toBe('+972500000002');
    expect(await fake.contactPhone('c2')).toBeNull();
    expect((await fake.recentMessages('c1', 1)).map((m) => m.id)).toEqual(['x2']);
    expect(await fake.recentMessages('c2')).toEqual([]);
  });
});

describe('surveying a sub-account (the GHL connection, A1)', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('reads counts, pipelines and WhatsApp conversations with the token', async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push(`${url} ${(init.headers as Record<string, string>).Version}`);
      if (url.includes('/contacts/?')) return reply({ contacts: [{}], meta: { total: 240 } });
      if (url.includes('/opportunities/pipelines'))
        return reply({
          pipelines: [
            {
              id: 'p1',
              name: 'לידים',
              stages: [
                { id: 's1', name: 'חדש' },
                {},
                { id: 's2', name: 'נרשם' },
                { name: 'no id' },
              ],
            },
            { name: 'no id' },
            { id: 'p2' },
          ],
        });
      if (url.includes('/tags')) return reply({ tags: [{}, {}, {}] });
      return reply({ total: 17, conversations: [{}] });
    }) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'tok', locationId: 'loc 1', fetch: fetchImpl });
    expect(await client.survey()).toEqual({
      contacts: 240,
      pipelines: [
        { id: 'p1', name: 'לידים', stages: ['חדש', 'נרשם'], stageIds: ['s1', 's2'] },
        { id: 'p2', name: '', stages: [], stageIds: [] },
      ],
      tags: 3,
      whatsappConversations: 17,
      missing: [],
    });
    expect(seen.sort()).toEqual([
      'https://services.leadconnectorhq.com/contacts/?locationId=loc%201&limit=1 2021-07-28',
      'https://services.leadconnectorhq.com/conversations/search?locationId=loc%201&lastMessageType=TYPE_WHATSAPP&limit=1 2021-04-15',
      'https://services.leadconnectorhq.com/locations/loc%201/tags 2021-07-28',
      'https://services.leadconnectorhq.com/opportunities/pipelines?locationId=loc%201 2021-07-28',
    ]);
  });

  it('copes with answers that leave out totals', async () => {
    let contacts = 0;
    const fetchImpl = (async (url: string) => {
      if (url.includes('/contacts/?'))
        return reply(contacts++ === 0 ? { total: 5 } : { contacts: [{}, {}] });
      if (url.includes('/opportunities/pipelines')) return reply({});
      if (url.includes('/tags')) return reply({});
      return reply({ conversations: [{}, {}] });
    }) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc', fetch: fetchImpl });
    expect(await client.survey()).toEqual({
      contacts: 5,
      pipelines: [],
      tags: 0,
      whatsappConversations: 2,
      missing: [],
    });
    const second = await client.survey();
    expect(second.contacts).toBe(2);
    const empty = new HttpGhlBridgeClient({
      token: 'x',
      locationId: 'loc',
      fetch: (async (url: string) =>
        reply(url.includes('/contacts/?') ? {} : {})) as unknown as typeof fetch,
    });
    expect(await empty.survey()).toMatchObject({ contacts: null, whatsappConversations: 0 });
  });

  it('marks refused parts missing, and leaves other failures unknown', async () => {
    const fetchImpl = (async (url: string) => {
      if (url.includes('/contacts/?')) return reply({ message: 'no' }, 403);
      if (url.includes('/opportunities/pipelines')) return reply({ message: 'no' }, 401);
      if (url.includes('/tags')) return reply({ message: 'down' }, 500);
      throw new Error('network');
    }) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc', fetch: fetchImpl });
    expect(await client.survey()).toEqual({
      contacts: null,
      pipelines: null,
      tags: null,
      whatsappConversations: null,
      missing: ['contacts', 'pipelines'],
    });
  });

  it('surveys the in-memory sub-account too', async () => {
    const fake = new FakeGhlBridgeClient('loc-fake');
    fake.add('c1', '+972500000002', {
      id: 'x1',
      direction: 'inbound',
      body: 'hi',
      at: new Date(1000),
      userId: null,
    });
    fake.add('c2', '+972500000003', {
      id: 'x2',
      direction: 'inbound',
      body: 'sms',
      at: new Date(1000),
      userId: null,
      whatsapp: false,
    });
    expect(await fake.survey()).toMatchObject({
      contacts: 2,
      tags: 1,
      whatsappConversations: 1,
      missing: [],
    });
    expect(await new FakeGhlBridgeClient('loc-nopipes').survey()).toMatchObject({
      pipelines: null,
      missing: ['pipelines'],
    });
  });
});

describe('reading a sub-account for the smart import (A2)', () => {
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });

  it('reads every opportunity with its pipeline and stage by name, page by page', async () => {
    const urls: string[] = [];
    const full = Array.from({ length: 100 }, (_, i) => ({
      contactId: `c${i}`,
      pipelineStageId: 's1',
      status: 'won',
    }));
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      if (url.includes('/opportunities/pipelines'))
        return json({
          pipelines: [
            { id: 'p1', name: 'הרשמה', stages: [{ id: 's1', name: 'נרשם' }, { name: 'x' }] },
            { id: 'p2', stages: [{ id: 's2' }] },
            {},
          ],
        });
      if (url.includes('page=1')) return json({ opportunities: full });
      return json({
        opportunities: [
          { contact: { id: 'z' }, pipelineStageId: 's2' },
          { pipelineStageId: 'nope' },
          { contactId: 'y' },
        ],
      });
    }) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc', fetch: fetchImpl });
    const all = await client.opportunities();
    expect(all).toHaveLength(102);
    expect(all[0]).toEqual({ contactId: 'c0', pipeline: 'הרשמה', stage: 'נרשם', status: 'won' });
    expect(all.slice(-2)).toEqual([
      { contactId: 'z', pipeline: '', stage: '', status: 'open' },
      { contactId: 'y', pipeline: '', stage: '', status: 'open' },
    ]);
    expect(urls.some((u) => u.includes('location_id=loc&limit=100&page=2'))).toBe(true);
    expect(await client.opportunities(3)).toHaveLength(3);
    const bare = new HttpGhlBridgeClient({
      token: 'x',
      locationId: 'loc',
      fetch: (async () => json({})) as unknown as typeof fetch,
    });
    expect(await bare.opportunities()).toEqual([]);
  });

  it('reads when a conversation last moved and who wrote last', async () => {
    const at = Date.UTC(2026, 11, 22, 8, 0);
    const fetchImpl = (async () =>
      json({
        conversations: [
          { id: 'a', contactId: 'ca', lastMessageDate: at, lastMessageDirection: 'inbound' },
          {
            id: 'b',
            contactId: 'cb',
            lastMessageDate: String(at),
            lastMessageDirection: 'outbound',
          },
          { id: 'c', contactId: 'cc', lastMessageDate: '2026-12-22T08:00:00Z' },
          { id: 'd', contactId: 'cd', lastMessageDate: 'not a date' },
        ],
      })) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc', fetch: fetchImpl });
    expect(await client.whatsappConversations()).toEqual([
      { id: 'a', contactId: 'ca', lastMessageAt: new Date(at), lastInbound: true },
      { id: 'b', contactId: 'cb', lastMessageAt: new Date(at), lastInbound: false },
      { id: 'c', contactId: 'cc', lastMessageAt: new Date(at), lastInbound: null },
      { id: 'd', contactId: 'cd', lastMessageAt: null, lastInbound: null },
    ]);
  });

  it('lists WhatsApp conversations newest first, following the cursor', async () => {
    const urls: string[] = [];
    const page = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `v${from + i}`,
        contactId: `c${from + i}`,
        sort: [9000 - from - i],
      }));
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return json({
        conversations: url.includes('startAfterDate')
          ? [...page(1, 100), { id: 'no-contact' }]
          : page(100, 0),
      });
    }) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc', fetch: fetchImpl });
    const all = await client.whatsappConversations();
    expect(all).toHaveLength(101);
    expect(all[0]).toEqual({ id: 'v0', contactId: 'c0', lastMessageAt: null, lastInbound: null });
    expect(urls[0]).toContain('lastMessageType=TYPE_WHATSAPP');
    expect(urls[1]).toContain('startAfterDate=8901');
    expect(await client.whatsappConversations(50)).toHaveLength(50);
    // A full page without a sort value or a date is the last one we can follow.
    const stuck = new HttpGhlBridgeClient({
      token: 'x',
      locationId: 'loc',
      fetch: (async () =>
        json({
          conversations: Array.from({ length: 100 }, (_, i) => ({
            id: `v${i}`,
            contactId: `c${i}`,
          })),
        })) as unknown as typeof fetch,
    });
    expect(await stuck.whatsappConversations()).toHaveLength(100);
    const dated = new HttpGhlBridgeClient({
      token: 'x',
      locationId: 'loc',
      fetch: (async (url: string) =>
        json({
          conversations: url.includes('startAfterDate=77')
            ? []
            : Array.from({ length: 100 }, (_, i) => ({
                id: `v${i}`,
                contactId: `c${i}`,
                lastMessageDate: 77,
              })),
        })) as unknown as typeof fetch,
    });
    expect(await dated.whatsappConversations()).toHaveLength(100);
    const bare = new HttpGhlBridgeClient({
      token: 'x',
      locationId: 'loc',
      fetch: (async () => json({})) as unknown as typeof fetch,
    });
    expect(await bare.whatsappConversations()).toEqual([]);
  });

  it('reads one conversation, newest first', async () => {
    const fetchImpl = (async () =>
      json({
        messages: {
          messages: [
            { id: 'a', direction: 'inbound', type: 'WhatsApp', dateAdded: '2026-11-27T08:00:00Z' },
            { id: 'b', direction: 'outbound', type: 'WhatsApp', dateAdded: '2026-11-27T09:00:00Z' },
            { id: 'bad' },
          ],
        },
      })) as unknown as typeof fetch;
    const client = new HttpGhlBridgeClient({ token: 'x', locationId: 'loc', fetch: fetchImpl });
    expect((await client.conversationMessages('v1')).map((m) => m.id)).toEqual(['b', 'a']);
    expect((await client.conversationMessages('v1', 1)).map((m) => m.id)).toEqual(['b']);
  });

  it('keeps opportunities and conversations in the in-memory sub-account', async () => {
    const fake = new FakeGhlBridgeClient('loc-fake');
    fake.opps = [{ contactId: 'c1', pipeline: 'p', stage: 's', status: 'won' }];
    expect(await fake.opportunities()).toHaveLength(1);
    expect(await fake.opportunities(0)).toHaveLength(0);
    const msg = (id: string, at: number, whatsapp = true) => ({
      id,
      direction: 'inbound' as const,
      body: id,
      at: new Date(at),
      userId: null,
      whatsapp,
    });
    fake.add('c1', '+972500000002', msg('old', 1000));
    fake.add('c2', '+972500000003', msg('new', 5000));
    fake.add('c2', '+972500000003', msg('before', 3000));
    fake.add('c3', '+972500000004', msg('sms', 9000, false));
    expect(await fake.whatsappConversations()).toMatchObject([
      { id: 'conv-c2', contactId: 'c2', lastMessageAt: new Date(5000), lastInbound: true },
      { id: 'conv-c1', contactId: 'c1' },
    ]);
    expect(await fake.whatsappConversations(1)).toHaveLength(1);
    expect((await fake.conversationMessages('conv-c1')).map((m) => m.id)).toEqual(['old']);
    expect(fake.crm.contacts.size).toBe(0);
  });
});

describe("GHL's published Ed25519 keys (rotation on 2026-12-21)", () => {
  it('holds the current and the next key, both valid Ed25519 public keys', async () => {
    const { createPublicKey } = await import('node:crypto');
    const { GHL_ED25519_PUBLIC_KEY, GHL_ED25519_PUBLIC_KEY_NEXT, GHL_ED25519_PUBLIC_KEYS } =
      await import('../src/ghl');
    expect(GHL_ED25519_PUBLIC_KEYS).toEqual([GHL_ED25519_PUBLIC_KEY_NEXT, GHL_ED25519_PUBLIC_KEY]);
    expect(GHL_ED25519_PUBLIC_KEY_NEXT).not.toBe(GHL_ED25519_PUBLIC_KEY);
    for (const pem of GHL_ED25519_PUBLIC_KEYS)
      expect(createPublicKey(pem).asymmetricKeyType).toBe('ed25519');
  });
});

describe('WhatsApp templates through GHL (2026-12-18)', () => {
  const route = (handler: (url: string, init: RequestInit) => unknown) => {
    const calls: { url: string; method: string; body: unknown; version: string | null }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(String(init.body)) : null,
        version: new Headers(init.headers).get('Version'),
      });
      const reply = handler(url, init);
      return reply instanceof Response ? reply : new Response(JSON.stringify(reply));
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  };

  it('lists the WhatsApp templates page by page, by id and name', async () => {
    const page = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `t${from + i}`, name: `n${from + i}` }));
    const { calls, fetchImpl } = route((url) =>
      url.includes('skip=0')
        ? { templates: page(100, 0) }
        : { templates: [{ _id: 'x1', name: 'aqua_a_he' }, { id: 'nameless' }] },
    );
    const c = new HttpGhlBridgeClient({ token: 't', locationId: 'loc 1', fetch: fetchImpl });
    const list = await c.whatsappTemplates();
    expect(list).toHaveLength(101);
    expect(list.at(-1)).toEqual({ id: 'x1', name: 'aqua_a_he' });
    expect(calls[0]?.url).toBe(
      'https://services.leadconnectorhq.com/locations/loc%201/templates?originId=loc%201&type=whatsapp&skip=0&limit=100',
    );
    expect(calls[0]?.version).toBe('2021-07-28');
    expect(await c.whatsappTemplates(3)).toHaveLength(3);
    const empty = route(() => ({}));
    expect(
      await new HttpGhlBridgeClient({
        token: 't',
        locationId: 'l',
        fetch: empty.fetchImpl,
      }).whatsappTemplates(),
    ).toEqual([]);
  });

  it('adds only the contact fields the sub-account lacks, and says how many', async () => {
    const { calls, fetchImpl } = route((url, init) =>
      init.method === 'POST'
        ? { customField: { id: 'f' } }
        : url.includes('customFields')
          ? { customFields: [{ fieldKey: 'contact.aqua_date' }, { name: 'aqua_time' }, {}] }
          : {},
    );
    const c = new HttpGhlBridgeClient({ token: 't', locationId: 'l', fetch: fetchImpl });
    expect(await c.ensureContactFields(['aqua_date', 'aqua_time', 'aqua_link'])).toBe(1);
    expect(calls.map((x) => [x.method, x.url.split('.com')[1]])).toEqual([
      ['GET', '/locations/l/customFields?model=contact'],
      ['POST', '/locations/l/customFields'],
    ]);
    expect(calls[1]?.body).toEqual({ name: 'aqua_link', dataType: 'TEXT', model: 'contact' });
    const none = route(() => ({}));
    expect(
      await new HttpGhlBridgeClient({
        token: 't',
        locationId: 'l',
        fetch: none.fetchImpl,
      }).ensureContactFields([]),
    ).toBe(0);
    const refused = route((_url, init) =>
      init.method === 'POST' ? new Response('no scope', { status: 403 }) : {},
    );
    await expect(
      new HttpGhlBridgeClient({
        token: 't',
        locationId: 'l',
        fetch: refused.fetchImpl,
      }).ensureContactFields(['aqua_x']),
    ).rejects.toBeInstanceOf(GhlApiError);
  });

  it('the in-memory sub-account keeps templates and fields', async () => {
    const f = new FakeGhlBridgeClient('loc');
    f.templates = [
      { id: '1', name: 'a' },
      { id: '2', name: 'b' },
    ];
    expect(await f.whatsappTemplates()).toHaveLength(2);
    expect(await f.whatsappTemplates(1)).toHaveLength(1);
    expect(await f.ensureContactFields(['aqua_a', 'aqua_b'])).toBe(2);
    expect(await f.ensureContactFields(['aqua_a'])).toBe(0);
  });
});
