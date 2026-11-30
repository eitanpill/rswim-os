import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@rswim/ui';
import { GhlConnectionView } from '@/components/ghl/connection';
import { SmartImportCard } from '@/components/ghl/smart-import';
import { requireSurface } from '@/lib/auth/session';
import { icons } from '@/components/icons';

/**
 * A swim school's GHL sub-account: the owner connects it here (location id + Private Integration token), sees what it
 * holds, and brings its contacts in through the smart import (feature A2), reviewing everything before it is saved.
 */
export default async function GhlPage() {
  const session = await requireSurface('admin');
  const t = await getTranslations('crm');
  const owner = session.role === 'owner';
  return (
    <>
      <PageHeader icon={icons.plug} title={t('title')} subtitle={t('subtitle')} />
      <GhlConnectionView owner={owner} whatsappHref="/admin/integrations/whatsapp">
        {owner ? <SmartImportCard base="/admin/integrations/ghl" /> : null}
      </GhlConnectionView>
    </>
  );
}
