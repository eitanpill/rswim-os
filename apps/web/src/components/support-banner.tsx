import { getTranslations } from 'next-intl/server';
import { leaveSchoolAction } from '@/app/platform/support-actions';
import type { Session } from '@/lib/auth/types';
import { supportVisitFor } from '@/lib/support';

/**
 * A platform admin working inside a school (support access, docs/PLATFORM-SUPPORT.md): a banner on every screen that
 * names the school, with the way back to the console. Renders nothing for everyone else.
 */
export async function SupportBanner({ session, name }: { session: Session; name: string }) {
  if (!(await supportVisitFor(session))) return null;
  const t = await getTranslations('platform.support');
  return (
    <div
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-danger px-4 py-1.5 text-center text-sm font-medium text-white print:hidden"
      data-testid="support-banner"
      role="status"
    >
      <span>{t('banner', { name })}</span>
      <form action={leaveSchoolAction}>
        <button
          type="submit"
          className="rounded-lg bg-white/20 px-3 py-0.5 font-semibold hover:bg-white/30"
          data-testid="support-exit"
        >
          {t('exit')}
        </button>
      </form>
    </div>
  );
}
