import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { FORM_CHANNELS, STUDENT_RELATION_TYPES } from '@rswim/contracts';
import { formsDueFor, submissionsOfHousehold } from '@rswim/domain-enrollment';
import { getHousehold } from '@rswim/domain-people';
import { listPrograms } from '@rswim/domain-settings';
import { listStaff } from '@rswim/domain-staff';
import { Avatar, Badge, Card, CardTitle, EmptyState, PageHeader } from '@rswim/ui';
import { ActionButton, ActionForm, SelectField, SubmitButton } from '@/components/form';
import { FormsDue } from '@/components/forms-due';
import { dateTimeIL } from '@/lib/attendance';
import { withSession } from '@/lib/db';
import { enumLabel, enumOptions } from '@/lib/options';
import { money as moneyFormat } from '@/lib/billing';
import { recordAcceptanceAction } from '../../forms/actions';
import { sendDebtLinkAction } from '../../money/actions';
import {
  addGuardianAction,
  addStudentAction,
  relateStudentsAction,
  unrelateStudentsAction,
  updateGuardianAction,
  updateHouseholdAction,
  updateStudentAction,
} from '../actions';
import { GuardianFields, HouseholdFields, StudentFields } from '../fields';
import { FamilyMoney, loadFamilyMoney } from './money';
import { icons } from '@/components/icons';

/** Age in years and months on the server's today, for the student card. */
function age(dob: string | null): { years: number; months: number } | null {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number) as [number, number, number];
  const now = new Date();
  let months = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m);
  if (now.getDate() < d) months -= 1;
  return { years: Math.floor(months / 12), months: months % 12 };
}

export default async function FamilyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await withSession(async (tx) => {
    const family = await getHousehold(tx, id);
    if (!family) return null;
    const [programs, staff, forms, accepted, money] = await Promise.all([
      listPrograms(tx),
      listStaff(tx),
      formsDueFor(tx, id),
      submissionsOfHousehold(tx, family.household.organizationId, id),
      loadFamilyMoney(
        tx,
        id,
        family.students.map((s) => s.id),
      ),
    ]);
    return { family, programs, staff, forms, accepted, money };
  });
  if (!data) notFound();
  const { family, programs, staff, forms, accepted, money } = data;
  const { household, guardians, students, relations } = family;
  const t = await getTranslations('families');
  const tc = await getTranslations('common');
  const label = await enumLabel();
  const levels = programs.flatMap((p) =>
    p.levels.map((l) => ({ value: l.id, label: `${p.nameHe}: ${l.nameHe}`, name: l.nameHe })),
  );
  const staffOptions = staff
    .filter((s) => s.status === 'active')
    .map((s) => ({ value: s.id, label: `${s.firstName} ${s.lastName}` }));
  const studentName = (sid: string) =>
    students.find((s) => s.id === sid)?.firstName ?? t('otherFamily');
  const studentOptions = students.map((s) => ({ value: s.id, label: s.firstName }));
  const fmt = await moneyFormat();
  // The person the office calls first: the billing contact, else the first parent with a phone.
  const contact =
    guardians.find((g) => g.isBillingContact && g.phoneE164) ?? guardians.find((g) => g.phoneE164);
  const digits = contact?.phoneE164?.replace(/\D/g, '') ?? '';
  const chargedAlone = money.mandates.some((m) => m.status === 'active');
  const relation = (r: string) =>
    t.has(`guardian.relations.${r.toLowerCase()}`) ? t(`guardian.relations.${r.toLowerCase()}`) : r;
  const ageText = (a: { years: number; months: number }) =>
    a.years === 0
      ? t('student.ageMonths', { months: a.months })
      : a.months === 0
        ? t('student.ageYears', { years: a.years })
        : t('student.age', a);

  return (
    <>
      <PageHeader icon={icons.families} title={household.displayName} />
      <div className="flex flex-col gap-4">
        <Card data-testid="family-quick" className="glow-tile">
          <div className="flex items-center gap-3">
            <Avatar name={household.displayName} size="lg" />
            <div className="min-w-0">
              <p className="text-sm text-ink-muted">
                {t('children', { names: students.map((s) => s.firstName).join(', ') })}
              </p>
              {contact ? (
                <p className="font-semibold">
                  {t('quick.contact', { name: `${contact.firstName} ${contact.lastName}`.trim() })}
                </p>
              ) : null}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {digits ? (
              <>
                <Link
                  href={`/admin/messages/chats/${digits}`}
                  className="glow-button inline-flex min-h-11 items-center rounded-xl px-5 text-sm font-bold"
                  data-testid="family-whatsapp"
                >
                  {t('quick.whatsapp')}
                </Link>
                <a
                  href={`tel:${contact?.phoneE164 ?? ''}`}
                  className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-semibold"
                  data-testid="family-call"
                >
                  {t('quick.call')}
                </a>
              </>
            ) : (
              <p className="text-sm text-ink-muted">{t('quick.noPhone')}</p>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <span
              className={
                money.balance > 0
                  ? 'text-xl font-extrabold text-danger-ink'
                  : 'text-lg font-bold text-ok-ink'
              }
            >
              {money.balance > 0
                ? t('quick.owes', { amount: fmt(money.balance) })
                : t('quick.settled')}
            </span>
            {money.balance > 0 && !chargedAlone ? (
              <ActionButton
                action={sendDebtLinkAction}
                fields={{ householdId: household.id }}
                showSuccess
                size="sm"
                data-testid="family-collect"
              >
                {t('quick.collect')}
              </ActionButton>
            ) : null}
          </div>
        </Card>
        <Card>
          <CardTitle>{t('guardians')}</CardTitle>
          <ul className="flex flex-col gap-2">
            {guardians.map((g) => (
              <li
                key={g.id}
                className="rounded-2xl border border-line/70 bg-surface/50 p-3"
                data-testid="guardian-row"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {g.firstName} {g.lastName}
                      {g.relation ? (
                        <span className="text-ink-muted"> · {relation(g.relation)}</span>
                      ) : null}
                    </p>
                    <p className="text-sm text-ink-muted" dir="ltr">
                      {[g.phoneE164, g.email].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    {g.isBillingContact ? <Badge>{t('guardian.billingBadge')}</Badge> : null}
                    <Badge tone={g.ghlContactId ? 'ok' : 'neutral'}>
                      {g.ghlContactId ? t('guardian.inCrm') : t('guardian.notInCrm')}
                    </Badge>
                  </div>
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm text-brand-ink">{tc('edit')}</summary>
                  <ActionForm
                    action={updateGuardianAction.bind(null, household.id, g.id)}
                    className="mt-2"
                  >
                    <GuardianFields g={g} />
                    <div>
                      <SubmitButton>{tc('save')}</SubmitButton>
                    </div>
                  </ActionForm>
                </details>
              </li>
            ))}
          </ul>
          <details className="mt-3">
            <summary className="min-h-tap cursor-pointer text-brand-ink">
              {t('guardian.add')}
            </summary>
            <ActionForm
              action={addGuardianAction.bind(null, household.id)}
              resetOnSuccess
              className="mt-2"
            >
              <GuardianFields />
              <div>
                <SubmitButton>{t('guardian.add')}</SubmitButton>
              </div>
            </ActionForm>
          </details>
        </Card>

        <Card>
          <CardTitle>{t('students')}</CardTitle>
          {students.length === 0 ? <EmptyState title={t('noStudents')} /> : null}
          <ul className="flex flex-col gap-2">
            {students.map((s) => {
              const a = age(s.dob);
              const flags = [
                s.waterFear && t('student.waterFear'),
                s.requiresFemaleInstructor && t('student.femaleInstructor'),
                !s.photoConsent && t('student.noPhotos'),
              ].filter(Boolean) as string[];
              return (
                <li
                  key={s.id}
                  className="lift rounded-2xl border border-line/70 bg-surface/50 p-3"
                  data-testid="student-row"
                >
                  <div className="flex items-center gap-3">
                    <Avatar name={s.firstName} />
                    <div className="min-w-0">
                      <p className="font-bold">
                        {s.firstName} {s.lastName}
                        {a ? (
                          <span className="font-normal text-ink-muted"> · {ageText(a)}</span>
                        ) : null}
                      </p>
                      <p className="text-sm text-ink-muted">
                        {[levels.find((l) => l.value === s.levelId)?.name, s.school, s.grade]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                  {flags.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {flags.map((f) => (
                        <Badge key={f} tone="warn">
                          {f}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm text-brand-ink">
                      {tc('edit')}
                    </summary>
                    <ActionForm
                      action={updateStudentAction.bind(null, household.id, s.id)}
                      className="mt-2"
                    >
                      <StudentFields s={s} levels={levels} staff={staffOptions} />
                      <div>
                        <SubmitButton>{tc('save')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </details>
                </li>
              );
            })}
          </ul>
          <details className="mt-3">
            <summary className="min-h-tap cursor-pointer text-brand-ink">
              {t('student.add')}
            </summary>
            <ActionForm
              action={addStudentAction.bind(null, household.id)}
              resetOnSuccess
              className="mt-2"
            >
              <StudentFields levels={levels} staff={staffOptions} s={undefined} />
              <div>
                <SubmitButton>{t('student.add')}</SubmitButton>
              </div>
            </ActionForm>
          </details>
        </Card>

        {students.length > 1 || relations.length ? (
          <Card>
            <CardTitle>{t('relations.title')}</CardTitle>
            <p className="mb-2 text-sm text-ink-muted">{t('relations.hint')}</p>
            <ul className="mb-3 flex flex-col gap-2">
              {relations.map((r) => (
                <li
                  key={`${r.studentId}-${r.relatedStudentId}-${r.type}`}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-line/70 bg-surface/50 p-3"
                >
                  <p>
                    {studentName(r.studentId)} · {studentName(r.relatedStudentId)} ·{' '}
                    {label('relationType', r.type)}
                  </p>
                  <ActionButton
                    action={unrelateStudentsAction.bind(null, household.id)}
                    fields={{ a: r.studentId, b: r.relatedStudentId, type: r.type }}
                    variant="ghost"
                  >
                    {tc('delete')}
                  </ActionButton>
                </li>
              ))}
            </ul>
            {students.length > 1 ? (
              <ActionForm action={relateStudentsAction.bind(null, household.id)} resetOnSuccess>
                <div className="grid grid-cols-3 gap-3">
                  <SelectField name="a" label={t('relations.a')} options={studentOptions} />
                  <SelectField
                    name="b"
                    label={t('relations.b')}
                    options={studentOptions}
                    defaultValue={studentOptions[1]?.value}
                  />
                  <SelectField
                    name="type"
                    label={t('relations.type')}
                    options={await enumOptions('relationType', STUDENT_RELATION_TYPES)}
                  />
                </div>
                <div>
                  <SubmitButton>{t('relations.add')}</SubmitButton>
                </div>
              </ActionForm>
            ) : null}
          </Card>
        ) : null}

        <FamilyMoney householdId={household.id} students={students} data={money} />

        <Card data-testid="family-forms">
          <CardTitle>{t('forms.title')}</CardTitle>
          {forms.due.length === 0 ? (
            <p className="mb-2 text-sm text-ok-ink">{t('forms.allDone')}</p>
          ) : (
            <FormsDue
              due={forms.due}
              current={forms.current}
              householdId={household.id}
              studentName={(sid) => students.find((s) => s.id === sid)?.firstName ?? ''}
              action={recordAcceptanceAction}
              channels={(await enumOptions('formChannel', FORM_CHANNELS)).filter(
                (o) => o.value !== 'parent_portal',
              )}
            />
          )}
          {accepted.length ? (
            <details className="mt-3">
              <summary className="min-h-tap cursor-pointer py-2 text-sm text-brand-ink">
                {t('forms.accepted', { n: accepted.length })}
              </summary>
              <ul className="flex flex-col gap-1 text-sm">
                {accepted.map((a) => (
                  <li key={a.id}>
                    <Link
                      href={`/admin/families/${household.id}/forms/${a.id}`}
                      className="text-brand-ink hover:underline"
                      data-testid="signed-copy-link"
                    >
                      {a.title}
                    </Link>
                    {a.studentId ? ` · ${studentName(a.studentId)}` : ''} ·{' '}
                    {label('formChannel', a.channel)} · {dateTimeIL(a.acceptedAt)}
                    {a.signed ? ` · ${t('forms.drawn')}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </Card>

        <Card>
          <details>
            <summary className="min-h-tap cursor-pointer text-lg font-semibold">
              {t('household.title')}
            </summary>
            <ActionForm action={updateHouseholdAction.bind(null, household.id)} className="mt-3">
              <HouseholdFields h={household} />
              <div>
                <SubmitButton>{tc('save')}</SubmitButton>
              </div>
            </ActionForm>
          </details>
        </Card>
      </div>
    </>
  );
}
