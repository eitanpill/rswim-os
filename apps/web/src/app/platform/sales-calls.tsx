import { getLocale, getTranslations } from 'next-intl/server';
import { displayPhoneIL } from '@rswim/contracts';
import { listSalesCalls } from '@rswim/domain-platform';
import { Card, CardTitle } from '@rswim/ui';
import { icons } from '@/components/icons';
import { withSignedIn } from '@/lib/db';

/**
 * Who asked for a call on the sales page (`/call`), newest first. Each one left a name and a phone before the
 * calendar opened; whoever booked also appears in the team's GHL calendar, the rest are the ones to call back.
 */
export async function SalesCalls() {
  const t = await getTranslations('platform.salesCalls');
  const locale = await getLocale();
  const list = await withSignedIn((tx) => listSalesCalls(tx), { platform: true });
  const when = new Intl.DateTimeFormat(locale === 'en' ? 'en-IL' : 'he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <Card className="mb-4" data-testid="sales-calls">
      <CardTitle icon={icons.calendar}>{t('title', { count: list.length })}</CardTitle>
      <p className="mb-3 text-sm text-ink-muted">{t('hint')}</p>
      {list.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {list.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
              <span className="font-medium">{r.name}</span>
              <a href={`tel:${r.phone}`} dir="ltr" className="text-brand-ink hover:underline">
                {displayPhoneIL(r.phone)}
              </a>
              {r.school ? <span className="text-ink-muted">{r.school}</span> : null}
              <span className="ms-auto text-xs text-ink-muted">
                {when.format(r.createdAt)}
                {r.source ? ` · ${r.source}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
