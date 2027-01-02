import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { signedCopy } from '@rswim/domain-enrollment';
import { getHousehold } from '@rswim/domain-people';
import { SignedForm } from '@/components/signed-form';
import { withSession } from '@/lib/db';
import { enumLabel } from '@/lib/options';

const UUID = /^[0-9a-f-]{36}$/;

/** The office opens a family's signed form as it was signed (text, answers, signer, drawing); it prints. */
export default async function FamilySignedForm({
  params,
}: {
  params: Promise<{ id: string; sid: string }>;
}) {
  const { id, sid } = await params;
  if (!UUID.test(id) || !UUID.test(sid)) notFound();
  const data = await withSession(async (tx) => {
    const family = await getHousehold(tx, id);
    if (!family) return null;
    const copy = await signedCopy(tx, family.household.organizationId, sid);
    return copy && copy.householdId === id ? { family, copy } : null;
  });
  if (!data) notFound();
  const t = await getTranslations('enrollment.forms');
  const label = await enumLabel();
  const child = data.family.students.find((s) => s.id === data.copy.studentId);
  return (
    <SignedForm
      copy={data.copy}
      childName={child ? `${child.firstName} ${child.lastName}` : null}
      channel={label('formChannel', data.copy.channel)}
      back={{ href: `/admin/families/${id}`, label: t('backFamily') }}
    />
  );
}
