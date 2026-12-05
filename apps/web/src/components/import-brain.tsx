import { getTranslations } from 'next-intl/server';
import type { ModuleActionRow } from '@rswim/domain-copilot';
import { importBrainActions, importNeeds, type ImportCreated } from '@rswim/domain-imports';
import { Badge, Card, CardTitle } from '@rswim/ui';
import { withSession } from '@/lib/db';
import { importBrainAction } from '@/lib/import-actions';
import { ActionButton } from './form';
import type { Base } from './import-mandates';

type Tone = 'ok' | 'warn' | 'neutral' | 'danger';

/** The two answers to one of the brain's questions, or its follow-up's "send" / "not now". */
async function Answers({
  base,
  importId,
  action,
  yes,
  no,
}: {
  base: Base;
  importId: string;
  action: ModuleActionRow;
  yes: string;
  no: string;
}) {
  return (
    <span className="flex shrink-0 gap-1">
      <ActionButton
        action={importBrainAction}
        fields={{ base, importId, actionId: action.id, answer: 'yes' }}
        variant="secondary"
        data-testid={`import-brain-yes-${action.ref}`}
      >
        {yes}
      </ActionButton>
      <ActionButton
        action={importBrainAction}
        fields={{ base, importId, actionId: action.id, answer: 'no' }}
        variant="ghost"
        data-testid={`import-brain-no-${action.ref}`}
      >
        {no}
      </ActionButton>
    </span>
  );
}

/** What the draft guessed without being sure: yes keeps it, no undoes it (the owner's WhatsApp gets the same). */
export async function ImportQuestions({ base, importId }: { base: Base; importId: string }) {
  const questions = (await withSession((tx) => importBrainActions(tx, importId))).filter(
    (a) => a.kind === 'import_question',
  );
  if (questions.length === 0) return null;
  const t = await getTranslations();
  const state = (a: ModuleActionRow): [string, Tone] =>
    a.status === 'confirmed'
      ? [t('imports.smart.brain.answeredYes'), 'ok']
      : a.status === 'dismissed'
        ? [t('imports.smart.brain.answeredNo'), 'neutral']
        : [t('imports.smart.brain.closed'), 'neutral'];
  return (
    <Card>
      <CardTitle>{t('imports.smart.brain.title')}</CardTitle>
      <p className="mb-2 text-sm text-ink-muted">{t('imports.smart.brain.hint')}</p>
      <ul
        className="flex flex-col rounded-xl border border-line text-sm"
        data-testid="import-questions"
      >
        {questions.map((a) => {
          const [label, tone] = state(a);
          return (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 py-2 last:border-b-0"
            >
              <span className="shrink-0 text-ink-muted" dir="ltr">
                #{a.ref}
              </span>
              <span className="grow" dir="auto">
                {t(a.summary.code, a.summary.params)}
              </span>
              {a.status === 'proposed' ? (
                <Answers
                  base={base}
                  importId={importId}
                  action={a}
                  yes={t('imports.smart.brain.yes')}
                  no={t('imports.smart.brain.no')}
                />
              ) : (
                <Badge tone={tone}>{label}</Badge>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** After saving: the brain's proposed next steps, and what the import still lacks. */
export async function ImportNext({
  base,
  importId,
  created,
}: {
  base: Base;
  importId: string;
  created: ImportCreated;
}) {
  const [actions, needs] = await withSession(async (tx) => [
    (await importBrainActions(tx, importId)).filter((a) => a.kind === 'import_followup'),
    await importNeeds(tx, created),
  ]);
  const t = await getTranslations();
  const state = (a: ModuleActionRow): [string, Tone] => {
    if (a.status === 'confirmed') {
      const sent = (a.result as { sent?: number } | null)?.sent ?? 0;
      return [t('imports.smart.brain.sent', { count: sent }), 'ok'];
    }
    if (a.status === 'dismissed') return [t('imports.smart.brain.dropped'), 'neutral'];
    if (a.status === 'failed') return [t('imports.smart.brain.failed'), 'danger'];
    return [t('imports.smart.brain.waiting'), 'warn'];
  };
  const lines = (
    [
      ['noPhone', needs.noPhone],
      ['noGroup', needs.noGroup],
      ['idleStaff', needs.idleStaff],
    ] as const
  ).filter(([, n]) => n.count > 0);
  return (
    <>
      {actions.length ? (
        <Card>
          <CardTitle>{t('imports.smart.brain.next')}</CardTitle>
          <p className="mb-2 text-sm text-ink-muted">{t('imports.smart.brain.nextHint')}</p>
          <ul
            className="flex flex-col rounded-xl border border-line text-sm"
            data-testid="import-next"
          >
            {actions.map((a) => {
              const [label, tone] = state(a);
              return (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 py-2 last:border-b-0"
                >
                  <span className="grow" dir="auto">
                    {t(a.summary.code, a.summary.params)}
                  </span>
                  {a.status === 'proposed' ? (
                    <Answers
                      base={base}
                      importId={importId}
                      action={a}
                      yes={t('imports.smart.brain.send')}
                      no={t('imports.smart.brain.skip')}
                    />
                  ) : (
                    <Badge tone={tone}>{label}</Badge>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-ink-muted">{t('imports.smart.brain.journal')}</p>
        </Card>
      ) : null}
      <Card>
        <CardTitle>{t('imports.smart.brain.missing')}</CardTitle>
        {lines.length ? (
          <>
            <p className="mb-2 text-sm text-ink-muted">{t('imports.smart.brain.missingHint')}</p>
            <ul className="flex flex-col gap-1 text-sm" data-testid="import-missing">
              {lines.map(([key, n]) => (
                <li key={key}>
                  <span className="font-medium">
                    {t(`imports.smart.brain.${key}`, { count: n.count })}
                  </span>
                  {n.names.length ? (
                    <span className="text-ink-muted" dir="auto">
                      {': '}
                      {n.names.join(', ')}
                      {n.count > n.names.length ? '…' : ''}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-sm text-ink-muted" data-testid="import-missing">
            {t('imports.smart.brain.nothingMissing')}
          </p>
        )}
      </Card>
    </>
  );
}
