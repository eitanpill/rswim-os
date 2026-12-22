import { describe, expect, it } from 'vitest';
import {
  ArboxError,
  FakeArbox,
  HttpArbox,
  arboxKeyHint,
  assertArboxRead,
  readAll,
  readArboxBusiness,
  recordsOf,
  surveyArbox,
  type ArboxRecord,
} from '../src/arbox';

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

describe('the Arbox reader', () => {
  it('sends only GETs on the listed paths, with the key in its header', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const arbox = new HttpArbox({
      apiKey: 'k-1234',
      fetch: async (url, init) => {
        seen.push({ url: String(url), init });
        return respond(200, { statusCode: 200, data: [{ location_name: 'בריכה' }] });
      },
    });
    expect(await arbox.get('/v3/locations', { limit: 500 })).toEqual([{ location_name: 'בריכה' }]);
    expect(seen[0]!.url).toBe('https://arboxserver.arboxapp.com/api/public/v3/locations?limit=500');
    expect(seen[0]!.init?.method).toBe('GET');
    expect((seen[0]!.init?.headers as Record<string, string>)['api-key']).toBe('k-1234');
    expect(() => assertArboxRead('/v3/users/group')).toThrow(/not a read/);
    expect(() => assertArboxRead('/v3/reports/regularsReport')).not.toThrow();
    expect(() => assertArboxRead('/v3/reports/../users')).toThrow(/not a read/);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect(arbox.get('/v3/leads/create' as any)).rejects.toThrow(/not a read/);
    expect(seen).toHaveLength(1);
  });

  it('tells a wrong key, a failure, no answer and a rate limit apart, and retries a rate limit once', async () => {
    const answers = [respond(429, {}, { 'retry-after': '2' }), respond(200, { data: [] })];
    const waits: number[] = [];
    const ok = new HttpArbox({
      apiKey: 'k',
      fetch: async () => answers.shift()!,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(await ok.get('/v3/users')).toEqual([]);
    expect(waits).toEqual([2000]);
    const twice = new HttpArbox({
      apiKey: 'k',
      fetch: async () => respond(429, {}),
      sleep: async () => {},
    });
    await expect(twice.get('/v3/users')).rejects.toMatchObject({ reason: 'rateLimited' });
    const bad = new HttpArbox({ apiKey: 'k', fetch: async () => respond(401, { message: 'no' }) });
    await expect(bad.get('/v3/users')).rejects.toMatchObject({ reason: 'badKey', status: 401 });
    const down = new HttpArbox({ apiKey: 'k', fetch: async () => respond(500, {}) });
    await expect(down.get('/v3/users')).rejects.toMatchObject({ reason: 'failed', status: 500 });
    const gone = new HttpArbox({
      apiKey: 'k',
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(gone.get('/v3/users')).rejects.toBeInstanceOf(ArboxError);
    await expect(gone.get('/v3/users')).rejects.toMatchObject({ reason: 'unreachable' });
    const empty = new HttpArbox({ apiKey: 'k', fetch: async () => respond(204, undefined) });
    expect(await empty.get('/v3/users')).toEqual([]);
    const html = new HttpArbox({ apiKey: 'k', fetch: async () => new Response('<html>') });
    await expect(html.get('/v3/users')).rejects.toMatchObject({ reason: 'failed' });
  });

  it('reads the records of an answer', () => {
    expect(recordsOf({ data: [{ a: 1 }, null, 'x'] })).toEqual([{ a: 1 }]);
    expect(recordsOf({ data: { a: 1 } })).toEqual([{ a: 1 }]);
    expect(recordsOf({ statusCode: 200 })).toEqual([]);
    expect(recordsOf(null)).toEqual([]);
  });

  it('reads every page, stops on a short or repeated page, and caps', async () => {
    const many: ArboxRecord[] = Array.from({ length: 1200 }, (_, i) => ({ user_id: String(i) }));
    const fake = new FakeArbox('k', { '/v3/users': many });
    expect((await readAll(fake, '/v3/users')).records).toHaveLength(1200);
    expect(fake.calls.map((c) => c.query.page)).toEqual([1, 2, 3]);
    const capped = await readAll(new FakeArbox('k', { '/v3/users': many }), '/v3/users', {}, 700);
    expect(capped).toMatchObject({ capped: true });
    expect(capped.records).toHaveLength(700);
    // An Arbox that ignores `page` and serves the first page again.
    const same: ArboxRecord[] = Array.from({ length: 500 }, (_, i) => ({ user_id: String(i) }));
    const stuck = { get: async () => same };
    expect((await readAll(stuck, '/v3/users')).records).toHaveLength(500);
    expect((await readAll(new FakeArbox('k', {}), '/v3/leads')).records).toEqual([]);
  });

  it('surveys a business and refuses a wrong key at once', async () => {
    expect(await surveyArbox(new FakeArbox('good'))).toEqual({
      locations: ['בריכת ההדר', 'בריכת אפרת'],
      clients: 5,
      staff: 2,
      plans: 2,
      leads: 3,
    });
    const many: ArboxRecord[] = Array.from({ length: 30 }, (_, i) => ({ user_id: String(i) }));
    expect(await surveyArbox(new FakeArbox('good', { '/v3/users': many }), 10)).toMatchObject({
      clients: 10,
      capped: true,
    });
    const bad = new FakeArbox('bad-key');
    await expect(surveyArbox(bad)).rejects.toMatchObject({ reason: 'badKey' });
    expect(bad.calls).toHaveLength(1);
    expect(arboxKeyHint('  abcdef123456 ')).toBe('3456');
  });

  it('reads a business for the import, and goes on without a report Arbox will not serve', async () => {
    const all = await readArboxBusiness(new FakeArbox('good'));
    expect(all.clients).toHaveLength(5);
    expect(all.staff).toHaveLength(2);
    expect(all.memberships).toHaveLength(4);
    expect(all.regulars).toHaveLength(5);
    expect(all.courses).toEqual([]);
    expect(all).toMatchObject({ capped: false, missing: [] });
    const noReports = {
      get: async (path: string) => {
        if (path.startsWith('/v3/reports/')) throw new ArboxError('failed', 500);
        return [];
      },
    };
    expect(await readArboxBusiness(noReports)).toMatchObject({ missing: ['regulars', 'courses'] });
    const refused = {
      get: async (path: string) => {
        if (path.startsWith('/v3/reports/')) throw new ArboxError('badKey', 401);
        return [];
      },
    };
    await expect(readArboxBusiness(refused)).rejects.toMatchObject({ reason: 'badKey' });
  });
});
