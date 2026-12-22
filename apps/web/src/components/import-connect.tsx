import { getFormatter, getTranslations } from 'next-intl/server';
import {
  ARBOX_LINK,
  lastLinkImport,
  listImportConnections,
  type ImportConnectionView,
} from '@rswim/domain-imports';
import { Badge, Card, CardTitle } from '@rswim/ui';
import { getSession } from '@/lib/auth/session';
import { withSession } from '@/lib/db';
import {
  checkImportSystemAction,
  connectImportSystemAction,
  disconnectImportSystemAction,
} from '@/lib/import-connection-actions';
import { importArboxLeadsAction, importFromArboxAction } from '@/lib/import-actions';
import { arboxOffered } from '@/lib/import-connections';
import { ActionButton, ActionForm, Field, SubmitButton } from './form';

const TONE = { connected: 'ok', failed: 'warn', disconnected: 'neutral' } as const;

/**
 * Bringing everything over from Arbox (docs/imports/ARBOX.md): the owner pastes the key from Arbox once, the system
 * checks it, says what it found there, and keeps it sealed. The office sees whether it is connected.
 */
export async function ImportConnect({ base }: { base: '/admin/import' | '/dive/import' }) {
  if (!arboxOffered()) return null;
  const t = await getTranslations('imports.connect');
  const session = await getSession();
  const isOwner = session?.role === 'owner';
  const { arbox, readBefore } = await withSession(async (tx) => ({
    arbox: (await listImportConnections(tx)).find((c) => c.provider === 'arbox'),
    readBefore: Boolean(await lastLinkImport(tx, ARBOX_LINK)),
  }));
  if (!arbox && !isOwner) return null;
  return (
    <Card data-testid="import-connect-arbox" id="import-connect-arbox" className="scroll-mt-4">
      <CardTitle
        aside={
          arbox ? <Badge tone={TONE[arbox.status]}>{t(`status.${arbox.status}`)}</Badge> : null
        }
      >
        {t('arbox.title')}
      </CardTitle>
      {arbox ? (
        <Connected arbox={arbox} isOwner={isOwner} base={base} readBefore={readBefore} />
      ) : (
        <p className="mb-3 text-sm text-ink-muted">{t('arbox.hint')}</p>
      )}
      {isOwner ? (
        <details className="mt-3" open={!arbox}>
          <summary className="cursor-pointer text-sm font-medium">
            {arbox ? t('replace') : t('arbox.howTo')}
          </summary>
          <ol className="my-2 list-decimal ps-5 text-sm text-ink-muted">
            <li>{t('arbox.step1')}</li>
            <li>{t('arbox.step2')}</li>
            <li>{t('arbox.step3')}</li>
          </ol>
          <ActionForm action={connectImportSystemAction} testId="import-connect-arbox-form">
            <input type="hidden" name="provider" value="arbox" />
            <Field
              name="key"
              label={t('arbox.key')}
              hint={t('keyHint')}
              type="password"
              dir="ltr"
              autoComplete="off"
              required
            />
            <p className="text-xs text-ink-muted">{t('readOnly')}</p>
            <div>
              <SubmitButton data-testid="import-connect-arbox-save">{t('save')}</SubmitButton>
            </div>
          </ActionForm>
        </details>
      ) : null}
    </Card>
  );
}

async function Connected({
  arbox,
  isOwner,
  base,
  readBefore,
}: {
  arbox: ImportConnectionView;
  isOwner: boolean;
  base: '/admin/import' | '/dive/import';
  /** A read of Arbox was saved before: the button reads it again and shows what changed. */
  readBefore: boolean;
}) {
  const t = await getTranslations('imports.connect');
  const format = await getFormatter();
  const s = arbox.summary;
  return (
    <div className="flex flex-col gap-3" data-testid="import-connect-arbox-status">
      {arbox.checkError ? (
        <p className="rounded-xl bg-warn/10 px-3 py-2 text-sm" data-testid="import-connect-error">
          {t(`checkError.${arbox.checkError}`)}
        </p>
      ) : null}
      {s ? (
        <p className="text-sm" data-testid="import-connect-found">
          {t('found', {
            clients: s.clients,
            staff: s.staff,
            plans: s.plans,
            leads: s.leads,
            places: s.locations.length,
          })}
          {s.locations.length ? <span dir="auto">{` (${s.locations.join(', ')})`}</span> : null}
          {s.capped ? ` ${t('capped')}` : ''}
        </p>
      ) : null}
      <p className="text-xs text-ink-muted">
        {t('keyEnds')}{' '}
        <span dir="ltr" className="font-mono">
          …{arbox.keyHint}
        </span>
        {arbox.checkedAt
          ? ` · ${t('checkedAt', {
              when: format.dateTime(arbox.checkedAt, { dateStyle: 'short', timeStyle: 'short' }),
            })}`
          : ''}
      </p>
      {isOwner && arbox.status === 'connected' ? (
        <ActionForm action={importFromArboxAction} testId="import-from-arbox">
          <input type="hidden" name="base" value={base} />
          <p className="text-sm text-ink-muted">{readBefore ? t('againHint') : t('importHint')}</p>
          <div>
            <SubmitButton data-testid="import-from-arbox-submit">
              {readBefore ? t('again') : t('import')}
            </SubmitButton>
          </div>
        </ActionForm>
      ) : null}
      {isOwner && arbox.status === 'connected' && s && s.leads > 0 ? (
        <ActionForm action={importArboxLeadsAction} testId="import-arbox-leads">
          <input type="hidden" name="base" value={base} />
          <p className="text-sm text-ink-muted">{t('leads.hint', { count: s.leads })}</p>
          <div>
            <SubmitButton variant="secondary" data-testid="import-arbox-leads-submit">
              {t('leads.submit')}
            </SubmitButton>
          </div>
        </ActionForm>
      ) : null}
      {isOwner ? (
        <div className="flex flex-wrap gap-2">
          <ActionButton
            action={checkImportSystemAction}
            fields={{ provider: 'arbox' }}
            variant="secondary"
            showSuccess
          >
            {t('check')}
          </ActionButton>
          <ActionButton
            action={disconnectImportSystemAction}
            fields={{ provider: 'arbox' }}
            variant="ghost"
            confirm={t('disconnectConfirm')}
          >
            {t('disconnect')}
          </ActionButton>
        </div>
      ) : null}
    </div>
  );
}
