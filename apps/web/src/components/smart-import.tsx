import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import {
  IMPORT_CATALOG,
  IMPORT_FIELDS,
  IMPORT_GROUP_DEFAULTS,
  SMART_KINDS_BY_VERTICAL,
  IMPORT_UNDO_HOURS,
  SMART_MAX_FILES,
  SMART_MAX_ROWS,
  UPLOAD_MAX_BYTES,
  type ImportKind,
  type SmartSheetKind,
} from '@rswim/contracts';
import {
  importMandates,
  lastSheetImport,
  listSmartImports,
  previewSmartImport,
  refOf,
  type SetupPlan,
  type SheetRef,
  type SmartIssue,
  type SmartMerge,
  type SmartRun,
  type SmartSheet,
  type SmartSync,
  elsewhereByRules,
  factSummary,
  withElsewhere,
} from '@rswim/domain-imports';
import { agorot } from '@rswim/money';
import { Badge, Card, CardTitle, Money, PageHeader } from '@rswim/ui';
import { getSession } from '@/lib/auth/session';
import { withSession } from '@/lib/db';
import {
  commitSmartImportAction,
  discardSmartImportAction,
  keepApartAction,
  resyncSmartImportAction,
  setupChoiceAction,
  saveSmartSheetAction,
  undoSmartImportAction,
  uploadSmartImportAction,
} from '@/lib/import-actions';
import {
  ActionButton,
  ActionForm,
  CheckboxField,
  Field,
  FileField,
  SelectField,
  SubmitButton,
} from './form';
import { ImportNext, ImportQuestions } from './import-brain';
import { MandatesCard, type Base } from './import-mandates';

/** "Upload everything": one or several files, or a shared sheet, and the system tells what each holds. */
export async function SmartUpload({ base }: { base: Base }) {
  const t = await getTranslations('imports.smart');
  return (
    <Card data-testid="smart-upload" id="smart-upload" className="scroll-mt-4">
      <CardTitle>{t('upload.title')}</CardTitle>
      <p className="mb-3 text-sm text-ink-muted">{t('upload.hint')}</p>
      <ActionForm action={uploadSmartImportAction} testId="smart-upload-form">
        <input type="hidden" name="base" value={base} />
        <FileField
          name="files"
          multiple
          accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          label={t('upload.files')}
          hint={t('upload.filesHint', { files: SMART_MAX_FILES, rows: SMART_MAX_ROWS })}
          maxBytes={UPLOAD_MAX_BYTES}
          tooBig={t('upload.tooBig')}
          className="py-2 text-sm"
        />
        <Field
          name="sheetUrl"
          label={t('upload.sheet')}
          hint={t('upload.sheetHint')}
          dir="ltr"
          placeholder="https://docs.google.com/spreadsheets/d/…"
        />
        <p className="text-xs text-ink-muted">{t('upload.privacy')}</p>
        <div>
          <SubmitButton data-testid="smart-upload-submit">{t('upload.submit')}</SubmitButton>
        </div>
      </ActionForm>
    </Card>
  );
}

/** The Google sheet read last time, to read again: what changed comes as a new draft to review (stage ב׳ 4). */
export async function SmartResync({ base }: { base: Base }) {
  const last = await withSession((tx) => lastSheetImport(tx));
  if (!last?.committedAt) return null;
  const t = await getTranslations('imports.smart.resync');
  const format = await getFormatter();
  return (
    <Card data-testid="smart-resync">
      <CardTitle>{t('title')}</CardTitle>
      <p className="mb-3 text-sm text-ink-muted">
        {t('hint', {
          when: format.dateTime(last.committedAt, { dateStyle: 'short', timeStyle: 'short' }),
        })}
      </p>
      <ActionForm action={resyncSmartImportAction} testId="smart-resync-form">
        <input type="hidden" name="base" value={base} />
        <input type="hidden" name="importId" value={last.id} />
        <div>
          <SubmitButton data-testid="smart-resync-submit">{t('submit')}</SubmitButton>
        </div>
      </ActionForm>
    </Card>
  );
}

/** What changed in the sheet since it was read last time. */
async function SmartSyncCard({
  base,
  importId,
  sync,
  refs,
}: {
  base: Base;
  importId: string;
  sync: SmartSync | null;
  refs: SheetRef[];
}) {
  if (!sync) return null;
  const t = await getTranslations('imports.smart.sync');
  const format = await getFormatter();
  const lines = [
    sync.newFamilies
      ? t('newFamilies', { count: sync.newFamilies, children: sync.newFamilyChildren })
      : null,
    sync.addedChildren
      ? t('addedChildren', { count: sync.addedChildren, families: sync.grownFamilies })
      : null,
    sync.stillThere ? t('stillThere', { count: sync.stillThere }) : null,
  ].filter(Boolean);
  const moving = sync.moves.filter((m) => !m.off).length;
  return (
    <Card data-testid="smart-sync">
      <CardTitle>
        {sync.since
          ? t('title', { when: format.dateTime(sync.since, { dateStyle: 'short' }) })
          : t('titleNoDate')}
      </CardTitle>
      {lines.length || sync.gone.length || sync.moves.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">{t('nothing')}</p>
      )}
      {sync.moves.length ? (
        <div className="mt-3" data-testid="smart-sync-moves">
          <p className="text-sm font-medium">{t('moves', { count: moving })}</p>
          <ul className="flex flex-col gap-2 text-sm">
            {sync.moves.map((m) => {
              const at = refOf(refs, m.row);
              return (
                <li key={m.key} className="flex flex-wrap items-center justify-between gap-2">
                  <span dir="auto">
                    {t(m.off ? 'moveOff' : 'move', {
                      name: m.firstName,
                      from: m.from.groupName,
                      to: m.to.groupName,
                    })}{' '}
                    <span className="text-ink-muted">{t('row', { row: at.row })}</span>
                  </span>
                  <ActionButton
                    action={keepApartAction}
                    fields={{ base, importId, key: m.key, choice: m.off ? 'join' : 'apart' }}
                    variant="ghost"
                    data-testid={`smart-move-${m.off ? 'on' : 'off'}`}
                  >
                    {t(m.off ? 'moveAgain' : 'stay')}
                  </ActionButton>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {sync.gone.length ? (
        <div className="mt-3" data-testid="smart-sync-gone">
          <p className="text-sm font-medium">{t('gone', { count: sync.gone.length })}</p>
          <ul className="ms-4 list-disc text-sm" dir="auto">
            {sync.gone.map((g) => (
              <li key={g.id}>{g.name}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-ink-muted">{t('goneHint')}</p>
        </div>
      ) : null}
    </Card>
  );
}

/** Smart imports saved or taken back. */
export async function SmartHistory({ base }: { base: Base }) {
  const runs = await withSession((tx) => listSmartImports(tx));
  if (runs.length === 0) return null;
  const t = await getTranslations('imports');
  const format = await getFormatter();
  return (
    <Card>
      <CardTitle>{t('smart.history')}</CardTitle>
      <ul className="divide-y divide-line" data-testid="smart-history">
        {runs.map((r) => (
          <li key={r.id}>
            <Link href={`${base}/${r.id}`} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block truncate font-medium" dir="auto">
                  {r.fileName}
                </span>
                <span className="text-sm text-ink-muted">
                  {format.dateTime(r.startedAt, { dateStyle: 'short', timeStyle: 'short' })}
                  {' · '}
                  {t('smart.sheetsCount', { count: r.sheets.length })}
                </span>
              </span>
              <Badge tone={r.status === 'succeeded' ? 'ok' : 'neutral'}>
                {t(`status.${r.status}`)}
              </Badge>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const sheetTitle = (s: Pick<SmartSheet, 'fileName' | 'sheetName'>) =>
  s.sheetName ? `${s.fileName} · ${s.sheetName}` : s.fileName;

async function SmartIssues({ issues, sheets }: { issues: SmartIssue[]; sheets: SmartSheet[] }) {
  const t = await getTranslations('imports');
  if (issues.length === 0) return <p className="text-sm text-ok-ink">{t('noIssues')}</p>;
  const names = new Map(sheets.map((s) => [s.key, sheetTitle(s)]));
  const kinds = new Map(sheets.map((s) => [s.key, s.kind]));
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const shown = [...errors, ...warnings].slice(0, 200);
  return (
    <div className="flex flex-col gap-2" data-testid="smart-issues">
      <p className="text-sm">
        {errors.length ? (
          <span className="text-danger-ink">{t('errorsCount', { count: errors.length })}</span>
        ) : null}
        {errors.length && warnings.length ? ' · ' : null}
        {warnings.length ? (
          <span className="text-warn-ink">{t('warningsCount', { count: warnings.length })}</span>
        ) : null}
      </p>
      <ul className="max-h-96 overflow-y-auto rounded-xl border border-line text-sm">
        {shown.map((i, n) => {
          const kind = kinds.get(i.sheet);
          return (
            <li
              key={`${i.sheet}-${i.row}-${i.code}-${n}`}
              className="flex flex-wrap gap-x-2 border-b border-line px-3 py-2 last:border-b-0"
              data-severity={i.severity}
            >
              {i.row > 0 ? (
                <span className="shrink-0 font-medium">
                  <bdi dir="auto">{names.get(i.sheet) ?? ''}</bdi>, {t('row', { row: i.row })}
                </span>
              ) : null}
              <span className={i.severity === 'error' ? 'text-danger-ink' : 'text-ink-muted'}>
                {t(`issues.${i.code}`, {
                  kind: kind && kind !== 'skip' ? t(`kinds.${kind}`) : '',
                })}
                {i.value ? (
                  <>
                    {' '}
                    (<bdi dir="auto">{i.value}</bdi>)
                  </>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {issues.length > shown.length ? (
        <p className="text-xs text-ink-muted">
          {t('more', { count: issues.length - shown.length })}
        </p>
      ) : null}
    </div>
  );
}

/** The groups the files name: found, to open (with the way to leave one closed), or not understood. */
async function SmartSetup({
  base,
  importId,
  setup,
}: {
  base: Base;
  importId: string;
  setup: SetupPlan | null;
}) {
  const t = await getTranslations('imports');
  if (!setup || setup.groups.length === 0) return null;
  const days = t.raw('smart.setup.days') as string[];
  return (
    <Card>
      <CardTitle>{t('smart.setup.title')}</CardTitle>
      <p className="mb-2 text-sm text-ink-muted">
        {t('smart.setup.hint', {
          minutes: IMPORT_GROUP_DEFAULTS.durationMin,
          capacity: IMPORT_GROUP_DEFAULTS.capacity,
        })}
      </p>
      <ul className="flex flex-col rounded-xl border border-line text-sm" data-testid="smart-setup">
        {setup.groups.map((g) => {
          const ready = !g.groupId && g.missing.length === 0;
          const parts = [
            g.weekday === null ? null : days[g.weekday],
            g.startsAt,
            g.venueName
              ? `${g.venueName}${g.venueId ? '' : ` (${t('smart.setup.newPlace')})`}`
              : null,
            g.levelName,
            g.staffName ? t('smart.setup.with', { name: g.staffName }) : null,
          ].filter(Boolean);
          return (
            <li
              key={g.key}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 py-2 last:border-b-0"
              data-testid={`smart-setup-${g.key}`}
            >
              <span className="shrink-0 font-medium">
                <bdi dir="auto">{g.text}</bdi>
              </span>
              <span className="text-ink-muted">
                {t('smart.setup.children', { count: g.children })}
              </span>
              <span className="grow">
                {g.groupId ? (
                  <span className="text-ok-ink">
                    {t('smart.setup.exists', { name: g.groupName ?? '' })}
                  </span>
                ) : g.missing.length ? (
                  <span className="text-warn-ink">
                    {t('smart.setup.unclear', {
                      missing: g.missing.map((m) => t(`smart.setup.missing.${m}`)).join(', '),
                    })}
                  </span>
                ) : (
                  <>
                    <Badge tone={g.off ? 'neutral' : 'ok'}>
                      {g.off ? t('smart.setup.offNow') : t('smart.setup.new')}
                    </Badge>{' '}
                    {parts.join(' · ')}
                  </>
                )}
              </span>
              {ready ? (
                <ActionButton
                  action={setupChoiceAction}
                  fields={{ base, importId, key: g.key, choice: g.off ? 'on' : 'off' }}
                  variant="ghost"
                  data-testid={`smart-setup-toggle-${g.key}`}
                >
                  {g.off ? t('smart.setup.on') : t('smart.setup.off')}
                </ActionButton>
              ) : null}
            </li>
          );
        })}
      </ul>
      {setup.venues.length ? (
        <div className="mt-3 text-sm">
          <p className="font-medium">{t('smart.setup.placesTitle')}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {setup.venues.map((v) => (
              <li key={v.name}>
                <bdi dir="auto">{v.name}</bdi> · {t('smart.setup.placeGroups', { count: v.groups })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

/** Shown on the joins card instead of the problems list. */
const JOIN_CODES = new Set<string>(['mergedByName', 'mergedSecondParent', 'mergedByChild']);

/** The joins the plan made (same family twice, the second parent, a name), each with the way to keep them apart. */
async function SmartJoins({
  base,
  importId,
  merges,
  kept,
  sheets,
}: {
  base: Base;
  importId: string;
  merges: SmartMerge[];
  kept: { key: string; sheet: string; row: number }[];
  sheets: SmartSheet[];
}) {
  const t = await getTranslations('imports');
  if (merges.length === 0 && kept.length === 0) return null;
  const names = new Map(sheets.map((s) => [s.key, sheetTitle(s)]));
  const where = (sheet: string, row: number) => (
    <span className="shrink-0 font-medium">
      <bdi dir="auto">{names.get(sheet) ?? ''}</bdi>, {t('row', { row })}
    </span>
  );
  return (
    <Card>
      <CardTitle>{t('smart.joins.title')}</CardTitle>
      <p className="mb-2 text-sm text-ink-muted">{t('smart.joins.hint')}</p>
      <ul className="flex flex-col rounded-xl border border-line text-sm" data-testid="smart-joins">
        {merges.map((m) => (
          <li
            key={m.key}
            className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 py-2 last:border-b-0"
          >
            {where(m.sheet, m.row)}
            <span className="grow">{t(`smart.joins.${m.why}`, { into: m.into })}</span>
            <ActionButton
              action={keepApartAction}
              fields={{ base, importId, key: m.key, choice: 'apart' }}
              variant="ghost"
              data-testid={`smart-apart-${m.key}`}
            >
              {t('smart.joins.apart')}
            </ActionButton>
          </li>
        ))}
      </ul>
      {kept.length ? (
        <div className="mt-3">
          <p className="text-sm font-medium">{t('smart.joins.keptTitle')}</p>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {kept.map((k) => (
              <li key={k.key} className="flex flex-wrap items-center gap-x-2">
                {where(k.sheet, k.row)}
                <ActionButton
                  action={keepApartAction}
                  fields={{ base, importId, key: k.key, choice: 'join' }}
                  variant="ghost"
                  data-testid={`smart-join-${k.key}`}
                >
                  {t('smart.joins.join')}
                </ActionButton>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

/** One sheet on the review screen: what it was read as and why, and the owner's way to correct it. */
async function SheetCard({
  base,
  importId,
  sheet,
  kinds,
  missing,
}: {
  base: Base;
  importId: string;
  sheet: SmartSheet;
  kinds: readonly ImportKind[];
  missing: string[];
}) {
  const t = await getTranslations('imports');
  const kindOptions = [...kinds, 'skip' as const].map((k) => ({
    value: k,
    label: t(`smart.kind.${k}`),
  }));
  const samples = (col: number) =>
    sheet.rows
      .map((r) => r[col] ?? '')
      .filter(Boolean)
      .slice(0, 2);
  const mapped = Object.entries(sheet.mapping).filter(([, f]) => f);
  // Columns that are no field of the kind, and where they belong in the system (filled now, or in a coming stage).
  const vertical = kinds.includes('divers') ? 'freediving' : 'swim';
  const ownTaught = (sheet.taught?.headers ?? []).filter((h) => !sheet.taught?.others?.includes(h));
  const elsewhere =
    sheet.kind === 'skip'
      ? []
      : Object.entries(
          withElsewhere(
            elsewhereByRules(sheet.headers, sheet.mapping, vertical),
            sheet.aiElsewhere,
            sheet.mapping,
            vertical,
          ),
        );
  const reason =
    sheet.by === 'owner'
      ? t('smart.by.owner')
      : sheet.taught?.kind
        ? t('smart.by.taught')
        : sheet.why
          ? sheet.why
          : sheet.kind === 'skip'
            ? t('smart.by.nothing')
            : t('smart.by.rules', { headers: sheet.matched.slice(0, 4).join(', ') });
  return (
    <Card data-testid={`smart-sheet-${sheet.key}`}>
      <CardTitle
        aside={
          <Badge tone={sheet.kind === 'skip' ? 'neutral' : missing.length ? 'warn' : 'ok'}>
            {t(`smart.kind.${sheet.kind}`)}
          </Badge>
        }
      >
        <bdi dir="auto">{sheetTitle(sheet)}</bdi>
      </CardTitle>
      <p className="text-sm text-ink-muted">
        {t('smart.rows', { count: sheet.rows.length })}
        {sheet.kind !== 'skip' ? ` · ${t('smart.columnsUsed', { count: mapped.length })}` : ''}
      </p>
      <p className="mt-2 rounded-xl bg-brand-50 px-3 py-2 text-sm" data-testid="smart-sheet-why">
        <span className="font-medium text-brand-ink">
          {sheet.by === 'ai' || sheet.why ? t('smart.claudeSays') : t('smart.systemSays')}
        </span>{' '}
        <bdi dir="auto">{reason}</bdi>
      </p>
      {sheet.by !== 'owner' && ownTaught.length ? (
        <p className="mt-2 text-sm text-ink-muted" data-testid="smart-sheet-taught">
          {t('smart.taughtColumns', { count: ownTaught.length })}{' '}
          <bdi dir="auto">{ownTaught.join(', ')}</bdi>
        </p>
      ) : null}
      {sheet.by !== 'owner' && sheet.taught?.others?.length ? (
        <p className="mt-2 text-sm text-ink-muted" data-testid="smart-sheet-shared">
          {t('smart.sharedColumns', { count: sheet.taught.others.length })}{' '}
          <bdi dir="auto">{sheet.taught.others.join(', ')}</bdi>
        </p>
      ) : null}
      {elsewhere.length ? (
        <div className="mt-2 text-sm" data-testid="smart-sheet-elsewhere">
          <p className="font-medium">{t('smart.elsewhere.title')}</p>
          <ul className="mt-1 space-y-0.5">
            {elsewhere.map(([col, place]) => (
              <li key={col} className="flex flex-wrap gap-x-2">
                <bdi dir="auto">{sheet.headers[Number(col)]}</bdi>
                <span className="text-ink-muted">
                  {t(`smart.place.${place}`)}
                  {' · '}
                  {t(`smart.elsewhere.${IMPORT_CATALOG[place].status}`)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {sheet.kind !== 'skip' && sheet.rowsRead !== undefined ? <RowFacts sheet={sheet} /> : null}
      {missing.length ? (
        <p className="mt-2 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger-ink" role="alert">
          {t('preview.missing', {
            fields: missing.map((f) => t(`fields.${f}`)).join(', '),
          })}
        </p>
      ) : null}
      <ActionForm
        action={saveSmartSheetAction}
        key={`kind-${sheet.kind}`}
        testId={`smart-kind-${sheet.key}`}
        className="mt-3"
      >
        <input type="hidden" name="base" value={base} />
        <input type="hidden" name="importId" value={importId} />
        <input type="hidden" name="sheet" value={sheet.key} />
        <input type="hidden" name="edit" value="kind" />
        <div className="flex flex-wrap items-end gap-2">
          <SelectField
            name="kind"
            label={t('smart.kindLabel')}
            options={kindOptions}
            defaultValue={sheet.kind}
            data-testid={`smart-kind-select-${sheet.key}`}
          />
          <SubmitButton variant="secondary" data-testid={`smart-kind-save-${sheet.key}`}>
            {t('smart.kindSave')}
          </SubmitButton>
        </div>
      </ActionForm>
      {sheet.kind !== 'skip' ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-brand-ink">
            {t('smart.columnsTitle')}
          </summary>
          <ActionForm
            action={saveSmartSheetAction}
            key={JSON.stringify(sheet.mapping)}
            testId={`smart-columns-${sheet.key}`}
            className="mt-2"
          >
            <input type="hidden" name="base" value={base} />
            <input type="hidden" name="importId" value={importId} />
            <input type="hidden" name="sheet" value={sheet.key} />
            <input type="hidden" name="kind" value={sheet.kind} />
            <input type="hidden" name="edit" value="columns" />
            <div className="grid gap-3 sm:grid-cols-2">
              {sheet.headers.map((h, i) => (
                <div key={i} className="rounded-2xl border border-line/70 bg-surface/50 p-3">
                  <SelectField
                    name={`col_${i}`}
                    label={h}
                    hint={samples(i).join(' · ') || t('columns.empty')}
                    includeEmpty={t('columns.skip')}
                    options={IMPORT_FIELDS[sheet.kind as ImportKind].map((f) => ({
                      value: f,
                      label: t(`fields.${f}`),
                    }))}
                    defaultValue={sheet.mapping[String(i)] ?? ''}
                  />
                </div>
              ))}
            </div>
            <div>
              <SubmitButton variant="secondary">{t('columns.save')}</SubmitButton>
            </div>
          </ActionForm>
        </details>
      ) : null}
    </Card>
  );
}

/** The review screen: what the system found in plain words, each sheet, the problems, and saving it all. */
export async function SmartDraft({ base, id }: { base: Base; id: string }) {
  const t = await getTranslations('imports');
  const session = await getSession();
  const kinds = SMART_KINDS_BY_VERTICAL[session?.vertical ?? 'swim'];
  const { run, plan, setup, sync } = await withSession((tx) => previewSmartImport(tx, id));
  const missing = new Map(plan.sheets.map((s) => [s.key, s.missing as string[]]));
  const tt = plan.totals;
  const people = tt.families + tt.divers + tt.staff + tt.mandates;
  const found = [
    tt.families ? t('smart.found.families', { count: tt.families }) : null,
    tt.children ? t('smart.found.children', { count: tt.children }) : null,
    tt.divers ? t('smart.found.divers', { count: tt.divers }) : null,
    tt.staff ? t('smart.found.staff', { count: tt.staff }) : null,
    tt.mandates ? t('smart.found.mandates', { count: tt.mandates }) : null,
  ].filter(Boolean);
  const optIn = kinds.some(
    (k) => k !== 'staff' && k !== 'mandates' && (plan.plans[k]?.records ?? 0) > 0,
  );
  const opening =
    setup?.groups.filter((g) => !g.groupId && !g.off && g.missing.length === 0).length ?? 0;
  const kept = run.keepApart
    .filter((key) => !key.startsWith('move:'))
    .map((key) => {
      const at = refOf(plan.refs.families ?? [], Number(key.split(':')[1]));
      return { key, sheet: at.sheet, row: at.row };
    });
  return (
    <>
      <PageHeader title={t('smart.draftTitle')} subtitle={run.fileName ?? undefined} />
      <div className="flex flex-col gap-4" data-testid="smart-draft">
        <Card>
          <CardTitle>{t('smart.summaryTitle')}</CardTitle>
          <p className="text-base" data-testid="smart-summary">
            {found.length
              ? t('smart.found.lead', {
                  sheets: run.sheets.length,
                  list: found.join(', '),
                })
              : t('smart.found.nothing', { sheets: run.sheets.length })}
          </p>
          <ul className="mt-2 flex flex-col gap-1 text-sm text-ink-muted">
            {tt.linked ? <li>{t('smart.found.linked', { count: tt.linked })}</li> : null}
            {opening ? <li>{t('smart.found.groups', { count: opening })}</li> : null}
            {tt.waitlist ? (
              <li data-testid="smart-waitlist">
                {t('smart.found.waitlist', { count: tt.waitlist })}
              </li>
            ) : null}
            {tt.ageDob ? (
              <li data-testid="smart-age-dob">{t('smart.found.ageDob', { count: tt.ageDob })}</li>
            ) : null}
            {tt.paid ? (
              <li data-testid="smart-paid">{t('smart.found.paid', { count: tt.paid })}</li>
            ) : null}
            {tt.mandates ? (
              <li data-testid="smart-mandates">
                {t('smart.found.mandatesNote', { count: tt.mandates })}
              </li>
            ) : null}
            {tt.balanceAgorot ? (
              <li>
                {t('smart.found.balance')} <Money agorot={agorot(tt.balanceAgorot)} />
              </li>
            ) : null}
            {(plan.subscriptions ?? []).length ? (
              <li data-testid="smart-subscriptions">
                {t('smart.found.subscriptions')}
                <ul className="ms-4 list-disc">
                  {(plan.subscriptions ?? []).map((sub, i) => (
                    <li key={i}>
                      {sub.label ?? t('smart.found.subscriptionNoName')} ·{' '}
                      {t('smart.found.subscriptionChildren', { count: sub.children })}
                      {sub.amountAgorot !== null ? (
                        <>
                          {' · '}
                          <Money agorot={agorot(sub.amountAgorot)} />
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </li>
            ) : null}
            {tt.skippedRows ? (
              <li className="text-danger-ink">
                {t('smart.found.skippedRows', { count: tt.skippedRows })}
              </li>
            ) : null}
            {tt.skippedSheets ? (
              <li>{t('smart.found.skippedSheets', { count: tt.skippedSheets })}</li>
            ) : null}
          </ul>
          <p className="mt-3 text-sm text-ink-muted">{t('smart.reviewHint')}</p>
        </Card>

        <SmartSyncCard base={base} importId={run.id} sync={sync} refs={plan.refs.families ?? []} />

        <ImportQuestions base={base} importId={run.id} />

        {run.sheets.map((s) => (
          <SheetCard
            key={s.key}
            base={base}
            importId={run.id}
            sheet={s}
            kinds={kinds}
            missing={missing.get(s.key) ?? []}
          />
        ))}

        <SmartSetup base={base} importId={run.id} setup={setup} />

        <SmartJoins
          base={base}
          importId={run.id}
          merges={plan.merges}
          kept={kept}
          sheets={run.sheets}
        />

        <Card>
          <CardTitle>{t('smart.issuesTitle')}</CardTitle>
          <SmartIssues
            issues={plan.issues.filter((i) => !JOIN_CODES.has(i.code))}
            sheets={run.sheets}
          />
        </Card>

        <Card>
          <CardTitle>{t('commit.title')}</CardTitle>
          <ActionForm action={commitSmartImportAction} testId="smart-commit">
            <input type="hidden" name="base" value={base} />
            <input type="hidden" name="importId" value={run.id} />
            {optIn ? <CheckboxField name="whatsappOptIn" label={t('commit.optIn')} /> : null}
            <p className="text-sm text-ink-muted">
              {t('commit.hint', { hours: IMPORT_UNDO_HOURS })}
            </p>
            <div>
              <SubmitButton disabled={people === 0} data-testid="smart-commit-submit">
                {t('smart.commit', { list: found.join(', ') || '0' })}
              </SubmitButton>
            </div>
          </ActionForm>
          <div className="mt-3">
            <ActionButton
              action={discardSmartImportAction}
              fields={{ base, importId: run.id }}
              variant="ghost"
              data-testid="smart-discard"
            >
              {t('commit.discard')}
            </ActionButton>
          </div>
        </Card>
      </div>
    </>
  );
}

/** A saved smart import: what came in from which sheet, taking it back, and new standing orders. */
export async function SmartDone({ base, run }: { base: Base; run: SmartRun }) {
  const t = await getTranslations('imports');
  const format = await getFormatter();
  const mandates =
    run.status === 'succeeded' && (run.created.households?.length ?? 0) > 0
      ? await withSession((tx) => importMandates(tx, run.id))
      : [];
  const s = run.stats;
  const undoBy = run.committedAt
    ? new Date(run.committedAt.getTime() + IMPORT_UNDO_HOURS * 3_600_000)
    : null;
  const line = (key: string, count: number | undefined) =>
    count ? <li>{t(`smart.found.${key}`, { count })}</li> : null;
  return (
    <>
      <PageHeader title={t('smart.doneTitle')} subtitle={run.fileName ?? undefined} />
      <div className="flex flex-col gap-4" data-testid="smart-done">
        <Card>
          <CardTitle
            aside={
              <Badge tone={run.status === 'succeeded' ? 'ok' : 'neutral'}>
                {t(`status.${run.status}`)}
              </Badge>
            }
          >
            {t('result.title')}
          </CardTitle>
          <ul className="flex flex-col gap-1 text-sm" data-testid="smart-result">
            {line('families', s.families)}
            {line('linked', s.linked)}
            {line('groupsOpened', s.groupsOpened)}
            {line('venuesOpened', s.venuesOpened)}
            {line('children', s.children)}
            {line('divers', s.divers)}
            {line('staff', s.staff)}
            {s.placed ? <li>{t('result.placed', { count: s.placed })}</li> : null}
            {s.balanceAgorot ? (
              <li>
                {t('result.balance')} <Money agorot={agorot(s.balanceAgorot)} />
              </li>
            ) : null}
            {s.skippedRows ? (
              <li className="text-danger-ink">{t('result.skipped', { count: s.skippedRows })}</li>
            ) : null}
            {run.status === 'undone' ? (
              <li className="text-ink-muted">
                {t('result.undone', { removed: s.removed ?? 0, kept: s.kept ?? 0 })}
              </li>
            ) : null}
          </ul>
          <ul className="mt-3 flex flex-col gap-1 text-sm text-ink-muted">
            {run.sheets.map((sh) => (
              <li key={sh.key}>
                <bdi dir="auto">{sheetTitle(sh)}</bdi>:{' '}
                {t(`smart.kind.${sh.kind as SmartSheetKind}`)}
              </li>
            ))}
          </ul>
          {run.canUndo && undoBy ? (
            <div className="mt-4 flex flex-col gap-1">
              <ActionButton
                action={undoSmartImportAction}
                fields={{ base, importId: run.id }}
                variant="secondary"
                data-testid="smart-undo"
              >
                {t('undo')}
              </ActionButton>
              <p className="text-xs text-ink-muted">
                {t('undoHint', {
                  until: format.dateTime(undoBy, { dateStyle: 'short', timeStyle: 'short' }),
                })}
              </p>
            </div>
          ) : null}
        </Card>

        {run.report.length ? (
          <Card>
            <CardTitle>{t('result.issues')}</CardTitle>
            <SmartIssues issues={run.report} sheets={run.sheets} />
          </Card>
        ) : null}

        {run.status === 'succeeded' ? (
          <ImportNext base={base} importId={run.id} created={run.created} />
        ) : null}

        <MandatesCard base={base} importId={run.id} mandates={mandates} />

        <div>
          <Link href={base} className="text-sm font-medium text-brand-ink">
            {t('back')}
          </Link>
        </div>
      </div>
    </>
  );
}

/** What Claude read in the rows themselves (stage ב׳ 1b): each place with how many rows told it and a few examples. */
async function RowFacts({ sheet }: { sheet: SmartSheet }) {
  const t = await getTranslations('imports.smart');
  const summary = factSummary(sheet);
  const counts = { read: sheet.rowsRead ?? 0, total: sheet.rows.length };
  return (
    <div className="mt-2 text-sm" data-testid="smart-sheet-rowfacts">
      {summary.length ? (
        <>
          <p className="font-medium">{t('rowFacts.title', counts)}</p>
          <ul className="mt-1 space-y-1">
            {summary.map((s) => (
              <li key={s.place}>
                <span>
                  {t('rowFacts.place', { place: t(`place.${s.place}`), count: s.rows })}
                  {' · '}
                  <span className="text-ink-muted">
                    {t(`elsewhere.${IMPORT_CATALOG[s.place].status}`)}
                  </span>
                </span>
                <ul className="ms-4 text-ink-muted">
                  {s.examples.map((e, i) => (
                    <li key={i}>
                      <bdi dir="auto">{t('rowFacts.example', e)}</bdi>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-ink-muted">{t('rowFacts.none', counts)}</p>
      )}
      <p className="mt-1 text-xs text-ink-muted">{t('rowFacts.note')}</p>
    </div>
  );
}
