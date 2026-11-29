import { getTranslations } from 'next-intl/server';
import { requireDivePage } from '@/app/dive/_ui/access';
import { Hero } from '@/app/dive/_ui/kit';
import { PersonalContacts } from '@/components/chats/views';

/** The club owner's personal contacts: numbers the bots never answer and the inbox never keeps. */
export default async function DivePersonalContactsPage() {
  await requireDivePage('chats');
  const t = await getTranslations('chats');
  return (
    <div className="flex flex-col gap-2">
      <Hero kicker={t('subtitle')} title={t('personal.title')} />
      <PersonalContacts base="/dive/chats" />
    </div>
  );
}
