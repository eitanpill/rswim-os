/**
 * Digital forms and the regulations (brief §6.2): versioned texts, a family's acceptance with the hash of the exact
 * text, and which forms a household still owes.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  FORM_CHANNELS,
  FORM_KINDS,
  PER_STUDENT_FORMS,
  SignatureStrokes,
  requiredDate,
  requiredText,
  type FormKind,
} from '@rswim/contracts';
import { and, asc, desc, eq, isNotNull, isNull, lte, or, schema, sql, type Tx } from '@rswim/db';
import {
  DomainError,
  emit,
  formsKey,
  openJson,
  sealJson,
  type ServiceContext,
} from '@rswim/domain-core';
import { getHousehold } from '@rswim/domain-people';
import { resolvePolicyFor } from '@rswim/domain-settings';
import { enrollmentRulesFrom, formsDue, type FormDue } from '../policies';

const { formSubmissions, formTemplates } = schema;

export const FormTemplateInput = z.object({
  kind: z.enum(FORM_KINDS),
  title: requiredText(120),
  body: requiredText(20_000),
  /** One yes/no question per line. */
  questions: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((he, i) => ({ code: `q${i + 1}`, he })),
    ),
  effectiveFrom: requiredDate(),
});
export type FormTemplateInput = z.input<typeof FormTemplateInput>;

export type FormTemplateRow = typeof formTemplates.$inferSelect;

export async function listFormTemplates(tx: Tx): Promise<FormTemplateRow[]> {
  return tx
    .select()
    .from(formTemplates)
    .orderBy(asc(formTemplates.kind), desc(formTemplates.version));
}

export async function getFormTemplate(tx: Tx, id: string) {
  const [row] = await tx.select().from(formTemplates).where(eq(formTemplates.id, id));
  return row ?? null;
}

/** A new draft version of a form kind (the next number). */
export async function createFormVersion(
  tx: Tx,
  ctx: ServiceContext,
  raw: FormTemplateInput,
): Promise<string> {
  const input = FormTemplateInput.parse(raw);
  const r = await tx.execute<{ v: number }>(
    sql`select coalesce(max(version), 0)::int + 1 as v from form_templates where kind = ${input.kind}`,
  );
  const [row] = await tx
    .insert(formTemplates)
    .values({
      ...input,
      organizationId: ctx.orgId,
      version: (r.rows[0] as { v: number }).v,
      createdBy: ctx.userId,
    })
    .returning({ id: formTemplates.id });
  return (row as { id: string }).id;
}

/** Edits a draft; a published version is frozen (guard_form_template). */
export async function updateFormDraft(tx: Tx, id: string, raw: FormTemplateInput) {
  const input = FormTemplateInput.parse(raw);
  const rows = await tx
    .update(formTemplates)
    .set({
      title: input.title,
      body: input.body,
      questions: input.questions,
      effectiveFrom: input.effectiveFrom,
    })
    .where(and(eq(formTemplates.id, id), sql`${formTemplates.publishedAt} is null`))
    .returning({ id: formTemplates.id });
  if (rows.length === 0) throw new DomainError('settings.errors.versionLocked');
}

export async function publishFormVersion(tx: Tx, ctx: ServiceContext, id: string) {
  const rows = await tx
    .update(formTemplates)
    .set({ publishedAt: sql`now()` })
    .where(and(eq(formTemplates.id, id), sql`${formTemplates.publishedAt} is null`))
    .returning({ id: formTemplates.id, kind: formTemplates.kind, version: formTemplates.version });
  const row = rows[0];
  if (!row) throw new DomainError('settings.errors.versionLocked');
  await emit(tx, {
    organizationId: ctx.orgId,
    type: 'enrollment.form_published',
    payload: { formTemplateId: id, kind: row.kind, version: row.version },
    idempotencyKey: `enrollment.form_published:${id}`,
  });
}

/** The version of each kind in effect on a date: the latest published one that has started. */
export async function currentForms(tx: Tx, date: string): Promise<FormTemplateRow[]> {
  const rows = await tx
    .select()
    .from(formTemplates)
    .where(and(isNotNull(formTemplates.publishedAt), lte(formTemplates.effectiveFrom, date)))
    .orderBy(desc(formTemplates.effectiveFrom), desc(formTemplates.version));
  const byKind = new Map<string, FormTemplateRow>();
  for (const r of rows) if (!byKind.has(r.kind)) byKind.set(r.kind, r);
  return [...byKind.values()];
}

async function today(tx: Tx): Promise<string> {
  const r = await tx.execute<{ d: string }>(sql`select app.today()::text as d`);
  return (r.rows[0] as { d: string }).d;
}

/** What a household still has to accept, per the regulations in force today. */
export async function formsDueFor(
  tx: Tx,
  householdId: string,
): Promise<{ due: FormDue[]; current: FormTemplateRow[] }> {
  const date = await today(tx);
  const [household, current, resolved, submissions] = await Promise.all([
    getHousehold(tx, householdId),
    currentForms(tx, date),
    resolvePolicyFor(tx, { date }),
    tx
      .select({
        formTemplateId: formSubmissions.formTemplateId,
        studentId: formSubmissions.studentId,
        acceptedAt: formSubmissions.acceptedAt,
        kind: formTemplates.kind,
        version: formTemplates.version,
      })
      .from(formSubmissions)
      .innerJoin(formTemplates, eq(formTemplates.id, formSubmissions.formTemplateId))
      .where(eq(formSubmissions.householdId, householdId)),
  ]);
  if (!household) throw new DomainError('common.errors.notFound');
  const due = formsDue(
    {
      current: current.map((f) => ({ id: f.id, kind: f.kind as FormKind, version: f.version })),
      acceptances: submissions.map((s) => ({
        formTemplateId: s.formTemplateId,
        kind: s.kind as FormKind,
        version: s.version,
        studentId: s.studentId,
        acceptedOn: s.acceptedAt.toISOString().slice(0, 10),
      })),
      studentIds: household.students.map((s) => s.id),
      today: date,
    },
    enrollmentRulesFrom(resolved.rules),
  );
  return { due, current };
}

/**
 * The families who attend (a child with an active or booked-trial seat) and still owe a form, for the families list's
 * "missing forms" filter. One pass over the school: the same rule as a family's card (`formsDue`), read with three
 * queries instead of one family at a time.
 */
export async function householdsOwingForms(tx: Tx): Promise<string[]> {
  const date = await today(tx);
  const [current, resolved, kids, submissions] = await Promise.all([
    currentForms(tx, date),
    resolvePolicyFor(tx, { date }),
    tx.execute<{ id: string; household_id: string }>(
      sql`select st.id, st.household_id from students st
          where st.household_id in (
            select st2.household_id from enrollments e join students st2 on st2.id = e.student_id
            where e.status in ('trial_booked', 'active') and (e.ends_on is null or e.ends_on > app.today()))`,
    ),
    tx
      .select({
        householdId: formSubmissions.householdId,
        formTemplateId: formSubmissions.formTemplateId,
        studentId: formSubmissions.studentId,
        acceptedAt: formSubmissions.acceptedAt,
        kind: formTemplates.kind,
        version: formTemplates.version,
      })
      .from(formSubmissions)
      .innerJoin(formTemplates, eq(formTemplates.id, formSubmissions.formTemplateId)),
  ]);
  if (current.length === 0) return [];
  const rules = enrollmentRulesFrom(resolved.rules);
  const forms = current.map((f) => ({ id: f.id, kind: f.kind as FormKind, version: f.version }));
  const students = new Map<string, string[]>();
  for (const k of kids.rows)
    students.set(k.household_id, [...(students.get(k.household_id) ?? []), k.id]);
  const accepted = new Map<string, typeof submissions>();
  for (const a of submissions)
    accepted.set(a.householdId, [...(accepted.get(a.householdId) ?? []), a]);
  return [...students.entries()]
    .filter(
      ([householdId, studentIds]) =>
        formsDue(
          {
            current: forms,
            acceptances: (accepted.get(householdId) ?? []).map((a) => ({
              formTemplateId: a.formTemplateId,
              kind: a.kind as FormKind,
              version: a.version,
              studentId: a.studentId,
              acceptedOn: a.acceptedAt.toISOString().slice(0, 10),
            })),
            studentIds,
            today: date,
          },
          rules,
        ).length > 0,
    )
    .map(([householdId]) => householdId);
}

/** Forms a child still owes before taking a seat (the household's forms and the child's own). */
export async function formsDueForStudent(tx: Tx, householdId: string, studentId: string) {
  const { due } = await formsDueFor(tx, householdId);
  return due.filter((d) => d.studentId === null || d.studentId === studentId);
}

const blank = (v: unknown) => (v === '' || v === null ? undefined : v);

/** The pad posts its strokes as JSON text; anything that is not JSON fails as a missing signature. */
const strokesFrom = (v: unknown) => {
  const b = blank(v);
  if (typeof b !== 'string') return b;
  try {
    return JSON.parse(b) as unknown;
  } catch {
    return 'invalid';
  }
};

const SignerName = z
  .string({ error: 'enrollment.errors.signerName' })
  .trim()
  .min(2, 'enrollment.errors.signerName')
  .max(120, 'enrollment.errors.signerName');
const Signature = z
  .unknown()
  .refine((v) => Array.isArray(v), 'enrollment.errors.signatureMissing')
  .pipe(SignatureStrokes);

export const SubmissionInput = z.object({
  formTemplateId: z.uuid(),
  householdId: z.uuid(),
  studentId: z.preprocess((v) => (v === '' ? null : v), z.uuid().nullable()).default(null),
  guardianId: z.preprocess((v) => (v === '' ? null : v), z.uuid().nullable()).default(null),
  answers: z.record(z.string(), z.boolean()).default({}),
  channel: z.enum(FORM_CHANNELS).default('parent_portal'),
  /** The signer's full name and drawn signature: required from families (PortalSubmissionInput), optional for the
   * office, which may record a paper or phone acceptance, or let the parent sign on its tablet. */
  signerName: z.preprocess(blank, SignerName.optional()),
  signature: z.preprocess(strokesFrom, Signature.optional()),
});
export type SubmissionInput = z.input<typeof SubmissionInput>;

/** What a family posts from the portal: the same, always with the signer's name, a drawn signature and "I agree". */
export const PortalSubmissionInput = SubmissionInput.omit({
  channel: true,
  guardianId: true,
  signerName: true,
  signature: true,
}).extend({
  signerName: z.preprocess(blank, SignerName),
  signature: z.preprocess(strokesFrom, Signature),
  agree: z.literal('on', { error: 'enrollment.errors.mustAgree' }),
});

export const textHash = (body: string) => createHash('sha256').update(body, 'utf8').digest('hex');

/**
 * Records a family's acceptance of a published form version, with the hash of the text they saw. The office records
 * phone or paper acceptances on the family's behalf; families accept in the portal.
 */
export async function submitForm(
  tx: Tx,
  ctx: ServiceContext,
  raw: SubmissionInput,
): Promise<string> {
  const input = SubmissionInput.parse(raw);
  const form = await getFormTemplate(tx, input.formTemplateId);
  if (!form?.publishedAt) throw new DomainError('enrollment.errors.formNotPublished');
  const perStudent = PER_STUDENT_FORMS.includes(form.kind as FormKind);
  const household = await getHousehold(tx, input.householdId);
  if (!household) throw new DomainError('common.errors.notFound');
  if (perStudent && !household.students.some((s) => s.id === input.studentId)) {
    throw new DomainError('enrollment.errors.studentRequired');
  }
  const questions = form.questions as { code: string }[];
  if (questions.some((q) => input.answers[q.code] === undefined)) {
    throw new DomainError('enrollment.errors.answerAll');
  }
  // A drawing always comes with the name of whoever drew it.
  if (input.signature && !input.signerName) throw new DomainError('enrollment.errors.signerName');
  // The answers are stored sealed under the school's forms key; without RSWIM_MASTER_KEY they wait for the nightly
  // job (sealOpenSubmissions) in the clear.
  const submissionId = crypto.randomUUID();
  const key = await formsKey(tx, ctx.orgId, { create: true });
  const [row] = await tx
    .insert(formSubmissions)
    .values({
      id: submissionId,
      organizationId: ctx.orgId,
      formTemplateId: form.id,
      householdId: input.householdId,
      studentId: perStudent ? input.studentId : null,
      guardianId: input.guardianId,
      answers: input.answers,
      encAnswers: key ? sealJson(key, input.answers, answersAt(submissionId)) : null,
      signerName: input.signerName ?? null,
      signature: input.signature ?? null,
      encSignature:
        key && input.signature ? sealJson(key, input.signature, signatureAt(submissionId)) : null,
      textHash: textHash(form.body),
      channel: input.channel,
      recordedBy: ctx.userId,
    })
    .returning({ id: formSubmissions.id });
  const id = (row as { id: string }).id;
  await emit(tx, {
    organizationId: ctx.orgId,
    type: 'enrollment.form_accepted',
    payload: {
      submissionId: id,
      formTemplateId: form.id,
      kind: form.kind,
      version: form.version,
      householdId: input.householdId,
      studentId: perStudent ? input.studentId : null,
      signed: Boolean(input.signature),
      // A "yes" to a health question is a limitation the office should look at.
      flagged: Object.values(input.answers).some(Boolean),
    },
    idempotencyKey: `enrollment.form_accepted:${id}`,
  });
  return id;
}

const answersAt = (rowId: string) => ({
  table: 'form_submissions',
  column: 'enc_answers',
  rowId,
});
const signatureAt = (rowId: string) => ({
  table: 'form_submissions',
  column: 'enc_signature',
  rowId,
});

type Strokes = number[][][];

/** A household's signed forms, newest first, with the answers opened. */
export async function submissionsOfHousehold(tx: Tx, orgId: string, householdId: string) {
  const found = await tx
    .select({
      id: formSubmissions.id,
      formTemplateId: formSubmissions.formTemplateId,
      studentId: formSubmissions.studentId,
      acceptedAt: formSubmissions.acceptedAt,
      channel: formSubmissions.channel,
      answers: formSubmissions.answers,
      encAnswers: formSubmissions.encAnswers,
      signerName: formSubmissions.signerName,
      signed: sql<boolean>`(${formSubmissions.signature} is not null or ${formSubmissions.encSignature} is not null)`,
      kind: formTemplates.kind,
      version: formTemplates.version,
      title: formTemplates.title,
    })
    .from(formSubmissions)
    .innerJoin(formTemplates, eq(formTemplates.id, formSubmissions.formTemplateId))
    .where(eq(formSubmissions.householdId, householdId))
    .orderBy(desc(formSubmissions.acceptedAt));
  const key = found.some((f) => f.encAnswers) ? await formsKey(tx, orgId) : null;
  return found.map(({ encAnswers, ...f }) => ({
    ...f,
    answers:
      encAnswers && key
        ? openJson<Record<string, boolean>>(key, encAnswers, answersAt(f.id))
        : (f.answers as Record<string, boolean>),
  }));
}

/**
 * One signed form as it was signed: the exact text and questions of the version, the answers, who signed, the drawn
 * signature and the text's hash, with the answers and the drawing opened. Row security decides who may read it (the
 * family and the office); null when it is not theirs or does not exist.
 */
export async function signedCopy(tx: Tx, orgId: string, submissionId: string) {
  const [row] = await tx
    .select({
      id: formSubmissions.id,
      householdId: formSubmissions.householdId,
      studentId: formSubmissions.studentId,
      acceptedAt: formSubmissions.acceptedAt,
      channel: formSubmissions.channel,
      answers: formSubmissions.answers,
      encAnswers: formSubmissions.encAnswers,
      signerName: formSubmissions.signerName,
      signature: formSubmissions.signature,
      encSignature: formSubmissions.encSignature,
      textHash: formSubmissions.textHash,
      kind: formTemplates.kind,
      version: formTemplates.version,
      title: formTemplates.title,
      body: formTemplates.body,
      questions: formTemplates.questions,
    })
    .from(formSubmissions)
    .innerJoin(formTemplates, eq(formTemplates.id, formSubmissions.formTemplateId))
    .where(eq(formSubmissions.id, submissionId));
  if (!row) return null;
  const { encAnswers, encSignature, ...rest } = row;
  const key = encAnswers || encSignature ? await formsKey(tx, orgId) : null;
  return {
    ...rest,
    questions: rest.questions as { code: string; he: string }[],
    answers:
      encAnswers && key
        ? openJson<Record<string, boolean>>(key, encAnswers, answersAt(row.id))
        : (rest.answers as Record<string, boolean>),
    signature:
      encSignature && key
        ? openJson<Strokes>(key, encSignature, signatureAt(row.id))
        : ((rest.signature as Strokes | null) ?? null),
    /** The text still hashes to what was signed (a published version is frozen, so this is a check, not a fix). */
    textIntact: textHash(rest.body) === rest.textHash,
  };
}

/**
 * Seals the answers of submissions stored before sealing existed (or while the master key was missing), as the
 * school's worker. Returns how many it sealed; 0 when the key is not available.
 */
export async function sealOpenSubmissions(tx: Tx, orgId: string, limit = 500): Promise<number> {
  const open = await tx
    .select({
      id: formSubmissions.id,
      answers: formSubmissions.answers,
      encAnswers: formSubmissions.encAnswers,
      signature: formSubmissions.signature,
    })
    .from(formSubmissions)
    .where(
      or(
        isNull(formSubmissions.encAnswers),
        and(isNotNull(formSubmissions.signature), isNull(formSubmissions.encSignature)),
      ),
    )
    .limit(limit);
  if (open.length === 0) return 0;
  const key = await formsKey(tx, orgId, { create: true });
  if (!key) return 0;
  for (const r of open) {
    await tx
      .update(formSubmissions)
      .set({
        ...(r.encAnswers ? {} : { encAnswers: sealJson(key, r.answers, answersAt(r.id)) }),
        ...(r.signature ? { encSignature: sealJson(key, r.signature, signatureAt(r.id)) } : {}),
      })
      .where(eq(formSubmissions.id, r.id));
  }
  return open.length;
}

/**
 * WhatsApp track W6: families with a lesson tomorrow who still owe forms get a reminder with the signing page, at
 * most once a week (the event's key carries the week). Returns how many families were reminded.
 */
export async function queueFormsReminders(
  tx: Tx,
  ctx: ServiceContext,
  publicUrl: string,
  /** The lesson day the reminder is for; tomorrow by default. */
  lessonDay?: string,
): Promise<number> {
  const day = lessonDay ? sql`${lessonDay}::date` : sql`app.today() + 1`;
  const due = (
    await tx.execute<{ id: string; week: string }>(
      sql`select distinct st.household_id id,
                 (${day} - 1 - extract(dow from ${day} - 1)::int)::text week
          from enrollments e
          join students st on st.id = e.student_id
          join sessions s on s.class_template_id = e.class_template_id and s.date = ${day}
            and s.status = 'scheduled' and e.starts_on <= s.date and (e.ends_on is null or e.ends_on > s.date)
          where e.status in ('trial_booked', 'active')`,
    )
  ).rows;
  const url = `${publicUrl.replace(/\/+$/, '')}/parent/documents`;
  let reminded = 0;
  for (const h of due) {
    const { due: owed, current } = await formsDueFor(tx, h.id);
    if (owed.length === 0) continue;
    const titles = [
      ...new Set(owed.map((d) => current.find((f) => f.id === d.formTemplateId)?.title ?? d.kind)),
    ];
    await emit(tx, {
      organizationId: ctx.orgId,
      type: 'enrollment.forms_reminder',
      payload: { householdId: h.id, forms: titles.join(', '), url },
      idempotencyKey: `enrollment.forms_reminder:${h.id}:${h.week}`,
    });
    reminded += 1;
  }
  return reminded;
}
