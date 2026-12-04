import { describe, expect, it } from 'vitest';
import { scrubEvent, scrubSecrets } from './scrub-url';

const KEY = 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFi';

describe('scrubSecrets', () => {
  it('removes the key from a page whose address is the key', () => {
    expect(scrubSecrets(`/pay/${KEY}`)).toBe('/pay/[token]');
    expect(scrubSecrets(`/pay/${KEY}/sandbox?method=bit`)).toBe('/pay/[token]/sandbox?method=bit');
    expect(scrubSecrets(`/i/${KEY}`)).toBe('/i/[token]');
    expect(scrubSecrets(`/invite/${KEY}#top`)).toBe('/invite/[token]#top');
    expect(scrubSecrets(`/pass/eyJzIjoi.${KEY}`)).toBe('/pass/[token]');
  });

  it('finds the page inside a full address, a sentence and another address', () => {
    expect(scrubSecrets(`https://app.example/pay/${KEY}`)).toBe('https://app.example/pay/[token]');
    expect(scrubSecrets(`Failed to load "https://gal.example/i/${KEY}" twice`)).toBe(
      'Failed to load "https://gal.example/i/[token]" twice',
    );
    expect(scrubSecrets(`GET /pay/${KEY} 500`)).toBe('GET /pay/[token] 500');
    expect(scrubSecrets(`/login?next=%2Finvite%2F${KEY}`)).toBe('/login?next=%2Finvite%2F[token]');
    expect(scrubSecrets(`/login?next=/invite/${KEY}&x=1`)).toBe('/login?next=/invite/[token]&x=1');
  });

  it('removes the secret of a webhook address and keeps the connection', () => {
    expect(scrubSecrets(`/api/webhooks/ghl/bridge/c-17/${'ab12'.repeat(12)}`)).toBe(
      '/api/webhooks/ghl/bridge/c-17/[token]',
    );
    expect(scrubSecrets(`https://app.example/api/webhooks/ghl/bridge/c-17/${KEY}?x=1`)).toBe(
      'https://app.example/api/webhooks/ghl/bridge/c-17/[token]?x=1',
    );
    expect(scrubSecrets(`POST /api/webhooks/pay/c-18/${KEY} 200`)).toBe(
      'POST /api/webhooks/pay/c-18/[token] 200',
    );
  });

  it('removes the keys a sign-in link carries in its query or fragment', () => {
    expect(scrubSecrets(`/login/reset#access_token=${KEY}&refresh_token=abc&type=recovery`)).toBe(
      '/login/reset#access_token=[token]&refresh_token=[token]&type=recovery',
    );
    expect(scrubSecrets(`/auth/confirm?token_hash=${KEY}&type=signup&next=/onboarding`)).toBe(
      '/auth/confirm?token_hash=[token]&type=signup&next=/onboarding',
    );
    expect(scrubSecrets(`/auth/confirm?code=${KEY}`)).toBe('/auth/confirm?code=[token]');
    expect(scrubSecrets(`/login/phone?invite=${KEY}`)).toBe('/login/phone?invite=[token]');
  });

  it('leaves ordinary addresses, route names and file paths alone', () => {
    for (const same of [
      '/admin/families/7d9b1c1e-0000-4000-8000-000000000001',
      '/dive/me/pay/7d9b1c1e-0000-4000-8000-000000000001',
      '/join/galim',
      '/pay/[token]/sandbox',
      'GET /pay/[token]',
      'webpack-internal:///(rsc)/./src/app/pay/[token]/page.tsx',
      '/var/task/apps/web/.next/server/app/i/[token]/page.js',
      '/login/reset#error=access_denied&error_code=otp_expired',
      'https://pay.example/checkout',
      '',
    ])
      expect(scrubSecrets(same), same).toBe(same);
  });
});

describe('scrubEvent', () => {
  it('cleans every text of an error report in place', () => {
    const event = {
      message: `could not open /pay/${KEY}`,
      request: { url: `https://app.example/i/${KEY}`, headers: { Referer: `/invite/${KEY}` } },
      breadcrumbs: [
        { category: 'navigation', data: { from: `/login/reset#access_token=${KEY}`, to: '/' } },
        { category: 'fetch', data: { url: `/pay/${KEY}`, status_code: 200 } },
      ],
      exception: { values: [{ type: 'Error', value: `fetch /pass/a.${KEY} failed` }] },
      level: 'error',
      timestamp: 1_700_000_000,
    };
    const out = scrubEvent(event);
    expect(out).toBe(event);
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(out.request.url).toBe('https://app.example/i/[token]');
    expect(out.breadcrumbs[0]?.data.from).toBe('/login/reset#access_token=[token]');
    expect(out.breadcrumbs[1]?.data).toEqual({ url: '/pay/[token]', status_code: 200 });
    expect(out.exception.values[0]?.value).toBe('fetch /pass/[token] failed');
    expect(out.timestamp).toBe(1_700_000_000);
  });

  it("leaves the reporting library's own objects, frozen values and anything that is not an object alone", () => {
    class Scope {
      url = `/pay/${KEY}`;
    }
    const scope = new Scope();
    const frozen = Object.freeze({ url: '/admin' });
    const event = { sdkProcessingMetadata: { scope }, frozen, missing: null, count: 3 };
    expect(scrubEvent(event).sdkProcessingMetadata.scope.url).toBe(`/pay/${KEY}`);
    expect(scrubEvent(null)).toBeNull();
    expect(scrubEvent('text')).toBe('text');
  });

  it('stops at a loop instead of running forever', () => {
    const loop: Record<string, unknown> = { url: `/pay/${KEY}` };
    loop.self = loop;
    expect((scrubEvent(loop) as { url: string }).url).toBe('/pay/[token]');
  });
});
