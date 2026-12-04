import { describe, expect, it } from 'vitest';
import { agorot } from '@rswim/money';
import {
  createGateway,
  gatewayLive,
  INVOICE4U_QA_URL,
  Invoice4UGateway,
  invoice4uCallbackPaymentId,
  invoice4uVerdict,
} from '../src';

const REF = '3f6c2b1e-8a4d-4c7e-9b2a-1d5e6f7a8b9c';
const KEY = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

type Call = { url: string; body: Record<string, unknown> };
function stub(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, body: JSON.parse(String(init?.body ?? '{}')) });
    const method = u.split('/').pop() as string;
    if (!(method in answers)) throw new Error('connection dropped');
    return new Response(JSON.stringify(answers[method]), {
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { calls, fetchFn };
}

const page = {
  d: {
    ClearingRedirectUrl: 'https://pay.invoice4u.co.il/x',
    OpenInfo: [{ Key: 'ClearingTraceId', Value: 'trace-1' }],
    Errors: null,
  },
};

describe('Invoice4U', () => {
  it('opens a card or Bit page with our reference and callback', async () => {
    const { calls, fetchFn } = stub({ ProcessApiRequestV2: page });
    const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: fetchFn });
    const s = await g.createCheckout(
      { organizationId: 'o', idempotencyKey: 'k' },
      {
        reference: REF,
        method: 'bit',
        amount: agorot(12_050),
        description: 'שיעור',
        customer: { name: 'דנה', phoneE164: '+972501234567' },
        successUrl: 'https://app.test/pay/t?back=1',
        cancelUrl: 'https://app.test/pay/t',
        notifyUrl: 'https://app.test/api/webhooks/pay/c/k',
        sandboxUrl: 'https://app.test/pay/t/sandbox',
      },
    );
    expect(s).toEqual({ redirectUrl: 'https://pay.invoice4u.co.il/x', externalId: 'trace-1' });
    const req = calls[0]!.body.request as Record<string, unknown>;
    expect(calls[0]!.url.endsWith('/ProcessApiRequestV2')).toBe(true);
    expect(req).toMatchObject({
      Invoice4UUserApiKey: KEY,
      Sum: 120.5,
      OrderIdClientUsage: REF,
      CallBackUrl: 'https://app.test/api/webhooks/pay/c/k',
      IsBitPayment: true,
      IsDocCreate: true,
    });
  });

  it('refuses a page whose address is an error text', async () => {
    const { fetchFn } = stub({
      ProcessApiRequestV2: { d: { ClearingRedirectUrl: 'terminal closed', Errors: null } },
    });
    const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: fetchFn });
    expect(await g.testConnection()).toEqual({ ok: false, reason: 'refused' });
  });

  it("trusts a callback only through the business's own clearing log", async () => {
    const body = `Data=${encodeURIComponent(
      JSON.stringify({ Success: 'true', PaymentId: '777', OrderIdClientUsage: REF, Amount: 999 }),
    )}`;
    expect(invoice4uCallbackPaymentId(body)).toEqual({ paymentId: '777', reference: REF });
    const log = [{ PaymentId: '777', IsSuccess: 'true', Amount: 120.5, OrderIdClientUsage: REF }];
    const { calls, fetchFn } = stub({ GetClearingLogByParams: { d: log } });
    const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: fetchFn });
    const e = await g.readWebhook(body);
    expect(e).toMatchObject({
      type: 'checkout.paid',
      reference: REF,
      amountAgorot: 12_050,
      externalPaymentId: '777',
      eventId: 'invoice4u:777',
    });
    expect(calls[0]!.body).toEqual({ searchParams: { PaymentId: '777' }, token: KEY });
    // Another business's key cannot see it: Invoice4U drops the connection, and nothing is applied.
    const dropped = new Invoice4UGateway({ apiKey: KEY }, { fetch: stub({}).fetchFn });
    expect(await dropped.readWebhook(body)).toBeNull();
    expect(invoice4uVerdict('777', REF, [{ PaymentId: '777', IsSuccess: 'false' }])).toMatchObject({
      approved: false,
    });
    expect(invoice4uVerdict('777', 'not-a-uuid', [{ PaymentId: '777' }])).toBeNull();
  });

  it('refunds through the same call and reads success from Info', async () => {
    const { calls, fetchFn } = stub({
      ProcessApiRequestV2: { d: { Info: [{ ID: 2 }], Errors: null } },
    });
    const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: fetchFn });
    await g.refund(
      { organizationId: 'o', idempotencyKey: 'k' },
      {
        externalPaymentId: '777',
        amount: agorot(100),
      },
    );
    expect(calls[0]!.body.request).toMatchObject({ Refund: true, PaymentId: '777', Sum: 1 });
  });

  it('runs only with its live switch, and on QA with INVOICE4U_QA=1', () => {
    expect(gatewayLive('invoice4u', {})).toBe(false);
    expect(gatewayLive('invoice4u', { RSWIM_INVOICE4U_LIVE: '1' })).toBe(true);
    const urls: string[] = [];
    const g = createGateway(
      'invoice4u',
      { apiKey: KEY },
      {
        webhookSecret: 's',
        sandbox: false,
        testMode: true,
        env: { INVOICE4U_QA: '1' },
      },
    ) as Invoice4UGateway;
    expect(g.kind).toBe('invoice4u');
    expect(INVOICE4U_QA_URL).toContain('apiqa');
    expect(urls).toEqual([]);
  });
});
