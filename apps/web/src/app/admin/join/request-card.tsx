import { getTranslations } from 'next-intl/server';
import type { JoinRequestRow } from '@rswim/domain-platform';
import { Badge } from '@rswim/ui';
import { ActionButton } from '@/components/form';
import { acceptJoinRequestAction, declineJoinRequestAction } from './actions';

/**
 * One open join request: who asked, their children and note, and the office's accept / decline. Shown on the
 * requests screen and on the lead the request opened, so the office decides where it reads it.
 */
export async function JoinRequestItem({ request: r }: { request: JoinRequestRow }) {
  const t = await getTranslations('schools.admin');
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-surface p-3" data-testid="join-request">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          {r.firstName} {r.lastName}
        </p>
        <Badge tone={r.kind === 'trial' ? 'neutral' : 'ok'}>{t(`kind.${r.kind}`)}</Badge>
      </div>
      <p className="text-sm" dir="ltr">
        {r.phone}
        {r.email ? ` · ${r.email}` : ''}
      </p>
      {r.children.length ? (
        <p className="text-sm">
          {t('children')}:{' '}
          {r.children
            .map((c) => (c.dob ? `${c.firstName} (${c.dob.slice(0, 4)})` : c.firstName))
            .join(', ')}
        </p>
      ) : null}
      {r.note ? <p className="text-sm text-ink-muted">“{r.note}”</p> : null}
      <div className="flex flex-wrap gap-2">
        <ActionButton action={acceptJoinRequestAction} fields={{ id: r.id }} data-testid="accept">
          {t('accept')}
        </ActionButton>
        <ActionButton
          action={declineJoinRequestAction}
          fields={{ id: r.id }}
          variant="secondary"
          confirm={t('declineConfirm')}
        >
          {t('decline')}
        </ActionButton>
      </div>
    </div>
  );
}
