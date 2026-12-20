/**
 * The one-button WhatsApp connection (Meta's Embedded Signup), against a real database with RLS and Meta's fake:
 * 1. the owner's finished signup saves the number as connected through the platform's app, gives it a sealed PIN
 *    (none for a number that stays on the WhatsApp Business phone app), starts the bot in "suggests only" and asks
 *    the worker to finish; only the owner can do it;
 * 2. the worker subscribes the platform's app (no address of its own), registers the number with that PIN, checks it
 *    and marks it set up, or keeps Meta's refusal for the owner;
 * 3. the platform app's one webhook hands each number's part to the school that connected it, and nobody else's.
 * Every phone, token and secret is fake.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, sql } from '@rswim/db';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { createDataKey, DomainError, type ServiceContext } from '@rswim/domain-core';
import { FakeWhatsAppAdmin } from '@rswim/integrations';
import {
  botSetup,
  connectWhatsAppBySignup,
  historyChats,
  ingestPlatformPart,
  loadWhatsApp,
  orgOfPhoneNumber,
  runWhatsAppOnboard,
  setBotMode,
  splitByNumber,
  WHATSAPP_HISTORY_ARRIVED,
  WHATSAPP_ONBOARD_REQUESTED,
  whatsappConnection,
} from '../src';

let t: TestDatabase;
let ctx: ServiceContext;
let officeId: string;
const SECRET = 'b'.repeat(32);
const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const system = <T>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(t.db, ctx.orgId, fn);
const asOwner = <T>(fn: Parameters<typeof asUser<T>>[2]) =>
  asUser(t.db, { sub: ctx.userId as string, org_id: ctx.orgId }, fn);
const asOffice = <T>(fn: Parameters<typeof asUser<T>>[2]) =>
  asUser(t.db, { sub: officeId, org_id: ctx.orgId }, fn);
const signup = (coexistence = false, phoneNumberId = '3000001') =>
  asOwner((tx) =>
    connectWhatsAppBySignup(
      tx,
      ctx,
      { phoneNumberId, businessAccountId: '4000001', coexistence },
      { accessToken: 'fake-business-token-0123456789', appSecret: SECRET },
    ),
  );
const loaded = async () => {
  const l = await system((tx) => loadWhatsApp(tx, ctx.orgId));
  if (!l) throw new Error('no connection');
  return l;
};

beforeAll(async () => {
  t = await createTestDatabase();
  const master = Buffer.alloc(32, 9);
  process.env.RSWIM_MASTER_KEY = master.toString('base64');
  const [org] = await q(
    `insert into organizations (slug, name) values ('button', 'בית ספר בלחיצה (דמו)') returning id`,
  );
  await q(`insert into org_settings (organization_id) values ($1)`, [org.id]);
  await q(`insert into org_keys (organization_id, wrapped_dek) values ($1, $2)`, [
    org.id,
    createDataKey(master, org.id).wrapped,
  ]);
  const [u] = await q(`insert into auth.users (email) values ('owner@button.test') returning id`);
  const [o] = await q(`insert into auth.users (email) values ('office@button.test') returning id`);
  await q(
    `insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'admin')`,
    [org.id, u.id, o.id],
  );
  ctx = { orgId: org.id, userId: u.id };
  officeId = o.id;
});
afterAll(async () => {
  await t.drop();
});

describe('connecting with the button', () => {
  it('is the owner’s alone', async () => {
    await expect(
      asOffice((tx) =>
        connectWhatsAppBySignup(
          tx,
          { orgId: ctx.orgId, userId: officeId },
          { phoneNumberId: '3000001', businessAccountId: '4000001' },
          { accessToken: 'fake-business-token-0123456789', appSecret: SECRET },
        ),
      ),
    ).rejects.toBeInstanceOf(DomainError);
    expect(await q(`select id from whatsapp_connections`)).toEqual([]);
  });

  it('saves the number through the platform app, seals a PIN, starts the bot as suggestions and asks the worker', async () => {
    const { id } = await signup();
    const l = await loaded();
    expect(l).toMatchObject({
      connectionId: id,
      source: 'signup',
      coexistence: false,
      accessToken: 'fake-business-token-0123456789',
      appSecret: SECRET,
    });
    expect(l.pin).toMatch(/^\d{6}$/);
    const [raw] = await q(
      `select enc_pin is not null sealed, onboarded_at from whatsapp_connections`,
    );
    expect(raw).toEqual({ sealed: true, onboarded_at: null });
    expect(
      await q(`select payload from outbox where event_type = $1`, [WHATSAPP_ONBOARD_REQUESTED]),
    ).toEqual([{ payload: { connectionId: id } }]);
    const bot = await asOwner((tx) => botSetup(tx));
    expect(bot).toMatchObject({ saved: true, mode: 'suggest', channel: 'meta' });
    expect(bot.rules.suggestOnly).toBe(true);
    expect(await asOffice((tx) => whatsappConnection(tx))).toMatchObject({
      source: 'signup',
      displayPhone: '',
      onboardedAt: null,
    });
  });
});

describe('the worker finishing the setup', () => {
  it('subscribes the platform app, registers the number with its PIN, checks it and marks it set up', async () => {
    const l = await loaded();
    const meta = new FakeWhatsAppAdmin({ phoneNumberId: '3000001', businessAccountId: '4000001' });
    expect(await system((tx) => runWhatsAppOnboard(tx, l, meta, 'https://app.example.test'))).toBe(
      'ok',
    );
    // Subscribed twice (the setup and its check), never with an address of its own.
    expect(meta.appSubscriptions).toBe(2);
    expect(meta.subscriptions).toEqual([]);
    expect(meta.registrations).toEqual([l.pin]);
    const view = await asOwner((tx) => whatsappConnection(tx));
    expect(view).toMatchObject({ verifiedName: 'Demo Business', checkError: null });
    expect(view?.onboardedAt).toBeInstanceOf(Date);
    expect(view?.subscribedAt).toBeInstanceOf(Date);
  });

  it("keeps Meta's refusal for the owner and does not mark the number set up", async () => {
    await signup();
    const l = await loaded();
    const meta = new FakeWhatsAppAdmin({ phoneNumberId: '3000001', businessAccountId: '40000000' });
    expect(await system((tx) => runWhatsAppOnboard(tx, l, meta, 'https://app.example.test'))).toBe(
      'failed',
    );
    const view = await asOwner((tx) => whatsappConnection(tx));
    expect(view?.checkError).toContain('Invalid parameter');
    expect(view?.onboardedAt).toBeNull();
  });

  it('never registers a number that stays on the WhatsApp Business phone app', async () => {
    await signup(true);
    const l = await loaded();
    expect(l).toMatchObject({ coexistence: true, pin: null });
    const meta = new FakeWhatsAppAdmin({ phoneNumberId: '3000001', businessAccountId: '4000001' });
    expect(await system((tx) => runWhatsAppOnboard(tx, l, meta, 'https://app.example.test'))).toBe(
      'ok',
    );
    expect(meta.registrations).toEqual([]);
    expect(meta.appSubscriptions).toBe(2);
  });
});

describe("the platform app's one webhook", () => {
  const body = (phoneNumberId: string, id: string) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '4000001',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phoneNumberId },
              messages: [
                {
                  id,
                  from: '972525550123',
                  timestamp: String(Math.floor(Date.UTC(2026, 11, 14, 7) / 1000)),
                  type: 'text',
                  text: { body: 'שלום, יש מקום בקבוצת מתחילים?' },
                },
              ],
            },
          },
        ],
      },
    ],
  });

  it("hands each number's part to the school that connected it", async () => {
    const parts = splitByNumber({
      ...body('3000001', 'wamid.a'),
      entry: [...body('3000001', 'wamid.a').entry, ...body('9999999', 'wamid.b').entry],
    });
    expect([...parts.keys()]).toEqual(['3000001', '9999999']);
    expect(await orgOfPhoneNumber(t.db, '3000001')).toBe(ctx.orgId);
    expect(await orgOfPhoneNumber(t.db, '9999999')).toBeNull();
    expect(await orgOfPhoneNumber(t.db, 'nope')).toBeNull();
    const part = parts.get('3000001');
    if (!part) throw new Error('no part');
    expect(await ingestPlatformPart(t.db, ctx.orgId, '3000001', part)).toMatchObject({
      inbound: 1,
      duplicates: 0,
      receipts: 0,
    });
    expect(await ingestPlatformPart(t.db, ctx.orgId, '3000001', part)).toMatchObject({
      duplicates: 1,
    });
    // Another number's part never lands in this school.
    expect(await ingestPlatformPart(t.db, ctx.orgId, '9999999', parts.get('9999999')!)).toBe(
      'not_connected',
    );
    expect(await q(`select provider, body from inbound_messages`)).toEqual([
      { provider: 'meta', body: 'שלום, יש מקום בקבוצת מתחילים?' },
    ]);
  });

  it('is not the route of a number connected by hand', async () => {
    await q(`update whatsapp_connections set source = 'manual'`);
    expect(await orgOfPhoneNumber(t.db, '3000001')).toBeNull();
    await q(`update whatsapp_connections set source = 'signup'`);
  });
});

describe('what the phone app hands over (coexistence)', () => {
  const AT = String(Math.floor(Date.UTC(2026, 9, 1, 9) / 1000));
  const change = (field: string, value: Record<string, unknown>) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '4000001',
        changes: [{ field, value: { metadata: { phone_number_id: '3000001' }, ...value } }],
      },
    ],
  });
  const ingest = async (body: unknown) => {
    const part = splitByNumber(body).get('3000001');
    if (!part) throw new Error('no part');
    return ingestPlatformPart(t.db, ctx.orgId, '3000001', part);
  };

  it("keeps the chats apart from the inbox, never a personal contact's, and counts them", async () => {
    await q(
      `insert into personal_contacts (organization_id, phone_e164, name) values ($1, '+972525550999', 'אמא')`,
      [ctx.orgId],
    );
    const before = await q(`select count(*)::int n from inbound_messages`);
    const out = await ingest(
      change('history', {
        history: [
          {
            threads: [
              {
                id: '972525550123',
                messages: [
                  {
                    id: 'old1',
                    from: '972525550123',
                    timestamp: AT,
                    type: 'text',
                    text: { body: 'כמה עולה מנוי?' },
                  },
                  {
                    id: 'old2',
                    from: '972599990000',
                    to: '972525550123',
                    timestamp: AT,
                    type: 'text',
                    text: { body: '350 לחודש' },
                  },
                ],
              },
              {
                id: '972525550999',
                messages: [
                  {
                    id: 'mom',
                    from: '972525550999',
                    timestamp: AT,
                    type: 'text',
                    text: { body: 'מה שלומך' },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect(out).toMatchObject({ app: { history: 2, echoes: 0, contacts: 0 } });
    expect(
      await q(`select phone_e164, from_business, body from whatsapp_history order by external_id`),
    ).toEqual([
      { phone_e164: '+972525550123', from_business: false, body: 'כמה עולה מנוי?' },
      { phone_e164: '+972525550123', from_business: true, body: '350 לחודש' },
    ]);
    // Nothing reached the inbox, so no bot answers an old message.
    expect(await q(`select count(*)::int n from inbound_messages`)).toEqual(before);
    expect(
      await q(`select count(*)::int n from outbox where event_type = 'comms.inbound_received'`),
    ).toEqual([{ n: 1 }]);
    // The office does not read them; the owner does.
    expect(
      await asOffice((tx) => tx.execute(sql`select count(*)::int n from whatsapp_history`)),
    ).toMatchObject({ rows: [{ n: 0 }] });
    expect(
      await asOwner((tx) => tx.execute(sql`select count(*)::int n from whatsapp_history`)),
    ).toMatchObject({ rows: [{ n: 2 }] });
    expect(
      await ingest(change('history', { history: [{ errors: [{ code: 2593109 }] }] })),
    ).toMatchObject({ app: { history: 0 } });
    const [row] = await q(`select app_sync from whatsapp_connections`);
    expect(row.app_sync).toMatchObject({ historyLines: 2, historyDeclined: true });
    // The chats that arrived wake the WhatsApp scan, which reads them back by chat, oldest first.
    expect(
      await q(`select payload->>'lines' as lines from outbox where event_type = $1`, [
        WHATSAPP_HISTORY_ARRIVED,
      ]),
    ).toEqual([{ lines: '2' }]);
    const chats = await system((tx) => historyChats(tx, { max: 10, perChat: 1 }));
    expect(chats).toEqual([
      {
        phone: '+972525550123',
        name: '',
        messages: [{ fromBusiness: true, text: '350 לחודש', at: expect.any(Date) }],
      },
    ]);
    expect(
      (
        await system((tx) => historyChats(tx, { max: 10, perChat: 5, phones: ['+972525550123'] }))
      )[0]?.messages.map((m) => m.text),
    ).toEqual(['כמה עולה מנוי?', '350 לחודש']);
    expect(await system((tx) => historyChats(tx, { max: 10, perChat: 5, phones: [] }))).toEqual([]);
  });

  it('keeps the app contacts, and marks a removed one', async () => {
    await ingest(
      change('smb_app_state_sync', {
        state_sync: [
          {
            type: 'contact',
            action: 'add',
            contact: { phone_number: '972525550123', full_name: 'דנה' },
          },
          {
            type: 'contact',
            action: 'add',
            contact: { phone_number: '972525550124', full_name: 'יוסי' },
          },
        ],
      }),
    );
    await ingest(
      change('smb_app_state_sync', {
        state_sync: [
          { type: 'contact', action: 'remove', contact: { phone_number: '972525550124' } },
        ],
      }),
    );
    expect(
      await q(
        `select phone_e164, full_name, removed from whatsapp_app_contacts order by phone_e164`,
      ),
    ).toEqual([
      { phone_e164: '+972525550123', full_name: 'דנה', removed: false },
      { phone_e164: '+972525550124', full_name: 'יוסי', removed: true },
    ]);
    const [row] = await q(`select app_sync from whatsapp_connections`);
    expect(row.app_sync.contacts).toBe(3);
  });

  it('puts what the owner wrote from the phone on the conversation, and the bot steps back only when it answers alone', async () => {
    const echo = (id: string, to: string) =>
      change('smb_message_echoes', {
        message_echoes: [
          {
            id,
            from: '972599990000',
            to,
            timestamp: AT,
            type: 'text',
            text: { body: 'אני עונה מהטלפון' },
          },
        ],
      });
    expect(await ingest(echo('echo1', '972525550123'))).toMatchObject({ app: { echoes: 1 } });
    expect(await ingest(echo('echo1', '972525550123'))).toMatchObject({ app: { echoes: 0 } });
    // Suggests only (the button's start): no hold.
    expect(await q(`select count(*)::int n from chat_holds`)).toEqual([{ n: 0 }]);
    await asOwner((tx) => setBotMode(tx, ctx, { mode: 'live' }));
    await ingest(echo('echo2', '972525550123'));
    await ingest(echo('echo3', '972525550999'));
    expect(await q(`select phone_e164 from chat_holds`)).toEqual([{ phone_e164: '+972525550123' }]);
    expect(
      await q(
        `select body, status, source_event_type from messages where source_event_type = 'meta.echo'`,
      ),
    ).toHaveLength(2);
  });
});
