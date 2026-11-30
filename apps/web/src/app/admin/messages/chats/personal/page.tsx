import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@rswim/ui';
import { PersonalContacts } from '@/components/chats/views';
import { MessagesTabs } from '../../tabs';
import { icons } from '@/components/icons';

/** The owner's personal contacts: numbers the bots never answer and the inbox never keeps. */
export default async function PersonalContactsPage() {
  const t = await getTranslations('chats');
  return (
    <>
      <PageHeader icon={icons.lock} title={t('personal.title')} subtitle={t('subtitle')} />
      <MessagesTabs active="chats" />
      <PersonalContacts base="/admin/messages/chats" />
    </>
  );
}
