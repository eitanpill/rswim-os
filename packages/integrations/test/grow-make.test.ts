import { describe, expect, it } from 'vitest';
import { agorot } from '@rswim/money';
import {
  createGateway,
  gatewayLive,
  GatewayNotLiveError,
  GrowMakeGateway,
  invalidCredentialField,
  NOTIFY_QUERY_HEADER,
} from '../src';

const REF = '3f6c2b1e-8a4d-4c7e-9b2a-1d5e6f7a8b9c';
const HOOK = 'https://hook.eu2.make.com/abcdefghijklmnopqrstuvwx12345678';
const ctx = { organizationId: 'o', idempotencyKey: 'k' };

function stub(answer: () => Response) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return answer();
  }) as typeof fetch;
  return { calls, fetchFn };
}

const checkout = (over: Partial<Parameters<GrowMakeGateway['createCheckout']>[1]> = {}) => ({
  reference: REF,
  method: 'card' as const,
  amount: agorot(38_050),
  description: 'מנוי <ינואר>\nשחייה',
  customer: { name: 'דנה', phoneE164: '+972541234567', email: 'd@example.test' },
  successUrl: 'https://app.test/pay/t?back=1',
  cancelUrl: 'https://app.test/pay/t',
  notifyUrl: 'https://app.test/api/webhooks/pay/c/k',
  sandboxUrl: 'https://app.test/pay/t/sandbox',
  ...over,
});

const headersWith = (query: string) => {
  const h = new Headers({ 'content-type': 'application/x-www-form-urlencoded' });
  h.set(NOTIFY_QUERY_HEADER, query);
  return h;
};

/** Grow's payment-link callback as its docs show it (a form with `data[...]` fields). */
const paidBody = (over: Record<string, string> = {}) =>
  new URLSearchParams({
    status: '1',
    'data[status]': 'שולם',
    'data[statusCode]': '2',
    'data[transactionTypeId]': '1',
    'data[sum]': '380.5',
    'data[transactionId]': '421100',
    'data[transactionToken]': '29d52adf037112121ea99be5c3ce90b9',
    'data[paymentLinkProcessId]': '12128',
    'data[paymentLinkProcessToken]': 'e3cb3dfdaec0ba033705446cff1d0279',
    'data[fullName]': 'דנה',
    ...over,
  }).toString();

describe('Grow through Make', () => {
  it('accepts only a Make webhook address', () => {
    expect(invalidCredentialField('grow_make', { makeUrl: HOOK })).toBeNull();
    expect(invalidCredentialField('grow_make', { makeUrl: 'https://evil.test/x' })).toBe('makeUrl');
    expect(
      invalidCredentialField('grow_make', { makeUrl: 'http://hook.eu2.make.com/abcdefghijklmnop' }),
    ).toBe('makeUrl');
    expect(() => new GrowMakeGateway({ makeUrl: 'https://evil.test/x' })).toThrow();
  });

  it('asks the scenario for a link for the sum, with our reference in the notify address', async () => {
    const { calls, fetchFn } = stub(() =>
      Response.json({ url: 'https://pay.grow.link/abc-123', paymentLinkProcessId: '12128' }),
    );
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: fetchFn });
    const s = await g.createCheckout(ctx, checkout());
    expect(s).toEqual({
      redirectUrl: 'https://pay.grow.link/abc-123',
      externalId: 'grow_make:12128',
    });
    expect(calls).toHaveLength(1);
    const body = calls[0]!.body;
    expect(calls[0]!.url).toBe(HOOK);
    expect(body).toMatchObject({
      title: 'מנוי ינואר שחייה',
      sum: 380.5,
      phone: '0541234567',
      email: 'd@example.test',
      reference: REF,
      method: 'card',
      action: 'link',
      transactionTypes: [1, 13, 14],
      successUrl: 'https://app.test/pay/t?back=1',
    });
    expect(new URL(String(body.notifyUrl)).searchParams.get('ref')).toBe(REF);
    const invoice = new URL(String(body.invoiceNotifyUrl)).searchParams;
    expect([invoice.get('ref'), invoice.get('doc')]).toEqual([REF, 'invoice']);
  });

  it('keeps the invoice Grow issues on the payment, without asking Grow', async () => {
    const s = scenario({});
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: s.fetchFn });
    const e = await g.readWebhook(
      JSON.stringify([
        { transactionId: 421100, invoiceNumber: '10021', invoiceUrl: 'https://grow.test/i.pdf' },
      ]),
      headersWith(`ref=${REF}&doc=invoice`),
    );
    expect(e).toMatchObject({
      type: 'document.issued',
      reference: REF,
      externalPaymentId: '421100',
      document: { number: '10021', pdfUrl: 'https://grow.test/i.pdf' },
    });
    expect(s.calls).toHaveLength(0);
  });

  it('opens an empty page for a payer without a mobile, for Grow to ask', async () => {
    const { calls, fetchFn } = stub(() => Response.json({ url: 'https://pay.grow.link/x' }));
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: fetchFn });
    await g.createCheckout(
      ctx,
      checkout({ customer: { name: 'בדיקה 3', email: 'o@example.test' } }),
    );
    expect(calls[0]!.body).toMatchObject({ fullName: '', phone: '', email: '' });
  });

  it('refuses standing orders and nothing due before calling Make', async () => {
    const { calls, fetchFn } = stub(() => Response.json({ url: 'https://pay.grow.link/x' }));
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: fetchFn });
    await expect(g.createCheckout(ctx, checkout({ method: 'standing_order' }))).rejects.toThrow(
      /standing/,
    );
    await expect(g.createCheckout(ctx, checkout({ amount: agorot(0) }))).rejects.toThrow(/nothing/);
    expect(calls).toHaveLength(0);
  });

  it('names what went wrong on the Make side', async () => {
    const cases: [() => Response, string][] = [
      [() => new Response('Accepted', { status: 200 }), 'make_no_response'],
      [() => new Response('gone', { status: 410 }), 'make_hook_gone'],
      [() => new Response('Scenario failed to complete.', { status: 400 }), 'make_scenario_failed'],
      [() => Response.json({ url: 'https://evil.test/pay' }), 'make_no_link'],
      [() => Response.json({ error: 'refused' }), 'make_grow_refused'],
    ];
    for (const [answer, reason] of cases) {
      const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: stub(answer).fetchFn });
      expect(await g.testConnection()).toEqual({ ok: false, reason });
    }
    const down = new GrowMakeGateway(
      { makeUrl: HOOK },
      {
        fetch: (async () => {
          throw new Error('down');
        }) as typeof fetch,
      },
    );
    expect(await down.testConnection()).toEqual({ ok: false, reason: 'make_unreachable' });
    const ok = new GrowMakeGateway(
      { makeUrl: HOOK },
      { fetch: stub(() => Response.json({ url: 'https://pay.grow.link/t' })).fetchFn },
    );
    expect(await ok.testConnection()).toEqual({ ok: true });
  });

  /** Grow's answer for the link, as the verify arm passes it on. */
  const linkInfo = (
    tx: Record<string, unknown> = {},
    fields: unknown = { cField1: REF, cField2: 'card' },
  ) => ({
    status: '1',
    error: '',
    data: {
      paymentLinkProcessId: '12128',
      paymentLinkTransactions: [
        {
          processId: '39439281',
          customField: fields,
          transactions: [
            {
              transactionId: '421100',
              transactionToken: '29d52adf037112121ea99be5c3ce90b9',
              statusCode: '2',
              sum: '380.5',
              transactionTypeId: '1',
              fullName: 'דנה',
              payerPhone: '0541234567',
              asmachta: '0012345',
              ...tx,
            },
          ],
        },
      ],
    },
  });

  /** A scenario stub that answers each arm by the request's action. */
  function scenario(answers: Record<string, () => Response>) {
    const calls: Record<string, unknown>[] = [];
    const fetchFn = (async (_u: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push(body);
      const a = answers[String(body.action)];
      return a ? a() : new Response('Scenario failed to complete.', { status: 400 });
    }) as typeof fetch;
    return { calls, fetchFn };
  }

  it('settles only what Grow reports for the link, and acknowledges it', async () => {
    const s = scenario({
      verify: () => Response.json(linkInfo()),
      approve: () => Response.json({ status: '1', error: '' }),
    });
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: s.fetchFn });
    const e = await g.readWebhook(paidBody(), headersWith(`?ref=${REF}`));
    expect(e).toMatchObject({
      eventId: 'grow:421100',
      type: 'checkout.paid',
      reference: REF,
      method: 'card',
      amountAgorot: 38_050,
      externalPaymentId: '421100:29d52adf037112121ea99be5c3ce90b9',
    });
    expect(s.calls[0]).toEqual({
      action: 'verify',
      paymentLinkProcessId: '12128',
      paymentLinkProcessToken: 'e3cb3dfdaec0ba033705446cff1d0279',
    });
    expect(s.calls[1]).toMatchObject({
      action: 'approve',
      transactionId: '421100',
      transactionToken: '29d52adf037112121ea99be5c3ce90b9',
      asmachta: '0012345',
    });
  });

  it('reads Bit from the page, and custom fields given as a list', async () => {
    const s = scenario({
      verify: () =>
        Response.json(linkInfo({ transactionTypeId: '6' }, [{ cField1: REF }, { cField2: 'bit' }])),
      approve: () => new Response('Scenario failed to complete.', { status: 400 }),
    });
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: s.fetchFn });
    expect(await g.readWebhook(paidBody(), headersWith(`?ref=${REF}`))).toMatchObject({
      method: 'bit',
    });
  });

  it('refuses what Grow does not confirm', async () => {
    const cases: Record<string, unknown>[] = [
      linkInfo({ statusCode: '3' }),
      linkInfo({ sum: '1' }),
      linkInfo({ transactionId: '999' }),
      linkInfo({}, { cField1: '00000000-0000-4000-8000-000000000000' }),
      { status: '0', error: 'not found' },
    ];
    for (const answer of cases) {
      const s = scenario({ verify: () => Response.json(answer) });
      const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: s.fetchFn });
      expect(await g.readWebhook(paidBody(), headersWith(`?ref=${REF}`))).toBeNull();
      expect(s.calls.map((c) => c.action)).toEqual(['verify']);
    }
  });

  it('lets the callback be retried while Make does not answer', async () => {
    const s = scenario({});
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: s.fetchFn });
    await expect(g.readWebhook(paidBody(), headersWith(`?ref=${REF}`))).rejects.toThrow();
  });

  it('ignores callbacks without our reference, unpaid ones and mismatched custom fields', async () => {
    const s = scenario({ verify: () => Response.json(linkInfo()) });
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: s.fetchFn });
    expect(await g.readWebhook(paidBody(), headersWith(''))).toBeNull();
    expect(await g.readWebhook(paidBody(), headersWith('?ref=nope'))).toBeNull();
    expect(
      await g.readWebhook(paidBody({ 'data[statusCode]': '3' }), headersWith(`?ref=${REF}`)),
    ).toBeNull();
    expect(
      await g.readWebhook(
        paidBody({ 'data[customFields][cField1]': '00000000-0000-4000-8000-000000000000' }),
        headersWith(`?ref=${REF}`),
      ),
    ).toBeNull();
    expect(
      await g.readWebhook(paidBody({ 'data[transactionId]': 'x' }), headersWith(`?ref=${REF}`)),
    ).toBeNull();
    expect(
      await g.readWebhook(
        paidBody({ 'data[paymentLinkProcessToken]': '' }),
        headersWith(`?ref=${REF}`),
      ),
    ).toBeNull();
    expect(
      await g.readWebhook(paidBody({ 'data[sum]': '0' }), headersWith(`?ref=${REF}`)),
    ).toBeNull();
    expect(s.calls).toHaveLength(0);
  });

  it('refunds through the scenario, and says why Grow refused', async () => {
    const ok = scenario({
      refund: () => Response.json({ status: '1', error: '', data: { transactionId: '421200' } }),
    });
    const g = new GrowMakeGateway({ makeUrl: HOOK }, { fetch: ok.fetchFn });
    expect(
      await g.refund(ctx, {
        externalPaymentId: '421100:29d52adf037112121ea99be5c3ce90b9',
        amount: agorot(100),
      }),
    ).toEqual({ externalRefundId: '421200' });
    expect(ok.calls[0]).toEqual({
      action: 'refund',
      transactionId: '421100',
      transactionToken: '29d52adf037112121ea99be5c3ce90b9',
      sum: 1,
    });
    const no = scenario({
      refund: () => Response.json({ status: '0', error: '722 - העסקה בוטלה' }),
    });
    await expect(
      new GrowMakeGateway({ makeUrl: HOOK }, { fetch: no.fetchFn }).refund(ctx, {
        externalPaymentId: '421100:29d52adf037112121ea99be5c3ce90b9',
        amount: agorot(100),
      }),
    ).rejects.toThrow(/722/);
    await expect(g.refund(ctx, { externalPaymentId: 'x', amount: agorot(100) })).rejects.toThrow();
  });

  it('charges no saved card', async () => {
    const g = new GrowMakeGateway({ makeUrl: HOOK });
    expect(await g.chargeStandingOrder(ctx)).toMatchObject({
      status: 'failed',
      failureReason: 'grow_make_no_standing_orders',
    });
  });

  it('runs only with its live switch or in the owner test mode', () => {
    expect(gatewayLive('grow_make', {})).toBe(false);
    expect(gatewayLive('grow_make', { RSWIM_GROW_MAKE_LIVE: '1' })).toBe(true);
    const opts = { webhookSecret: 's', sandbox: false, env: {} };
    expect(() => createGateway('grow_make', { makeUrl: HOOK }, opts)).toThrow(GatewayNotLiveError);
    expect(
      createGateway('grow_make', { makeUrl: HOOK }, { ...opts, testMode: true }),
    ).toBeInstanceOf(GrowMakeGateway);
  });
});
