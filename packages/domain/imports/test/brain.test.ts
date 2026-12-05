/**
 * The smart import and the brain (stage 4) against a throwaway database, as the signed-in owner: the draft's guesses
 * become questions on her WhatsApp and the screen, her yes and no change the draft, saving closes what is left and the
 * brain proposes the follow-ups at her levels. All names and phones are invented.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IMPORT_KINDS_BY_VERTICAL } from '@rswim/contracts';
import { asUser, type Tx } from '@rswim/db';
import { createTestDatabase, type TestDatabase } from '@rswim/db/testing';
import {
  confirmCopilotAction,
  dismissCopilotAction,
  setApprovalPhone,
} from '@rswim/domain-copilot';
import { toDomainError, type ServiceContext } from '@rswim/domain-core';
import {
  askImportQuestions,
  closeImportQuestions,
  commitSmartImport,
  createSmartDraft,
  getSmartImport,
  importBrainActions,
  importNeeds,
  previewSmartImport,
  proposeImportFollowups,
  readSheetByRules,
  registerImportActions,
  type SmartSheet,
} from '../src';

let t: TestDatabase;
let ctx: ServiceContext;
let office: ServiceContext;

const q = async (text: string, params: unknown[] = []) => (await t.pool.query(text, params)).rows;
const as = <T>(who: ServiceContext, fn: (tx: Tx) => Promise<T>) =>
  asUser(t.db, { sub: who.userId as string, org_id: who.orgId }, fn);
const owner = <T>(fn: (tx: Tx) => Promise<T>) => as(ctx, fn);
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const de = toDomainError(e);
    if (de) return de.code;
    throw e;
  }
  return null;
};
const TEXTS = { balanceDescription: 'יתרה ממערכת קודמת' };

const sheet = (key: string, headers: string[], rows: string[][]): SmartSheet => {
  const r = readSheetByRules(IMPORT_KINDS_BY_VERTICAL.swim, headers, null);
  return {
    key,
    fileName: `${key}.csv`,
    sheetName: null,
    headers,
    rows,
    kind: r.kind,
    mapping: r.mapping,
    by: 'rules',
    why: null,
    matched: r.matched,
  };
};

/** A families list with groups, and a group's list with no phones whose parent names find the families. */
const SHEETS = () => [
  sheet(
    'parents',
    ['שם הילד', 'שם הורה', 'טלפון', 'קבוצה', 'אימייל'],
    [
      ['אורי נבון', 'דפנה נבון', '050-730-0001', "ג' 17:00 גבעת זאב אורי", ''],
      ['תמר שחם', 'גיל שחם', '050-730-0002', "ג' 17:00 גבעת זאב אורי", ''],
      // Only an email: the family comes in without a phone.
      ['נגה רוזן', 'עדי רוזן', '', '', 'rozen@example.test'],
    ],
  ),
  sheet(
    'list',
    ['שם הילד', 'שם הורה', 'טלפון'],
    [
      ['שחר נבון', 'נבון דפנה', ''],
      ['ים שחם', 'גיל שחם', ''],
    ],
  ),
];

beforeAll(async () => {
  t = await createTestDatabase();
  const [org] = await q(
    `insert into organizations (slug, name) values ('brain-import', 'בית ספר מוח וייבוא (דמו)') returning id`,
  );
  await q(`insert into org_settings (organization_id) values ($1)`, [org.id]);
  const [u] = await q(`insert into auth.users (email) values ('brain@example.test') returning id`);
  const [o] = await q(`insert into auth.users (email) values ('office@example.test') returning id`);
  await q(
    `insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'admin')`,
    [org.id, u.id, o.id],
  );
  ctx = { orgId: org.id, userId: u.id };
  office = { orgId: org.id, userId: o.id };
  // One place, and one instructor called אורי: "אורי" in a group's name is a guess worth asking about.
  await q(`insert into venues (organization_id, name, kind) values ($1, 'גבעת זאב', 'municipal')`, [
    org.id,
  ]);
  await q(
    `insert into staff_members (organization_id, first_name, last_name, employment_type)
     values ($1, 'אורי', 'לוי', 'employee')`,
    [org.id],
  );
  await owner((tx) => setApprovalPhone(tx, ctx, '050-999-0002'));
  registerImportActions(() => 'https://app.example.test/');
});
afterAll(async () => {
  await t.drop();
});

describe('the brain asks about an import', () => {
  let id = '';

  it('asks the owner each guess once, on her WhatsApp too', async () => {
    id = await owner((tx) => createSmartDraft(tx, ctx, { fileNames: ['a.csv'], sheets: SHEETS() }));
    expect(await owner((tx) => askImportQuestions(tx, ctx, id))).toBe(3);
    // Asking again asks nothing new.
    expect(await owner((tx) => askImportQuestions(tx, ctx, id))).toBe(0);
    const qs = await owner((tx) => importBrainActions(tx, id));
    expect(qs.map((a) => [a.kind, a.status, a.params.about, a.summary.code])).toEqual([
      ['import_question', 'proposed', 'join', 'copilot.summary.importJoin'],
      ['import_question', 'proposed', 'join', 'copilot.summary.importJoin'],
      ['import_question', 'proposed', 'staff', 'copilot.summary.importStaff'],
    ]);
    expect(qs[2]?.summary.params).toMatchObject({ word: 'אורי', staff: 'אורי לוי' });
    const sent = await q(
      `select body from messages where to_phone_e164 = '+972509990002' order by created_at`,
    );
    expect(sent).toHaveLength(3);
    expect(sent[0].body).toMatch(/^🤖 שאלה \(#\d+\): .*נבון.*\nהשיבו "כן \d+" או "לא \d+"\.$/s);
    const [{ source }] = await q(`select distinct source from copilot_actions`);
    expect(source).toBe('import');
  });

  it('keeps the guess on yes and undoes it on no', async () => {
    const [nevon, shaham, uri] = await owner((tx) => importBrainActions(tx, id));
    await owner((tx) => confirmCopilotAction(tx, ctx, nevon!.id));
    await owner((tx) => dismissCopilotAction(tx, ctx, shaham!.id));
    await owner((tx) => dismissCopilotAction(tx, ctx, uri!.id));
    const run = await owner((tx) => getSmartImport(tx, id));
    expect(run?.keepApart).toEqual([shaham!.params.key]);
    expect(run?.noStaff).toEqual([uri!.params.key]);
    const { plan, setup } = await owner((tx) => previewSmartImport(tx, id));
    expect(plan.merges.map((m) => m.into)).toEqual(['נבון']);
    expect(setup?.groups[0]).toMatchObject({ staffId: null, venueName: 'גבעת זאב' });
    // A yes on a question already answered is refused.
    expect(await code(owner((tx) => confirmCopilotAction(tx, ctx, nevon!.id)))).toBe(
      'copilot.errors.alreadyDecided',
    );
  });

  it('asks nothing for a member who is not the owner', async () => {
    const other = await as(office, (tx) =>
      createSmartDraft(tx, office, { fileNames: ['b.csv'], sheets: SHEETS() }),
    );
    expect(await as(office, (tx) => askImportQuestions(tx, office, other))).toBe(0);
    expect(await as(office, (tx) => importBrainActions(tx, other))).toEqual([]);
    await as(office, (tx) => closeImportQuestions(tx, other));
    expect(
      await as(office, (tx) => proposeImportFollowups(tx, office, { id: other, created: {} })),
    ).toBe(0);
  });

  it('closes what is left on saving, shows what is missing, and proposes the follow-ups', async () => {
    const draft = await owner((tx) =>
      createSmartDraft(tx, ctx, { fileNames: ['c.csv'], sheets: SHEETS() }),
    );
    await owner((tx) => askImportQuestions(tx, ctx, draft));
    await owner((tx) =>
      commitSmartImport(tx, ctx, { importId: draft, whatsappOptIn: true }, TEXTS),
    );
    await owner((tx) => closeImportQuestions(tx, draft));
    const after = await owner((tx) => importBrainActions(tx, draft));
    expect(after.map((a) => [a.status, a.errorCode])).toEqual([
      ['failed', 'imports.errors.questionClosed'],
      ['failed', 'imports.errors.questionClosed'],
      ['failed', 'imports.errors.questionClosed'],
    ]);
    // A late answer from WhatsApp is refused as decided.
    expect(await code(owner((tx) => dismissCopilotAction(tx, ctx, after[0]!.id)))).toBe(
      'copilot.errors.alreadyDecided',
    );

    const run = (await owner((tx) => getSmartImport(tx, draft)))!;
    const needs = await owner((tx) => importNeeds(tx, run.created));
    // רוזן has no phone; the group has no place to meet yet (no pool), so its children wait for a group.
    expect(needs.noPhone).toEqual({ count: 1, names: ['רוזן'] });
    expect(needs.noGroup.count).toBeGreaterThan(0);
    expect(needs.idleStaff.count).toBe(0);

    // No processor that takes standing orders: only the app's link is proposed, once.
    expect(await owner((tx) => proposeImportFollowups(tx, ctx, run))).toBe(1);
    expect(await owner((tx) => proposeImportFollowups(tx, ctx, run))).toBe(0);
    await q(
      `insert into payment_connections (organization_id, provider, methods, enc_credentials, enc_webhook_secret)
       values ($1, 'grow', '{card,standing_order}', '\\x00', '\\x00')`,
      [ctx.orgId],
    );
    expect(await owner((tx) => proposeImportFollowups(tx, ctx, run))).toBe(1);
    const next = (await owner((tx) => importBrainActions(tx, draft))).filter(
      (a) => a.kind === 'import_followup',
    );
    expect(next.map((a) => [a.params.what, a.status, a.summary.params.count])).toEqual([
      ['invite', 'proposed', 2],
      ['mandate', 'proposed', 3],
    ]);

    // The owner says yes: each family with a phone hears that the app is theirs.
    const invite = await owner((tx) => confirmCopilotAction(tx, ctx, next[0]!.id));
    expect(invite).toMatchObject({ status: 'confirmed', result: { sent: 2 } });
    const events = await q(
      `select payload from outbox where event_type = 'people.app_invited' order by created_at`,
    );
    expect(events).toHaveLength(2);
    expect(events[0].payload.url).toBe('https://app.example.test/start');
    const mandate = await owner((tx) => confirmCopilotAction(tx, ctx, next[1]!.id));
    expect(mandate).toMatchObject({ status: 'confirmed', result: { sent: 3 } });
    // Neither can be taken back.
    expect(await code(owner((tx) => confirmCopilotAction(tx, ctx, next[1]!.id)))).toBe(
      'copilot.errors.alreadyDecided',
    );
  });
});
