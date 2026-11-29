import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { SMART_CLASSES, type SmartClass } from '@rswim/contracts';
import { ghlBridge } from '@rswim/domain-comms';
import { getSmartImport, listSmartImports, type SmartItem } from '@rswim/domain-crm';
import { Badge, Card, CardTitle, EmptyState } from '@rswim/ui';
import { ActionButton, ActionForm, CheckboxField, SubmitButton } from '@/components/form';
import { AutoRefresh } from '@/components/auto-refresh';
import { withSession } from '@/lib/db';
import {
  applySmartImportAction,
  discardSmartImportAction,
  addSmartImportPersonalAction,
  requestSmartImportAction,
  saveSmartClassesAction,
  undoSmartImportAction,
} from './smart-actions';

type Base = '/admin/integrations/ghl' | '/dive/ghl';
const SHOWN = 300;
const TONE: Record<SmartClass, 'ok' | 'neutral' | 'warn' | 'danger'> = {
  customer: 'ok',
  lead: 'neutral',
  past: 'warn',
  skip: 'danger',
};
const statusTone = (s: string) =>
  s === 'succeeded' ? 'ok' : s === 'failed' ? 'danger' : s === 'draft' ? 'warn' : 'neutral';

/**
 * The smart import's place on the GHL page (feature A2): ask for a reading of the sub-account, and the readings so far.
 * Nothing comes in from here: each reading opens a review where the owner corrects the sort and brings it in.
 */
export async function SmartImportCard({ base }: { base: Base }) {
  const t = await getTranslations('ghlImport');
  const format = await getFormatter();
  const { runs, conn } = await withSession(async (tx) => ({
    runs: await listSmartImports(tx),
    conn: await ghlBridge(tx),
  }));
  const ready = conn?.status === 'connected' && conn.checkedAt !== null && !conn.checkError;
  return (
    <Card data-testid="ghl-smart-import">
      <CardTitle>{t('title')}</CardTitle>
      <p className="mb-3 text-sm text-ink-muted">{t('intro')}</p>
      {ready ? (
        <ActionForm action={requestSmartImportAction} testId="ghl-smart-import-form">
          <input type="hidden" name="base" value={base} />
          <CheckboxField name="useAi" label={t('useAi')} defaultChecked />
          <p className="-mt-2 text-xs text-ink-muted">{t('useAiHint')}</p>
          <div>
            <SubmitButton data-testid="ghl-smart-import-start">{t('start')}</SubmitButton>
          </div>
        </ActionForm>
      ) : (
        <p className="text-sm" data-testid="ghl-smart-import-wait">
          {t('checkFirst')}
        </p>
      )}
      {runs.some((r) => r.status === 'running') ? <AutoRefresh /> : null}
      {runs.length === 0 ? (
        <div className="mt-3">
          <EmptyState title={t('none')} />
        </div>
      ) : (
        <ul className="mt-4 flex flex-col gap-2" data-testid="ghl-smart-runs">
          {runs.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-surface/50 p-3"
            >
              <Link
                href={`${base}/import/${r.id}`}
                className="font-medium text-brand-ink underline"
              >
                {format.dateTime(r.startedAt, { dateStyle: 'short', timeStyle: 'short' })}
              </Link>
              <span className="text-sm text-ink-muted">
                {r.status === 'draft' || r.status === 'succeeded'
                  ? t('counts', {
                      customer: r.stats.customer ?? 0,
                      lead: (r.stats.lead ?? 0) + (r.stats.past ?? 0),
                    })
                  : null}
              </span>
              <Badge tone={statusTone(r.status)}>{t(`status.${r.status}` as 'status.draft')}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Row({ item, t }: { item: SmartItem; t: Awaited<ReturnType<typeof getTranslations>> }) {
  const name =
    `${item.firstName} ${item.lastName}`.trim() || item.email || item.phone || item.ghlId;
  return (
    <tr className="border-t border-line/60 align-top" data-testid="ghl-smart-row">
      <td className="py-2 pe-3">
        <p className="font-medium" dir="auto">
          {name}
        </p>
        {item.phone ? (
          <p className="text-xs text-ink-muted" dir="ltr">
            {item.phone}
          </p>
        ) : null}
        {item.tags.length ? (
          <p className="text-xs text-ink-muted" dir="auto">
            {item.tags.slice(0, 4).join(' · ')}
          </p>
        ) : null}
      </td>
      <td className="py-2 pe-3 text-sm">
        {item.stage ? <p dir="auto">{item.stage}</p> : null}
        <p className="text-xs text-ink-muted">{t(`reason.${item.reason}`)}</p>
      </td>
      <td className="py-2 pe-3 text-sm" dir="auto">
        {item.children.length ? (
          <p>
            {item.children
              .map((k) => (k.age === null ? k.name : `${k.name} (${k.age})`))
              .join(', ')}
          </p>
        ) : null}
        {item.interest ? <p className="text-ink-muted">{item.interest}</p> : null}
        {item.question ? <p className="text-ink-muted">“{item.question}”</p> : null}
      </td>
      <td className="py-2">
        <select
          name={`c_${item.ghlId}`}
          defaultValue={item.class}
          aria-label={t('classOf', { name })}
          className="min-h-tap rounded-xl border border-line bg-surface px-2 text-sm"
        >
          {SMART_CLASSES.map((c) => (
            <option key={c} value={c}>
              {t(`class.${c}`)}
            </option>
          ))}
        </select>
      </td>
    </tr>
  );
}

/** One reading of the sub-account: what it found, the owner's corrections, bringing it in, taking it back. */
export async function SmartImportReview({
  id,
  base,
  show,
  leadsHref,
}: {
  id: string;
  base: Base;
  show?: string;
  leadsHref: string;
}) {
  const t = await getTranslations('ghlImport');
  const run = await withSession((tx) => getSmartImport(tx, id));
  if (!run) return <EmptyState title={t('notFound')} />;
  const personalHref =
    base === '/dive/ghl' ? '/dive/chats/personal' : '/admin/messages/chats/personal';
  const filter = SMART_CLASSES.includes(show as SmartClass) ? (show as SmartClass) : null;
  const items = filter ? run.items.filter((i) => i.class === filter) : run.items;
  const counts = Object.fromEntries(
    SMART_CLASSES.map((c) => [c, run.items.filter((i) => i.class === c).length]),
  ) as Record<SmartClass, number>;
  const fields = { base, importId: run.id };

  return (
    <div className="flex flex-col gap-4" data-testid="ghl-smart-review" data-status={run.status}>
      <Card>
        <CardTitle
          aside={
            <Badge tone={statusTone(run.status)}>
              {t(`status.${run.status}` as 'status.draft')}
            </Badge>
          }
        >
          {t('reviewTitle')}
        </CardTitle>
        {run.status === 'running' ? (
          <p className="text-sm text-ink-muted" data-testid="ghl-smart-running">
            {t('running')}
            <AutoRefresh />
          </p>
        ) : run.status === 'failed' ? (
          <p className="text-sm text-danger-ink" dir="auto">
            {run.error === 'discarded' ? t('discarded') : t('failed', { error: run.error ?? '' })}
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm text-ink-muted">
              {t('found', {
                contacts: run.stats.contacts ?? run.items.length,
                duplicates: run.stats.duplicates ?? 0,
                read: run.stats.read ?? 0,
              })}{' '}
              {run.reader ? t('readBy') : t('rulesOnly')}
            </p>
            <nav className="flex flex-wrap gap-2" aria-label={t('filter')}>
              <Link
                href={`${base}/import/${run.id}`}
                className="rounded-full border border-line px-3 py-1 text-sm"
                aria-current={filter === null ? 'page' : undefined}
              >
                {t('all', { n: run.items.length })}
              </Link>
              {SMART_CLASSES.map((c) => (
                <Link
                  key={c}
                  href={`${base}/import/${run.id}?show=${c}`}
                  className="rounded-full border border-line px-3 py-1 text-sm"
                  aria-current={filter === c ? 'page' : undefined}
                  data-testid={`ghl-smart-count-${c}`}
                >
                  <Badge tone={TONE[c]}>{counts[c]}</Badge> {t(`class.${c}`)}
                </Link>
              ))}
            </nav>
          </>
        )}
      </Card>

      {run.status === 'draft' ? (
        <>
          <Card>
            <CardTitle>{t('applyTitle')}</CardTitle>
            <p className="mb-3 text-sm text-ink-muted">
              {t(base === '/dive/ghl' ? 'applyHintDive' : 'applyHint', {
                customer: counts.customer,
                lead: counts.lead + counts.past,
                skip: counts.skip,
              })}
            </p>
            <div className="flex flex-wrap gap-2">
              <ActionButton
                action={applySmartImportAction}
                fields={fields}
                confirm={t('applyConfirm')}
                showSuccess
                data-testid="ghl-smart-apply"
              >
                {t('apply')}
              </ActionButton>
              <ActionButton
                action={discardSmartImportAction}
                fields={fields}
                variant="ghost"
                confirm={t('discardConfirm')}
              >
                {t('discard')}
              </ActionButton>
            </div>
          </Card>
          <Card>
            <CardTitle>{t('listTitle')}</CardTitle>
            <ActionForm action={saveSmartClassesAction} testId="ghl-smart-classes">
              <input type="hidden" name="base" value={base} />
              <input type="hidden" name="importId" value={run.id} />
              <div className="overflow-x-auto">
                <table className="w-full text-start">
                  <thead>
                    <tr className="text-xs text-ink-muted">
                      <th className="pb-1 text-start font-medium">{t('col.contact')}</th>
                      <th className="pb-1 text-start font-medium">{t('col.ghl')}</th>
                      <th className="pb-1 text-start font-medium">{t('col.learned')}</th>
                      <th className="pb-1 text-start font-medium">{t('col.class')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.slice(0, SHOWN).map((item) => (
                      <Row key={item.ghlId} item={item} t={t} />
                    ))}
                  </tbody>
                </table>
              </div>
              {items.length > SHOWN ? (
                <p className="text-sm text-ink-muted">{t('more', { n: items.length - SHOWN })}</p>
              ) : null}
              <div>
                <SubmitButton variant="secondary" data-testid="ghl-smart-save">
                  {t('save')}
                </SubmitButton>
              </div>
            </ActionForm>
          </Card>
        </>
      ) : null}

      {run.status === 'succeeded' ? (
        <Card data-testid="ghl-smart-done">
          <CardTitle>{t('doneTitle')}</CardTitle>
          <p className="mb-3 text-sm">
            {t('done', {
              families: (run.stats.households ?? 0) + (run.stats.divers ?? 0),
              leads: run.stats.leads ?? 0,
              linked: run.stats.linked ?? 0,
            })}
          </p>
          {run.stats.personal !== undefined ? (
            <p className="mb-3 text-sm" data-testid="ghl-smart-personal">
              {t('donePersonal', { n: run.stats.personal })}
            </p>
          ) : counts.skip > 0 ? (
            <div className="mb-3 flex flex-col gap-2" data-testid="ghl-smart-personal-backfill">
              <p className="text-sm text-ink-muted">
                {t('addPersonalHint', { skip: counts.skip })}
              </p>
              <div>
                <ActionButton
                  action={addSmartImportPersonalAction}
                  fields={fields}
                  showSuccess
                  data-testid="ghl-smart-add-personal"
                >
                  {t('addPersonal')}
                </ActionButton>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Link href={leadsHref} className="text-brand-ink underline">
              {t('toLeads')}
            </Link>
            <Link href={personalHref} className="text-brand-ink underline">
              {t('toPersonal')}
            </Link>
            {run.canUndo ? (
              <ActionButton
                action={undoSmartImportAction}
                fields={fields}
                variant="ghost"
                confirm={t('undoConfirm')}
                showSuccess
                data-testid="ghl-smart-undo"
              >
                {t('undo')}
              </ActionButton>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
