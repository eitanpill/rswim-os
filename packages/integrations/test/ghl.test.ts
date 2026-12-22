import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  allContacts,
  contactChangedAt,
  FakeGhlClient,
  GhlApiError,
  HttpGhlClient,
  verifyGhlSignature,
} from '../src';

const ctx = { organizationId: 'org', idempotencyKey: 'k' };

/** A fetch double that records requests and replays canned responses (recorded shapes, fake data). */
function recorder(responses: { status?: number; body: unknown }[]) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    const r = responses.shift() ?? { body: {} };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { requests, fetchImpl };
}

describe('HttpGhlClient', () => {
  it('pages through /contacts/search with the searchAfter cursor', async () => {
    const { requests, fetchImpl } = recorder([
      {
        body: {
          contacts: [
            { id: 'a', searchAfter: [1, 'a'] },
            { id: 'b', searchAfter: [2, 'b'] },
          ],
        },
      },
      { body: { contacts: [{ id: 'c', searchAfter: [3, 'c'] }] } },
    ]);
    const client = new HttpGhlClient({
      token: 't0k',
      locationId: 'loc-1',
      fetch: fetchImpl,
      baseUrl: 'https://ghl.test',
    });
    const ids: string[] = [];
    for await (const c of allContacts(client, ctx, 2)) ids.push(c.id);
    expect(ids).toEqual(['a', 'b', 'c']);
    expect(requests.map((r) => [r.url, JSON.parse(String(r.init.body))])).toEqual([
      [
        'https://ghl.test/contacts/search',
        { locationId: 'loc-1', pageLimit: 2, sort: [{ field: 'dateAdded', direction: 'asc' }] },
      ],
      [
        'https://ghl.test/contacts/search',
        {
          locationId: 'loc-1',
          pageLimit: 2,
          sort: [{ field: 'dateAdded', direction: 'asc' }],
          searchAfter: [2, 'b'],
        },
      ],
    ]);
    expect(requests[0]?.init.headers).toMatchObject({
      Authorization: 'Bearer t0k',
      Version: '2021-07-28',
    });
  });

  it('reads the contacts changed since a moment, newest first, until an older one', async () => {
    const since = new Date('2026-12-22T08:00:00Z');
    const full = Array.from({ length: 100 }, (_, i) => ({
      id: `n${i}`,
      dateUpdated: new Date(since.getTime() + (200 - i) * 1000).toISOString(),
      searchAfter: [i],
    }));
    const { requests, fetchImpl } = recorder([
      { body: { contacts: full } },
      {
        body: {
          contacts: [
            { id: 'x', dateAdded: '2026-12-22T08:00:30Z', searchAfter: [100] },
            { id: 'old', dateUpdated: '2026-12-22T07:59:00Z' },
            { id: 'older', dateUpdated: '2026-12-22T07:00:00Z' },
          ],
        },
      },
    ]);
    const client = new HttpGhlClient({ token: 't', locationId: 'l', fetch: fetchImpl });
    const got = await client.changedContacts(ctx, since, 500);
    expect(got.map((c) => c.id)).toEqual([...full.map((c) => c.id), 'x']);
    expect(JSON.parse(String(requests[0]?.init.body))).toEqual({
      locationId: 'l',
      pageLimit: 100,
      sort: [{ field: 'dateUpdated', direction: 'desc' }],
    });
    expect(JSON.parse(String(requests[1]?.init.body)).searchAfter).toEqual([99]);
  });

  it('stops reading changed contacts at the cap, a short page or a page without a cursor', async () => {
    const since = new Date('2026-12-22T08:00:00Z');
    const fresh = (id: string, searchAfter?: unknown[]) => ({
      id,
      dateUpdated: '2026-12-22T09:00:00Z',
      ...(searchAfter ? { searchAfter } : {}),
    });
    const capped = recorder([{ body: { contacts: [fresh('a'), fresh('b'), fresh('c')] } }]);
    expect(
      await new HttpGhlClient({
        token: 't',
        locationId: 'l',
        fetch: capped.fetchImpl,
      }).changedContacts(ctx, since, 2),
    ).toHaveLength(2);
    const short = recorder([{ body: { contacts: [fresh('a'), { id: 'no-date' }] } }]);
    expect(
      await new HttpGhlClient({
        token: 't',
        locationId: 'l',
        fetch: short.fetchImpl,
      }).changedContacts(ctx, since, 10),
    ).toHaveLength(2);
    const noCursor = recorder([
      { body: { contacts: Array.from({ length: 100 }, (_, i) => fresh(`p${i}`)) } },
    ]);
    expect(
      await new HttpGhlClient({
        token: 't',
        locationId: 'l',
        fetch: noCursor.fetchImpl,
      }).changedContacts(ctx, since, 1000),
    ).toHaveLength(100);
    expect(noCursor.requests).toHaveLength(1);
  });

  it('a contact changed when GHL last updated it, else when it was added', () => {
    expect(contactChangedAt({ id: 'a', dateUpdated: '2026-12-22T08:00:00Z' })).toEqual(
      new Date('2026-12-22T08:00:00Z'),
    );
    expect(contactChangedAt({ id: 'a', dateAdded: '2026-12-21T08:00:00Z' })).toEqual(
      new Date('2026-12-21T08:00:00Z'),
    );
    expect(contactChangedAt({ id: 'a' })).toBeNull();
    expect(contactChangedAt({ id: 'a', dateUpdated: 'soon' })).toBeNull();
  });

  it('the in-memory GHL lists what changed since, newest first, and dates what it writes', async () => {
    const fake = new FakeGhlClient([
      { id: 'a', dateUpdated: '2026-12-01T08:00:00Z' },
      { id: 'b', dateAdded: '2026-12-01T09:00:00Z' },
      { id: 'c' },
    ]);
    const since = new Date('2026-12-01T07:00:00Z');
    expect((await fake.changedContacts(ctx, since, 10)).map((c) => c.id)).toEqual(['b', 'a']);
    expect(await fake.changedContacts(ctx, since, 1)).toHaveLength(1);
    await fake.upsertContact(ctx, {
      externalId: 'b',
      firstName: 'א',
      lastName: 'ב',
      tags: [],
      customFields: {},
    });
    await fake.upsertContact(ctx, {
      firstName: 'ג',
      lastName: 'ד',
      phoneE164: '+972500000999',
      tags: [],
      customFields: {},
    });
    const recent = await fake.changedContacts(ctx, new Date(Date.now() - 60_000), 10);
    expect(recent.map((c) => c.firstName).sort()).toEqual(['א', 'ג']);
    // A contact keeps when it was added; a new one is added now.
    expect(fake.contacts.get('b')?.dateAdded).toBe('2026-12-01T09:00:00Z');
    expect(recent.find((c) => c.firstName === 'ג')?.dateAdded).toBeTruthy();
  });

  it('stops when a full page has no cursor', async () => {
    const { fetchImpl } = recorder([{ body: { contacts: [{ id: 'a' }] } }]);
    const page = await new HttpGhlClient({
      token: 't',
      locationId: 'l',
      fetch: fetchImpl,
    }).searchContacts(ctx, null, 1);
    expect(page.next).toBeNull();
  });

  it('upserts new contacts and updates linked ones by id', async () => {
    const { requests, fetchImpl } = recorder([
      { body: { contact: { id: 'new-1' } } },
      { body: { contact: { id: 'x-1' } } },
    ]);
    const client = new HttpGhlClient({ token: 't', locationId: 'loc', fetch: fetchImpl });
    expect(
      await client.upsertContact(ctx, {
        firstName: 'א',
        lastName: 'ב',
        phoneE164: '+972500000001',
        email: 'a@b.test',
        tags: ['x'],
        customFields: {},
      }),
    ).toEqual({ externalId: 'new-1' });
    expect(
      await client.upsertContact(ctx, {
        externalId: 'x-1',
        firstName: 'א',
        lastName: 'ב',
        tags: [],
        customFields: {},
      }),
    ).toEqual({
      externalId: 'x-1',
    });
    expect(requests.map((r) => [r.init.method, r.url, JSON.parse(String(r.init.body))])).toEqual([
      [
        'POST',
        'https://services.leadconnectorhq.com/contacts/upsert',
        {
          locationId: 'loc',
          firstName: 'א',
          lastName: 'ב',
          phone: '+972500000001',
          email: 'a@b.test',
          tags: ['x'],
        },
      ],
      [
        'PUT',
        'https://services.leadconnectorhq.com/contacts/x-1',
        { firstName: 'א', lastName: 'ב' },
      ],
    ]);
  });

  it('raises the status and body on API errors', async () => {
    const { fetchImpl } = recorder([{ status: 422, body: { message: 'bad phone' } }]);
    const client = new HttpGhlClient({ token: 't', locationId: 'l', fetch: fetchImpl });
    const err = await client.searchContacts(ctx, null, 10).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GhlApiError);
    expect(err).toMatchObject({ status: 422 });
  });

  it('moves an opportunity with /opportunities/upsert', async () => {
    const { requests, fetchImpl } = recorder([{ body: { opportunity: { id: 'o1' } } }]);
    const client = new HttpGhlClient({ token: 't', locationId: 'l', fetch: fetchImpl });
    await client.moveOpportunity(ctx, { contactExternalId: 'c1', pipelineId: 'p1', stageId: 's1' });
    expect(requests[0]?.url).toBe('https://services.leadconnectorhq.com/opportunities/upsert');
    expect(JSON.parse(String(requests[0]?.init.body))).toEqual({
      locationId: 'l',
      contactId: 'c1',
      pipelineId: 'p1',
      pipelineStageId: 's1',
      status: 'open',
    });
  });

  it('defaults to the global fetch', () => {
    expect(new HttpGhlClient({ token: 't', locationId: 'l' })).toBeInstanceOf(HttpGhlClient);
  });
});

describe('FakeGhlClient', () => {
  it('pages, upserts by id or phone, and records calls', async () => {
    const fake = new FakeGhlClient([
      { id: 'a', firstName: 'א', phone: '+972500000001', tags: ['t'] },
      { id: 'b', firstName: 'ב' },
      { id: 'c', firstName: 'ג' },
    ]);
    const ids: string[] = [];
    for await (const c of allContacts(fake, ctx, 2)) ids.push(c.id);
    expect(ids).toEqual(['a', 'b', 'c']);
    expect(
      await fake.upsertContact(ctx, {
        firstName: 'X',
        lastName: 'Y',
        phoneE164: '+972500000001',
        tags: [],
        customFields: {},
      }),
    ).toEqual({
      externalId: 'a',
    });
    expect(fake.contacts.get('a')).toMatchObject({ firstName: 'X', tags: ['t'] });
    expect(
      await fake.upsertContact(ctx, {
        externalId: 'b',
        firstName: 'B',
        lastName: '',
        email: 'b@x.test',
        tags: ['n'],
        customFields: {},
      }),
    ).toEqual({
      externalId: 'b',
    });
    expect(fake.contacts.get('b')).toMatchObject({ email: 'b@x.test', tags: ['n'], phone: null });
    expect(
      (await fake.upsertContact(ctx, { firstName: 'N', lastName: '', tags: [], customFields: {} }))
        .externalId,
    ).toBe('fake-ghl-1');
    expect(fake.calls).toHaveLength(3);
    const move = { contactExternalId: 'c', pipelineId: 'p', stageId: 's' };
    await fake.moveOpportunity(ctx, move);
    await fake.moveOpportunity(ctx, move);
    expect(fake.moves).toHaveLength(1);
    expect(new FakeGhlClient().contacts.size).toBe(0);
  });
});

describe('verifyGhlSignature', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const body = JSON.stringify({ type: 'ContactUpdate', id: 'c-1' });
  const good = sign('sha256', Buffer.from(body), privateKey).toString('base64');

  it('accepts a valid signature and rejects tampering, missing signatures and bad keys', () => {
    expect(verifyGhlSignature(body, good, pem)).toBe(true);
    expect(verifyGhlSignature(`${body} `, good, pem)).toBe(false);
    expect(verifyGhlSignature(body, null, pem)).toBe(false);
    expect(verifyGhlSignature(body, good, 'not a key')).toBe(false);
  });
});
