/**
 * The smart import and the business brain (stage 4). While the draft waits, what the plan guessed without being sure
 * goes to the owner as questions (`import_question`), on the review screen and on her WhatsApp ("כן 12" / "לא 12"); a
 * yes keeps the guess, a no undoes it in the draft. Once saved, the brain lists what is still missing and proposes the
 * follow-ups (`import_followup`: the app's link, a new standing order) at the level she set for them. Everything goes
 * through the brain's journal (`copilot_actions`), which is the owner's alone: other members see the draft as before.
 */
import { sql, type Tx } from '@rswim/db';
import { offersStandingOrders } from '@rswim/domain-billing';
import {
  actionsAbout,
  closeProposals,
  isAgentOwner,
  registerActionHandler,
  takeAction,
  type ModuleActionRow,
} from '@rswim/domain-copilot';
import { DomainError, emit, type ServiceContext } from '@rswim/domain-core';
import { followups, importQuestions, needsFrom, type ImportNeeds } from './brain-policies';
import { importMandates, requestMandates, type ImportCreated } from './services';
import { getSmartImport, previewSmartImport, type SmartRun } from './smart';

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

const KINDS = ['import_question', 'import_followup'] as const;

/** Every question and follow-up of one import, oldest first (the review screen and the saved import show them). */
export async function importBrainActions(tx: Tx, importId: string): Promise<ModuleActionRow[]> {
  if (!(await isAgentOwner(tx))) return [];
  return actionsAbout(tx, KINDS, { importId });
}

/**
 * Asks the owner what the draft guessed (once per guess: a question already asked, answered or not, is not asked
 * again). Nothing happens for another member, or when the owner turned the brain's questions off.
 */
export async function askImportQuestions(
  tx: Tx,
  ctx: ServiceContext,
  importId: string,
): Promise<number> {
  if (!(await isAgentOwner(tx))) return 0;
  const { run, plan, setup } = await previewSmartImport(tx, importId);
  const asked = new Set(
    (await actionsAbout(tx, ['import_question'], { importId })).map(
      (a) => `${String(a.params.about)}:${String(a.params.key)}`,
    ),
  );
  let n = 0;
  for (const q of importQuestions(plan, setup, run.sheets, new Set(run.keepApart))) {
    if (asked.has(`${q.about}:${q.key}`)) continue;
    try {
      await takeAction(tx, ctx, {
        source: 'import',
        requestId: null,
        kind: 'import_question',
        params: { importId, about: q.about, key: q.key },
        summary: q.summary,
        amountAgorot: null,
      });
      n++;
    } catch (e) {
      // Questions are off on the brain's page: the review screen still shows every guess.
      if (e instanceof DomainError) return n;
      throw e;
    }
  }
  return n;
}

/** The questions nobody answered once the draft is saved or dropped: closed, the guess stood. */
export async function closeImportQuestions(tx: Tx, importId: string) {
  if (!(await isAgentOwner(tx))) return;
  const open = (await actionsAbout(tx, ['import_question'], { importId })).filter(
    (a) => a.status === 'proposed',
  );
  await closeProposals(
    tx,
    open.map((a) => a.id),
    'imports.errors.questionClosed',
  );
}

/** Records the owner's answer in the draft: no adds the guess to what she undid, yes takes it out again. */
async function answer(tx: Tx, importId: string, about: string, key: string, yes: boolean) {
  const run = await getSmartImport(tx, importId);
  if (!run || run.status !== 'draft') throw new DomainError('imports.errors.notDraft');
  const field = about === 'join' ? 'keepApart' : 'noStaff';
  const set = new Set(about === 'join' ? run.keepApart : run.noStaff);
  if (yes) set.delete(key);
  else set.add(key);
  await tx.execute(
    sql`update import_runs set source = source || ${JSON.stringify({ [field]: [...set] })}::jsonb
        where id = ${run.id}`,
  );
}

// ─── After saving ───────────────────────────────────────────────────────────

const ids = (list: readonly string[] | undefined) => JSON.stringify(list ?? []);
const idSet = (list: readonly string[] | undefined) =>
  sql`(select jsonb_array_elements_text(${ids(list)}::jsonb)::uuid)`;

/** What a saved import still lacks: families without a phone, children without a group, team without groups. */
export async function importNeeds(tx: Tx, created: ImportCreated): Promise<ImportNeeds> {
  const names = async (q: ReturnType<typeof sql>) =>
    (await rows<{ name: string }>(tx, q)).map((r) => r.name);
  return needsFrom({
    noPhone: await names(
      sql`select h.display_name as name from households h
          where h.id in ${idSet(created.households)}
            and not exists (select 1 from guardians g where g.household_id = h.id and g.phone_e164 is not null)
          order by 1`,
    ),
    noGroup: await names(
      sql`select s.first_name || ' ' || s.last_name as name from students s
          where s.id in ${idSet([...(created.students ?? []), ...(created.linkedStudents ?? [])])}
            and not exists (select 1 from enrollments e where e.student_id = s.id
                              and e.status not in ('completed', 'cancelled')
                              and (e.ends_on is null or e.ends_on > app.today()))
          order by 1`,
    ),
    idleStaff: await names(
      sql`select m.first_name || ' ' || m.last_name as name from staff_members m
          where m.id in ${idSet(created.staff)}
            and not exists (select 1 from class_templates t where t.lead_staff_id = m.id
                              and (t.effective_to is null or t.effective_to > app.today()))
          order by 1`,
    ),
  });
}

/** The families an import brought in that have a phone to send the app's link to. */
async function withPhone(tx: Tx, created: ImportCreated) {
  return rows<{ householdId: string }>(
    tx,
    sql`select h.id "householdId" from households h
        where h.id in ${idSet(created.households)}
          and exists (select 1 from guardians g where g.household_id = h.id and g.phone_e164 is not null)
        order by h.display_name`,
  );
}

/**
 * Proposes the follow-ups of a saved import through the brain (once each): the app's link to the families with a
 * phone, and a new standing order to those without one, when the processor takes them. Returns how many it proposed.
 */
export async function proposeImportFollowups(
  tx: Tx,
  ctx: ServiceContext,
  run: Pick<SmartRun, 'id' | 'created'>,
): Promise<number> {
  if (!(await isAgentOwner(tx)) || !run.created.households?.length) return 0;
  const done = new Set(
    (await actionsAbout(tx, ['import_followup'], { importId: run.id })).map((a) =>
      String(a.params.what),
    ),
  );
  const list = followups({
    withPhone: (await withPhone(tx, run.created)).length,
    unsigned: (await importMandates(tx, run.id)).filter((m) => m.state === 'none').length,
    standingOrders: await offersStandingOrders(tx),
  });
  let n = 0;
  for (const f of list) {
    if (done.has(f.what)) continue;
    try {
      await takeAction(tx, ctx, {
        source: 'import',
        requestId: null,
        kind: 'import_followup',
        params: { importId: run.id, what: f.what },
        summary: {
          code:
            f.what === 'invite' ? 'copilot.summary.importInvite' : 'copilot.summary.importMandate',
          params: { count: f.count },
        },
        amountAgorot: null,
      });
      n++;
    } catch (e) {
      if (e instanceof DomainError) return n;
      throw e;
    }
  }
  return n;
}

/** Tells each family the import brought in (with a phone) that the app is theirs: sign in with that phone. */
export async function sendAppInvites(
  tx: Tx,
  ctx: ServiceContext,
  input: { importId: string; publicUrl: string },
): Promise<number> {
  const run = await getSmartImport(tx, input.importId);
  if (!run || run.status !== 'succeeded') throw new DomainError('imports.errors.notSaved');
  const url = `${input.publicUrl.replace(/\/$/, '')}/start`;
  const list = await withPhone(tx, run.created);
  for (const f of list) {
    await emit(tx, {
      organizationId: ctx.orgId,
      type: 'people.app_invited',
      payload: { householdId: f.householdId, url },
      idempotencyKey: `people.app_invited:${run.id}:${f.householdId}`,
    });
  }
  return list.length;
}

/**
 * Where the brain's approvals run (the worker, the web app's brain and import screens): the import's questions and
 * follow-ups. `texts.mandate` names the standing order on the processor's page.
 */
export function registerImportActions(
  publicUrl: () => string | Promise<string>,
  texts: { mandate: string } = { mandate: 'הוראת קבע' },
): void {
  registerActionHandler('import_question', {
    execute: async (tx, _ctx, p) => {
      await answer(tx, p.importId, p.about, p.key, true);
      return { answer: 'yes' };
    },
    dismissed: async (tx, _ctx, p) => {
      // A no on a draft that was saved since changes nothing: the guess already stood.
      const run = await getSmartImport(tx, p.importId);
      if (run?.status === 'draft') await answer(tx, p.importId, p.about, p.key, false);
    },
    undo: () => Promise.reject(new DomainError('copilot.errors.notUndoable')),
  });
  registerActionHandler('import_followup', {
    execute: async (tx, ctx, p) => {
      const url = await publicUrl();
      const sent =
        p.what === 'invite'
          ? await sendAppInvites(tx, ctx, { importId: p.importId, publicUrl: url })
          : await requestMandates(tx, ctx, {
              importId: p.importId,
              publicUrl: url,
              description: texts.mandate,
            });
      return { sent };
    },
    undo: () => Promise.reject(new DomainError('copilot.errors.notUndoable')),
  });
}
