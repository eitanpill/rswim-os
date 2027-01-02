import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { signedCopy } from '@rswim/domain-enrollment';
import { SignedForm } from '@/components/signed-form';
import { withSession } from '@/lib/db';
import { enumLabel } from '@/lib/options';
import { myHousehold } from '../../family';

/** A form the family signed, as they signed it; row security shows them only their own. */
export default async function ParentSignedForm({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await withSession(async (tx) => {
    const family = await myHousehold(tx);
    if (!family) return null;
    const copy = await signedCopy(tx, family.household.organizationId, id);
    return copy && copy.householdId === family.household.id ? { family, copy } : null;
  });
  if (!data) notFound();
  const t = await getTranslations('enrollment.forms');
  const label = await enumLabel();
  const child = data.family.students.find((s) => s.id === data.copy.studentId);
  return (
    <SignedForm
      copy={data.copy}
      childName={child?.firstName ?? null}
      channel={label('formChannel', data.copy.channel)}
      back={{ href: '/parent/documents', label: t('backDocuments') }}
    />
  );
}
