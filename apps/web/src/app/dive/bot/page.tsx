import { getTranslations } from 'next-intl/server';
import { BotSetup } from '@/components/bot/setup';
import { requireDivePage } from '../_ui/access';
import { Hero } from '../_ui/kit';

/** A freediving club's bot and WhatsApp in one place (the same screen as a swim school's). */
export default async function DiveBotPage() {
  const { role } = await requireDivePage('bot');
  const t = await getTranslations('botSetup');
  return (
    <div className="flex flex-col gap-5" data-testid="dive-bot">
      <BotSetup
        surface="dive"
        owner={role === 'owner'}
        header={<Hero kicker={t('kickerDive')} title={t('title')} sub={t('subtitle')} />}
      />
    </div>
  );
}
