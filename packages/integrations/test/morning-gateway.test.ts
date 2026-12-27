import { describe, expect, it } from 'vitest';
import { agorot } from '@rswim/money';
import {
  gatewayLive,
  MorningGateway,
  morningNotifyDocumentId,
  morningPaidSum,
  NOTIFY_QUERY_HEADER,
} from '../src';

const REF = '3f6c2b1e-8a4d-4c7e-9b2a-1d5e6f7a8b9c';
const DOC = 'd1e2f3a4-b5c6-4d7e-8f9a-0b1c2d3e4f5a';

function stub(routes: Record<string, unknown>) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({
      method: init?.method ?? 'GET',
      url: u,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (u.endsWith('/idp/v1/oauth/token'))
      return Response.json({ accessToken: 'tok', expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    const hit = Object.entries(routes).find(([path]) => u.endsWith(path));
    if (!hit) return new Response('{}', { status: 404 });
    return Response.json(hit[1]);
  }) as typeof fetch;
  return { calls, fetchFn };
}

const creds = { apiKeyId: 'key-id-1', apiKeySecret: 'secret-123456' };

describe('Morning payment form', () => {
  it('opens a form for the sum with our reference in custom and in the notify address', async () => {
    const { calls, fetchFn } = stub({ '/payments/form': { url: 'https://pay.morning.co/f/1' } });
    const g = new MorningGateway({ ...creds, pluginId: 'plug-1' }, { fetch: fetchFn });
    const s = await g.createCheckout(
      { organizationId: 'o', idempotencyKey: 'k' },
      {
        reference: REF,
        method: 'card',
        amount: agorot(35_400),
        description: 'מנוי',
        customer: { name: 'דנה', email: 'd@example.test' },
        successUrl: 'https://app.test/pay/t?back=1',
        cancelUrl: 'https://app.test/pay/t',
        notifyUrl: 'https://app.test/api/webhooks/pay/c/k',
        sandboxUrl: 'https://app.test/pay/t/sandbox',
      },
    );
    expect(s.redirectUrl).toBe('https://pay.morning.co/f/1');
    const form = calls.find((c) => c.url.endsWith('/payments/form'))!;
    expect(form.body).toMatchObject({
      type: 320,
      currency: 'ILS',
      amount: 354,
      pluginId: 'plug-1',
      custom: REF,
      notifyUrl: `https://app.test/api/webhooks/pay/c/k?ref=${REF}`,
      client: { name: 'דנה', emails: ['d@example.test'] },
    });
  });

  it("trusts a notify only through the document Morning issued, with the business's key", async () => {
    const body = `documentId=${DOC}&foo=bar`;
    expect(morningNotifyDocumentId(body)).toBe(DOC);
    const { calls, fetchFn } = stub({
      [`/documents/${DOC}`]: {
        id: DOC,
        type: 320,
        currency: 'ILS',
        amount: 354,
        payment: [{ type: 3, price: 354 }],
      },
    });
    const g = new MorningGateway(creds, { fetch: fetchFn });
    const headers = new Headers({ [NOTIFY_QUERY_HEADER]: `?ref=${REF}` });
    expect(await g.readWebhook(body, headers)).toMatchObject({
      type: 'checkout.paid',
      reference: REF,
      method: 'card',
      amountAgorot: 35_400,
      eventId: `morning:${DOC}`,
    });
    // The document Morning issued is the payment's: its number and link are kept as our copy.
    const withDoc = stub({
      [`/documents/${DOC}`]: {
        id: DOC,
        type: 320,
        number: 40017,
        amount: 354,
        payment: [{ type: 3, price: 354 }],
        url: { origin: 'https://morning.test/d/o', he: 'https://morning.test/d/he' },
      },
    });
    expect(
      (await new MorningGateway(creds, { fetch: withDoc.fetchFn }).readWebhook(body, headers))
        ?.document,
    ).toEqual({ documentId: DOC, number: '40017', pdfUrl: 'https://morning.test/d/he' });
    expect(calls.some((c) => c.method === 'GET' && c.url.endsWith(`/documents/${DOC}`))).toBe(true);
    // No reference, or a document that names another one: nothing is applied.
    expect(await g.readWebhook(body, new Headers())).toBeNull();
    const other = stub({
      [`/documents/${DOC}`]: {
        id: DOC,
        type: 320,
        amount: 1,
        custom: 'b1e2f3a4-b5c6-4d7e-8f9a-0b1c2d3e4f5a',
      },
    });
    expect(
      await new MorningGateway(creds, { fetch: other.fetchFn }).readWebhook(body, headers),
    ).toBeNull();
    // A document the key cannot read.
    expect(
      await new MorningGateway(creds, { fetch: stub({}).fetchFn }).readWebhook(body, headers),
    ).toBeNull();
  });

  it('reads the paid sum and Bit from the payment rows', () => {
    expect(morningPaidSum({ id: 'x', type: 320, payment: [{ type: 10, price: 50 }] })).toEqual({
      amount: 5_000,
      bit: true,
    });
    expect(morningPaidSum({ id: 'x', type: 305, amount: 50 })).toBeNull();
    expect(morningPaidSum({ id: 'x', currency: 'USD', amount: 50 })).toBeNull();
  });

  it('runs only with its live switch, and refunds in Morning', async () => {
    expect(gatewayLive('morning', {})).toBe(false);
    expect(gatewayLive('morning', { RSWIM_MORNING_PAY_LIVE: '1' })).toBe(true);
    await expect(new MorningGateway(creds).refund()).rejects.toThrow(/refund in Morning/);
  });
});
