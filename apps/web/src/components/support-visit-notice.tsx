import { getLocale, getTranslations } from 'next-intl/server';
import { supportVisitsHere } from '@rswim/domain-platform/support';
import { withSession } from '@/lib/db';

/**
 * Tells the owner when the platform's support team entered her business in the last week (from the school's own
 * audit log), so a visit is never silent. Shows nothing when there was none.
 */
export async function SupportVisitNotice() {
  const visits = await withSession((tx) => supportVisitsHere(tx));
  if (visits.length === 0) return null;
  const t = await getTranslations('security.notice');
  const when = new Intl.DateTimeFormat((await getLocale()) === 'en' ? 'en-GB' : 'he-IL', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'long',
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <div
      role="status"
      data-testid="support-visit-notice"
      className="mb-4 rounded-2xl border border-line bg-brand-50 px-4 py-3 text-sm"
    >
      <p className="font-semibold">{t('title')}</p>
      <ul className="mt-1 flex flex-col gap-0.5 text-ink-muted">
        {visits.map((v) => (
          <li key={v.at.toISOString()}>
            {v.ended
              ? t('visit', { from: when.format(v.at), to: when.format(v.ended) })
              : t('visitOpen', { from: when.format(v.at) })}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-ink-muted">{t('hint')}</p>
    </div>
  );
}
