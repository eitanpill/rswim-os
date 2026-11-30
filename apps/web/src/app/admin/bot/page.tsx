import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@rswim/ui';
import { BotSetup } from '@/components/bot/setup';
import { requireSurface } from '@/lib/auth/session';
import { MessagesTabs } from '../messages/tabs';
import { icons } from '@/components/icons';

/** The bot and WhatsApp in one place: what the bot does now, one switch, whom it answers, the steps to go live. */
export default async function BotSetupPage() {
  const session = await requireSurface('admin');
  const t = await getTranslations('botSetup');
  return (
    <BotSetup
      surface="admin"
      owner={session.role === 'owner'}
      header={
        <>
          <PageHeader icon={icons.bot} title={t('title')} subtitle={t('subtitle')} />
          <MessagesTabs active="setup" />
        </>
      }
    />
  );
}
