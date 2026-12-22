/**
 * Arbox's open leads onto the leads board (one-click import, stage 3): new phones become leads with source Arbox,
 * a phone already on file is left alone, and asking again adds nothing. Fake people only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@rswim/db/service';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import { FAKE_ARBOX_DATA } from '@rswim/integrations';
import { bringArboxLeads } from '../src/arbox-leads';

let t: TestDatabase;
let orgId: string;
let ownerId: string;

beforeAll(async () => {
  t = await createTestDatabase();
  const q = async (text: string, params: unknown[] = []) =>
    (await t.pool.query(text, params)).rows[0];
  orgId = (
    await q(
      `insert into organizations (slug, name) values ('arbox-leads', 'ארגון בדיקה') returning id`,
    )
  ).id;
  await q(`insert into org_settings (organization_id) values ($1)`, [orgId]);
  ownerId = (await q(`insert into auth.users (email) values ('owner@example.test') returning id`))
    .id;
  await q(`insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')`, [
    orgId,
    ownerId,
  ]);
  // A family already has one of the Arbox leads' phones.
  const household = (
    await q(
      `insert into households (organization_id, display_name) values ($1, 'גולן') returning id`,
      [orgId],
    )
  ).id;
  await q(
    `insert into guardians (organization_id, household_id, first_name, last_name, phone_e164)
     values ($1, $2, 'עומר', 'גולן', '+972500000402')`,
    [orgId, household],
  );
});
afterAll(async () => {
  await t.drop();
});

const run = <T>(fn: Parameters<typeof withOrg<T>>[2]) =>
  withOrg(t.db, orgId, fn, { actorId: ownerId });

describe('Arbox leads', () => {
  const rows = [...(FAKE_ARBOX_DATA['/v3/leads'] ?? []), { first_name: 'בלי טלפון' }];

  it('adds the new phones as Arbox leads with their stage, and leaves the family alone', async () => {
    const result = await run((tx) => bringArboxLeads(tx, { orgId, userId: ownerId }, rows));
    expect(result).toEqual({ added: 2, known: 1, skipped: 1 });
    const leads = (
      await t.pool.query(
        `select name, phone_e164, source, stage, note from leads where organization_id = $1 order by phone_e164`,
        [orgId],
      )
    ).rows;
    expect(leads).toEqual([
      {
        name: 'שירה אברהם',
        phone_e164: '+972500000401',
        source: 'arbox',
        stage: 'new',
        note: 'מ-Arbox · מקור: פייסבוק · סטטוס: חדש',
      },
      expect.objectContaining({ phone_e164: '+972500000403', stage: 'talking', source: 'arbox' }),
    ]);
  });

  it('adds nothing when asked again', async () => {
    expect(await run((tx) => bringArboxLeads(tx, { orgId, userId: ownerId }, rows))).toEqual({
      added: 0,
      known: 3,
      skipped: 1,
    });
  });
});
