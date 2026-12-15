/** Meta's Embedded Signup, the server's half, against a recorded fetch: no call reaches Meta. */
import { describe, expect, it } from 'vitest';
import {
  FakeMetaSignup,
  FakeWhatsAppAdmin,
  MetaApiError,
  MetaGraphSignup,
  MetaWhatsAppAdmin,
} from '../src';

const recorder = (status: number, body: unknown) => {
  const calls: { url: string; method: string; auth: string | null }[] = [];
  const fetch = (async (url: URL | string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? 'GET',
      auth: (init?.headers as Record<string, string> | undefined)?.Authorization ?? null,
    });
    return new Response(JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
};

describe('MetaGraphSignup', () => {
  it("exchanges the code with the platform app's id and secret for the business's token", async () => {
    const r = recorder(200, {
      access_token: 'EAAG-fake-business-token-0123456789',
      token_type: 'bearer',
    });
    const signup = new MetaGraphSignup({ appId: '111', appSecret: 's'.repeat(32), fetch: r.fetch });
    expect(await signup.exchange('the-code')).toBe('EAAG-fake-business-token-0123456789');
    const url = new URL(r.calls[0]!.url);
    expect(url.origin + url.pathname).toBe('https://graph.facebook.com/v23.0/oauth/access_token');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: '111',
      client_secret: 's'.repeat(32),
      code: 'the-code',
    });
  });

  it("refuses Meta's error and an answer with no token", async () => {
    const expired = recorder(400, { error: { message: 'This authorization code has expired.' } });
    await expect(
      new MetaGraphSignup({ appId: '1', appSecret: 'x', fetch: expired.fetch }).exchange('old'),
    ).rejects.toBeInstanceOf(MetaApiError);
    const empty = recorder(200, {});
    await expect(
      new MetaGraphSignup({ appId: '1', appSecret: 'x', fetch: empty.fetch }).exchange('c'),
    ).rejects.toBeInstanceOf(MetaApiError);
  });

  it('has a fake that refuses a code containing "fail"', async () => {
    const fake = new FakeMetaSignup();
    expect((await fake.exchange('abc')).length).toBeGreaterThanOrEqual(20);
    await expect(fake.exchange('fail-1')).rejects.toBeInstanceOf(MetaApiError);
    expect(fake.exchanged).toEqual(['abc']);
  });
});

describe('MetaWhatsAppAdmin.subscribeApp', () => {
  it('subscribes the app to the business account with no address of its own', async () => {
    const r = recorder(200, { success: true });
    const admin = new MetaWhatsAppAdmin({
      phoneNumberId: '1',
      businessAccountId: '2000001',
      accessToken: 'tok',
      fetch: r.fetch,
    });
    await admin.subscribeApp();
    expect(r.calls).toEqual([
      {
        url: 'https://graph.facebook.com/v23.0/2000001/subscribed_apps',
        method: 'POST',
        auth: 'Bearer tok',
      },
    ]);
  });
});

describe('FakeWhatsAppAdmin.subscribeApp', () => {
  it('counts the subscriptions and refuses a broken business account', async () => {
    const ok = new FakeWhatsAppAdmin({ phoneNumberId: '1', businessAccountId: '2000001' });
    await ok.subscribeApp();
    expect(ok.appSubscriptions).toBe(1);
    const broken = new FakeWhatsAppAdmin({ phoneNumberId: '1', businessAccountId: '20000000' });
    await expect(broken.subscribeApp()).rejects.toBeInstanceOf(MetaApiError);
  });
});

describe('MetaWhatsAppAdmin.subscribeApp refusal', () => {
  it('throws when Meta does not say it succeeded', async () => {
    const r = recorder(200, { success: false });
    const admin = new MetaWhatsAppAdmin({
      phoneNumberId: '1',
      businessAccountId: '2000001',
      accessToken: 'tok',
      fetch: r.fetch,
    });
    await expect(admin.subscribeApp()).rejects.toBeInstanceOf(MetaApiError);
  });
});
