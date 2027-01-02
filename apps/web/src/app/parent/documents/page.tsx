import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, CardTitle, PageHeader } from '@rswim/ui';
import { FormsDue } from '@/components/forms-due';
import { withSession } from '@/lib/db';
import { parentAcceptFormAction } from '../actions';
import { myHousehold } from '../family';
import { formsDueFor, submissionsOfHousehold } from '@rswim/domain-enrollment';
import { dateTimeIL } from '@/lib/attendance';
import { icons } from '@/components/icons';

/** The regulations and forms the family still has to accept, each with its full text. */
export default async function ParentDocuments() {
  const t = await getTranslations('parent.documents');
  const data = await withSession(async (tx) => {
    const family = await myHousehold(tx);
    if (!family) return null;
    const [forms, signed] = await Promise.all([
      formsDueFor(tx, family.household.id),
      submissionsOfHousehold(tx, family.household.organizationId, family.household.id),
    ]);
    return { family, forms, signed };
  });
  const guardian = data?.family.guardians[0];

  return (
    <>
      <PageHeader icon={icons.pen} title={t('title')} />
      <Card data-testid="parent-forms">
        <CardTitle>{t('due')}</CardTitle>
        {!data || data.forms.due.length === 0 ? (
          <p className="text-ok-ink">{t('allDone')}</p>
        ) : (
          <FormsDue
            due={data.forms.due}
            current={data.forms.current}
            householdId={data.family.household.id}
            studentName={(id) => data.family.students.find((s) => s.id === id)?.firstName ?? ''}
            action={parentAcceptFormAction}
            signerName={guardian ? `${guardian.firstName} ${guardian.lastName}` : ''}
          />
        )}
      </Card>
      {data && data.signed.length ? (
        <Card data-testid="parent-signed">
          <CardTitle>{t('signed')}</CardTitle>
          <ul className="flex flex-col divide-y divide-line text-sm">
            {data.signed.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/parent/documents/${f.id}`} className="text-brand-ink hover:underline">
                  {f.title}
                  {f.studentId
                    ? ` · ${data.family.students.find((s) => s.id === f.studentId)?.firstName ?? ''}`
                    : ''}
                </Link>
                <span className="text-ink-muted">{dateTimeIL(f.acceptedAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
