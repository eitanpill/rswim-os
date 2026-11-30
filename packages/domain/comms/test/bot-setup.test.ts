/**
 * The bot in one place (bot settings screen), against a real database with RLS:
 * 1. without saved settings the policy decides, as before; the owner's switch then wins;
 * 2. "suggests only" holds a bot's words as a suggestion on any route (no GHL here), and "answers alone" lets them go;
 * 3. new customers are answered only after the owner went over her personal contacts;
 * 4. only the owner changes the settings, and the rest of the office reads them.
 * Every phone is fake.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import type { ServiceContext } from '@rswim/domain-core';
import {
  botSetup,
  commsRules,
  enqueueMessage,
  markPersonalReviewed,
  setBotAudience,
  setBotMode,
} from '../src';

let t: TestDatabase;
let ctx: ServiceContext;
let adminId: string;
let guardianId: string;
let householdId: string;
const PHONE = '+972501112233';
const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const asOwner = <T>(fn: Parameters<typeof asUser<T>>[2]) =>
  asUser(t.db, { sub: ctx.userId as string, org_id: ctx.orgId }, fn);
const asAdmin = <T>(fn: Parameters<typeof asUser<T>>[2]) =>
  asUser(t.db, { sub: adminId, org_id: ctx.orgId }, fn);

beforeAll(async () => {
  t = await createTestDatabase();
  const [org] = await q(
    `insert into organizations (slug, name) values ('bot', 'בית ספר בוט (דמו)') returning id`,
  );
  await q(`insert into org_settings (organization_id) values ($1)`, [org.id]);
  // The policy says the bot answers families (the switch before this screen).
  await q(
    `insert into policy_sets (organization_id, scope_type, effective_from, rules)
     values ($1, 'org', '2020-01-01', '{"comms": {"bot_enabled": true}}')`,
    [org.id],
  );
  const [u] = await q(`insert into auth.users (email) values ('owner@bot.test') returning id`);
  await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')`, [
    org.id,
    u.id,
  ]);
  const [a] = await q(`insert into auth.users (email) values ('office@bot.test') returning id`);
  await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, 'admin')`, [
    org.id,
    a.id,
  ]);
  adminId = a.id;
  ctx = { orgId: org.id, userId: u.id };
  const [hh] = await q(
    `insert into households (organization_id, display_name) values ($1, 'לוי (דמו)') returning id`,
    [org.id],
  );
  householdId = hh.id;
  const [g] = await q(
    `insert into guardians (organization_id, household_id, first_name, last_name, phone_e164, whatsapp_opt_in)
     values ($1, $2, 'רוני', 'לוי', $3, true) returning id`,
    [org.id, hh.id, PHONE],
  );
  guardianId = g.id;
});
afterAll(async () => {
  await t.drop();
});

const botAnswer = (key: string) =>
  asOwner((tx) =>
    enqueueMessage(tx, ctx, {
      guardian: {
        id: guardianId,
        householdId,
        firstName: 'רוני',
        phoneE164: PHONE,
        whatsappOptIn: true,
        locale: 'he',
      },
      templateKey: 'free_text',
      vars: { text: 'השיעור ביום שלישי ב-17:00' },
      idempotencyKey: `bot:${key}`,
    }),
  );

describe('the bot settings', () => {
  it('follows the policy until the owner saves, then her switch decides', async () => {
    const before = await asOwner((tx) => botSetup(tx));
    expect(before).toMatchObject({
      saved: false,
      mode: 'live',
      families: true,
      leads: false,
      channel: 'none',
    });
    await asOwner((tx) => setBotMode(tx, ctx, { mode: 'suggest' }));
    const after = await asOwner((tx) => botSetup(tx));
    expect(after).toMatchObject({ saved: true, mode: 'suggest', families: true, leads: false });
    expect(after.rules).toEqual({
      botEnabled: true,
      leadBotEnabled: false,
      suggestOnly: true,
      mode: 'suggest',
    });
  });

  it("holds a bot's words as a suggestion, and lets them go once it answers alone", async () => {
    const held = await botAnswer('1');
    expect(held.status).toBe('suggested');
    expect((await asOwner((tx) => botSetup(tx))).suggestionsWaiting).toBe(1);
    await asOwner((tx) => setBotMode(tx, ctx, { mode: 'live' }));
    const sent = await botAnswer('2');
    expect(sent.status).not.toBe('suggested');
  });

  it('switching off silences every bot', async () => {
    await asOwner((tx) => setBotMode(tx, ctx, { mode: 'off' }));
    const rules = await asOwner((tx) => commsRules(tx));
    expect(rules).toMatchObject({ botEnabled: false, leadBotEnabled: false, botMode: 'off' });
    // Turning it back on keeps whom it answered.
    await asOwner((tx) => setBotMode(tx, ctx, { mode: 'suggest' }));
    expect((await asOwner((tx) => commsRules(tx))).botEnabled).toBe(true);
  });

  it('answers new customers only after the personal contacts were checked', async () => {
    await expect(
      asOwner((tx) => setBotAudience(tx, ctx, { families: 'on', leads: 'on' })),
    ).rejects.toThrow('botSetup.errors.personalFirst');
    await asOwner((tx) => markPersonalReviewed(tx, ctx));
    await asOwner((tx) => setBotAudience(tx, ctx, { families: 'on', leads: 'on' }));
    const v = await asOwner((tx) => botSetup(tx));
    expect(v.personalReviewedAt).toBeInstanceOf(Date);
    expect(v.rules).toMatchObject({ botEnabled: true, leadBotEnabled: true });
  });

  it('lets only the owner change it; the office reads it', async () => {
    expect((await asAdmin((tx) => commsRules(tx))).botMode).toBe('suggest');
    await expect(asAdmin((tx) => setBotMode(tx, ctx, { mode: 'live' }))).rejects.toThrow(
      'botSetup.errors.ownerOnly',
    );
    const [row] = await q(`select mode from bot_settings`);
    expect(row.mode).toBe('suggest');
  });
});
