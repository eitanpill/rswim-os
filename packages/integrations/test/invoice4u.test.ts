import { describe, expect, it } from 'vitest';
import { agorot } from '@rswim/money';
import {
  createGateway,
  gatewayLive,
  INVOICE4U_QA_URL,
  Invoice4UGateway,
  invoice4uCallbackPaymentId,
  invoice4uVerdict,
  parseInvoice4UMandate,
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

  describe('standing orders', () => {
    const cardSaved = (extra: Record<string, unknown>) =>
      `Data=${encodeURIComponent(
        JSON.stringify({
          Success: 'True',
          TokenCaptureOnly: 'True',
          TokenCaptureAndCharge: 'False',
          OrderIdClientUsage: REF,
          CustomerId: '88231',
          CardSuffix: '4580',
          PaymentId: '0',
          ...extra,
        }),
      )}`;

    it('saves the card alone when nothing is owed, and with the charge when something is', async () => {
      const { calls, fetchFn } = stub({ ProcessApiRequestV2: page });
      const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: fetchFn });
      const req = {
        reference: REF,
        method: 'standing_order' as const,
        amount: agorot(0),
        description: 'הוראת קבע',
        customer: { name: 'דנה', phoneE164: '+972501234567' },
        successUrl: 'https://app.test/pay/t?back=1',
        cancelUrl: 'https://app.test/pay/t',
        notifyUrl: 'https://app.test/api/webhooks/pay/c/k',
        sandboxUrl: 'https://app.test/pay/t/sandbox',
      };
      await g.createCheckout({ organizationId: 'o', idempotencyKey: 'k' }, req);
      const only = calls[0]!.body.request as Record<string, unknown>;
      expect(only).toMatchObject({
        AddToken: true,
        IsAutoCreateCustomer: true,
        OrderIdClientUsage: REF,
      });
      expect(only).not.toHaveProperty('Sum');
      expect(only).not.toHaveProperty('AddTokenAndCharge');
      await g.createCheckout(
        { organizationId: 'o', idempotencyKey: 'k2' },
        { ...req, amount: agorot(35_000) },
      );
      expect(calls[1]!.body.request).toMatchObject({ AddTokenAndCharge: true, Sum: 350 });
      expect(calls[1]!.body.request).not.toHaveProperty('AddToken');
      // A card or Bit payment with nothing to charge is still refused.
      await expect(
        g.createCheckout({ organizationId: 'o', idempotencyKey: 'k3' }, { ...req, method: 'card' }),
      ).rejects.toThrow(/nothing to charge/);
    });

    it("trusts a saved card only when Invoice4U's customer record has one", async () => {
      const { calls, fetchFn } = stub({
        GetCustomerById: { d: { ID: 88231, HasToken: true, CreditCardNumber: '****4580' } },
      });
      const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: fetchFn });
      expect(await g.readWebhook(cardSaved({}))).toMatchObject({
        type: 'checkout.paid',
        reference: REF,
        method: 'standing_order',
        amountAgorot: 0,
        mandate: { mandateId: 'i4u:88231', cardLast4: '4580' },
      });
      expect(calls[0]!.body).toEqual({ custId: 88231, token: KEY });
      // No card on the customer, or a key that cannot see it: nothing is applied.
      const bare = stub({ GetCustomerById: { d: { ID: 88231, HasToken: false } } });
      expect(
        await new Invoice4UGateway({ apiKey: KEY }, { fetch: bare.fetchFn }).readWebhook(
          cardSaved({}),
        ),
      ).toBeNull();
      expect(
        await new Invoice4UGateway({ apiKey: KEY }, { fetch: stub({}).fetchFn }).readWebhook(
          cardSaved({}),
        ),
      ).toBeNull();
      // A failed capture only fails the checkout.
      expect(await g.readWebhook(cardSaved({ Success: 'False' }))).toMatchObject({
        type: 'checkout.failed',
        failureReason: 'invoice4u_card_not_saved',
      });
    });

    it('reads a card saved with a charge from the clearing log too', async () => {
      const log = [{ PaymentId: '901', IsSuccess: true, Amount: 350, IsToken: true }];
      const { fetchFn } = stub({
        GetCustomerById: { d: { ID: 88231, HasToken: true } },
        GetClearingLogByParams: { d: log },
      });
      const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: fetchFn });
      const body = cardSaved({
        TokenCaptureOnly: 'False',
        TokenCaptureAndCharge: 'True',
        PaymentId: '901',
      });
      expect(await g.readWebhook(body)).toMatchObject({
        type: 'checkout.paid',
        method: 'standing_order',
        amountAgorot: 35_000,
        externalPaymentId: '901',
        mandate: { mandateId: 'i4u:88231', cardLast4: '4580' },
      });
    });

    it('charges the saved card by customer, and never resends an unanswered charge', async () => {
      const ok = stub({
        ProcessApiRequestV2: {
          d: {
            ClearingRedirectUrl: 'token-clearance-success',
            OpenInfo: [
              { Key: 'PaymentId', Value: '555' },
              { Key: 'TokenClearanceStatus', Value: 'success' },
            ],
            Errors: null,
          },
        },
      });
      const ctx = { organizationId: 'o', idempotencyKey: 'so-1' };
      const req = { mandateId: 'i4u:88231', amount: agorot(35_000), description: 'מנוי' };
      const g = new Invoice4UGateway({ apiKey: KEY }, { fetch: ok.fetchFn });
      expect(await g.chargeStandingOrder(ctx, req)).toEqual({
        externalPaymentId: '555',
        status: 'succeeded',
      });
      expect(ok.calls[0]!.body.request).toMatchObject({
        ChargeWithToken: true,
        CustomerId: 88231,
        Sum: 350,
      });
      const declined = stub({
        ProcessApiRequestV2: {
          d: {
            ClearingRedirectUrl: 'token-clearance-failed',
            OpenInfo: [{ Key: 'TokenClearanceStatus', Value: 'failed' }],
            Errors: null,
          },
        },
      });
      expect(
        await new Invoice4UGateway(
          { apiKey: KEY },
          { fetch: declined.fetchFn },
        ).chargeStandingOrder(ctx, req),
      ).toMatchObject({ status: 'failed', failureReason: 'invoice4u_declined' });
      const noCard = stub({
        ProcessApiRequestV2: { d: { Errors: [{ Error: 'ApiTokenDoesntExistForThatCustomer' }] } },
      });
      expect(
        await new Invoice4UGateway({ apiKey: KEY }, { fetch: noCard.fetchFn }).chargeStandingOrder(
          ctx,
          req,
        ),
      ).toMatchObject({
        status: 'failed',
        failureReason: 'invoice4u_ApiTokenDoesntExistForThatCustomer',
      });
      const dropped = stub({});
      expect(
        await new Invoice4UGateway({ apiKey: KEY }, { fetch: dropped.fetchFn }).chargeStandingOrder(
          ctx,
          req,
        ),
      ).toMatchObject({ status: 'pending', failureReason: 'invoice4u_unconfirmed' });
      expect(dropped.calls).toHaveLength(1);
      expect(await g.chargeStandingOrder(ctx, { ...req, mandateId: 'payplus:x' })).toMatchObject({
        status: 'failed',
        failureReason: 'bad_mandate',
      });
      expect(parseInvoice4UMandate('i4u:12')).toBe('12');
    });
  });
});
