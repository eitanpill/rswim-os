import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { BOT_MODES, type BotMode } from '@rswim/contracts';
import { botSetup } from '@rswim/domain-comms';
import { Badge, buttonVariants, Card, CardTitle, cn } from '@rswim/ui';
import { AutoRefresh } from '@/components/auto-refresh';
import { icons } from '@/components/icons';
import { ActionButton, ActionForm, CheckboxField, SubmitButton } from '@/components/form';
import { withSession } from '@/lib/db';
import { markPersonalReviewedAction, setBotAudienceAction, setBotModeAction } from './actions';

/** The two surfaces the screen lives on, and where its links lead. */
const LINKS = {
  admin: {
    chats: '/admin/messages/chats',
    personal: '/admin/messages/chats/personal',
    whatsapp: '/admin/integrations/whatsapp',
    ghl: '/admin/integrations/ghl',
    knowledge: '/admin/messages/bot',
    brain: '/admin/brain',
    connections: '/admin/connections',
  },
  dive: {
    chats: '/dive/chats',
    personal: '/dive/chats/personal',
    whatsapp: '/dive/whatsapp',
    ghl: '/dive/ghl',
    knowledge: null,
    brain: null,
    connections: '/dive/connections',
  },
} as const;
export type BotSurface = keyof typeof LINKS;

const TIME = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem',
  day: 'numeric',
  month: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const STATE_CARD: Record<BotMode, string> = {
  off: 'border-line',
  suggest: 'border-warn bg-warn/10',
  live: 'border-ok/60 bg-ok/10',
};
const STATE_TONE: Record<BotMode, 'neutral' | 'warn' | 'ok'> = {
  off: 'neutral',
  suggest: 'warn',
  live: 'ok',
};

function Step({
  done,
  next,
  n,
  title,
  hint,
  children,
  testId,
  labels,
}: {
  done: boolean;
  /** The first step not done yet: the one the owner does now. */
  next: boolean;
  /** The step's number, shown until it is done. */
  n: number;
  title: string;
  hint: string;
  children?: React.ReactNode;
  testId: string;
  labels: { done: string; todo: string; next: string };
}) {
  return (
    <li
      className={cn(
        'flex gap-3 rounded-2xl',
        next ? 'border-2 border-brand-500 bg-brand-50 p-3' : done ? 'px-3 py-1.5' : 'p-3',
      )}
      data-testid={testId}
      data-done={done ? 'yes' : 'no'}
      data-next={next ? 'yes' : 'no'}
      aria-current={next ? 'step' : undefined}
    >
      <span
        aria-label={done ? labels.done : labels.todo}
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full text-sm font-bold [&_svg]:size-4',
          done
            ? 'size-7 bg-ok-strong text-white'
            : next
              ? 'size-8 bg-brand-600 text-white'
              : 'size-8 border-2 border-line text-ink-muted',
        )}
      >
        {done ? icons.check : n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {done ? (
          <p className="text-sm">
            <span className="font-medium">{title}</span>{' '}
            <span className="text-ink-muted">· {hint}</span>
          </p>
        ) : (
          <div>
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              {title}
              {next ? <Badge className="bg-brand-600 text-white">{labels.next}</Badge> : null}
            </p>
            <p className="text-sm text-ink-muted">{hint}</p>
          </div>
        )}
        {children && !done ? (
          <div className="flex flex-wrap items-center gap-2">{children}</div>
        ) : null}
      </div>
    </li>
  );
}

/** A small yes/no chip for whom the bot answers. */
function Chip({
  on,
  children,
  testId,
}: {
  on: boolean;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <dd
      data-testid={testId}
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-medium [&_svg]:size-3.5',
        on ? 'bg-ok/15 text-ok-ink' : 'bg-line/60 text-ink-muted',
      )}
    >
      {on ? icons.check : null}
      {children}
    </dd>
  );
}

/**
 * The bot in one place: what it does now in plain words, one switch (off / suggests only / answers alone), whom it
 * answers, and the steps before it answers real customers. The owner changes it; the rest of the office reads it.
 */
export async function BotSetup({
  surface,
  owner,
  header,
}: {
  surface: BotSurface;
  owner: boolean;
  header: React.ReactNode;
}) {
  const t = await getTranslations('botSetup');
  const v = await withSession((tx) => botSetup(tx));
  const links = LINKS[surface];
  const state = v.rules.mode;
  const familiesLabel = surface === 'dive' ? t('divers') : t('families');
  const yesNo = (b: boolean) => (b ? t('yes') : t('no'));
  const stepLabels = { done: t('step.done'), todo: t('step.todo'), next: t('step.next') };

  const testWaiting = v.channel !== 'none' && v.lastInboundAt === null;
  const steps = [
    { key: 'connect', done: v.channel !== 'none' },
    { key: 'test', done: v.lastInboundAt !== null },
    { key: 'personal', done: v.personalReviewedAt !== null },
    ...(links.knowledge ? [{ key: 'knowledge', done: v.knowledgeCount >= 3 }] : []),
    { key: 'trial', done: v.mode !== 'off' },
    { key: 'live', done: v.rules.mode === 'live' },
  ];
  const nextKey = steps.find((s) => !s.done)?.key ?? null;
  const allDone = nextKey === null;
  const at = (key: string) => ({
    n: steps.findIndex((s) => s.key === key) + 1,
    done: steps.find((s) => s.key === key)?.done ?? false,
    next: nextKey === key,
    labels: stepLabels,
  });

  const stepsCard = (
    <Card data-testid="bot-steps" data-next={nextKey ?? 'none'}>
      <CardTitle
        aside={
          <span className="text-sm text-ink-muted">
            {t('stepsDone', { done: steps.filter((s) => s.done).length, total: steps.length })}
          </span>
        }
      >
        {allDone ? t('stepsTitleDone') : t('stepsTitle')}
      </CardTitle>
      {!allDone ? <p className="mt-1 text-sm text-ink-muted">{t('stepsHint')}</p> : null}
      <ol className="mt-3 flex flex-col gap-2">
        <Step
          testId="bot-step-connect"
          {...at('connect')}
          title={t('step.connect')}
          hint={v.channel === 'none' ? t('step.connectHint') : t(`step.connected.${v.channel}`)}
        >
          <Link
            href={links.whatsapp}
            className={buttonVariants({
              size: 'sm',
              variant: nextKey === 'connect' ? 'primary' : 'secondary',
            })}
          >
            {t('step.connectLink')}
          </Link>
        </Step>
        <Step
          testId="bot-step-test"
          {...at('test')}
          title={t('step.test')}
          hint={
            v.lastInboundAt
              ? t('step.testDone', { when: TIME.format(v.lastInboundAt) })
              : testWaiting
                ? t('step.testWaiting')
                : t('step.testHint')
          }
        >
          {testWaiting ? <AutoRefresh seconds={10} forMinutes={10} /> : null}
          <Link href={links.chats} className={buttonVariants({ size: 'sm', variant: 'secondary' })}>
            {t('toChats')}
          </Link>
        </Step>
        <Step
          testId="bot-step-personal"
          {...at('personal')}
          title={t('step.personal')}
          hint={
            v.personalReviewedAt
              ? t('step.personalReviewed', {
                  when: TIME.format(v.personalReviewedAt),
                  n: v.personalCount,
                })
              : t('step.personalHint', { n: v.personalCount })
          }
        >
          <Link
            href={links.personal}
            className={buttonVariants({ size: 'sm', variant: 'secondary' })}
          >
            {t('step.personalLink')}
          </Link>
          {owner ? (
            <ActionButton
              action={markPersonalReviewedAction}
              size="sm"
              data-testid="bot-personal-reviewed"
            >
              {t('step.personalDone')}
            </ActionButton>
          ) : null}
        </Step>
        {links.knowledge ? (
          <Step
            testId="bot-step-knowledge"
            {...at('knowledge')}
            title={t('step.knowledge')}
            hint={t('step.knowledgeHint', { n: v.knowledgeCount })}
          >
            <Link
              href={links.knowledge}
              className={buttonVariants({
                size: 'sm',
                variant: nextKey === 'knowledge' ? 'primary' : 'secondary',
              })}
            >
              {t('step.knowledgeLink')}
            </Link>
          </Step>
        ) : null}
        <Step
          testId="bot-step-trial"
          {...at('trial')}
          title={t('step.trial')}
          hint={t('step.trialHint')}
        >
          {owner ? (
            <ActionButton
              action={setBotModeAction}
              fields={{ mode: 'suggest' }}
              size="sm"
              data-testid="bot-step-trial-start"
            >
              {t('step.trialStart')}
            </ActionButton>
          ) : null}
        </Step>
        <Step
          testId="bot-step-live"
          {...at('live')}
          title={t('step.live')}
          hint={
            v.suggestionsWaiting > 0
              ? t('step.liveWaiting', { n: v.suggestionsWaiting })
              : t('step.liveHint')
          }
        >
          {owner && v.mode !== 'off' ? (
            <ActionButton
              action={setBotModeAction}
              fields={{ mode: 'live' }}
              size="sm"
              variant="secondary"
              confirm={t('liveConfirm')}
              data-testid="bot-step-live-go"
            >
              {t('step.liveGo')}
            </ActionButton>
          ) : null}
        </Step>
      </ol>
    </Card>
  );

  return (
    <>
      {header}
      <div className="flex flex-col gap-4" data-testid="bot-setup" data-mode={state}>
        <Card className={cn('border-2', STATE_CARD[state])} data-testid="bot-state">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                'flex size-12 shrink-0 items-center justify-center rounded-2xl [&_svg]:size-6',
                state === 'live'
                  ? 'bg-ok-strong text-white'
                  : state === 'suggest'
                    ? 'bg-warn/25 text-warn-ink'
                    : 'bg-line/60 text-ink-muted',
              )}
              aria-hidden
            >
              {icons.bot}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold">{t(`state.${state}`)}</h2>
                <Badge tone={STATE_TONE[state]}>{t(`mode.${state}`)}</Badge>
              </div>
              <p className="mt-1 text-sm text-ink-muted">{t(`stateHint.${state}`)}</p>
            </div>
          </div>
          <dl className="mt-3 flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <dt className="text-ink-muted">{t('answers')}</dt>
              <Chip on={v.rules.botEnabled} testId="bot-state-families">
                {familiesLabel}: {yesNo(v.rules.botEnabled)}
              </Chip>
              <Chip on={v.rules.leadBotEnabled} testId="bot-state-leads">
                {t('leads')}: {yesNo(v.rules.leadBotEnabled)}
              </Chip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <dt className="text-ink-muted">{t('channel.label')}</dt>
              <Chip on={v.channel !== 'none'} testId="bot-state-channel">
                {t(`channel.${v.channel}`)}
              </Chip>
            </div>
          </dl>
          {v.channel === 'none' ? (
            <p className="mt-3 text-sm font-medium text-warn-ink">{t('noChannel')}</p>
          ) : null}
          {v.mode === 'live' && v.bridge === 'shadow' ? (
            <p className="mt-3 text-sm text-warn-ink">{t('bridgeShadow')}</p>
          ) : null}
          {v.suggestionsWaiting > 0 || v.messagesWaiting > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <p className="text-sm font-semibold" data-testid="bot-state-waiting">
                {v.suggestionsWaiting > 0
                  ? t('suggestionsWaiting', { n: v.suggestionsWaiting })
                  : t('messagesWaiting', { n: v.messagesWaiting })}
              </p>
              <Link href={links.chats} className={buttonVariants({ size: 'sm' })}>
                {t('toChats')}
              </Link>
            </div>
          ) : (
            <p className="mt-3">
              <Link href={links.chats} className="text-sm text-brand-ink underline">
                {t('toChats')}
              </Link>
            </p>
          )}
        </Card>

        {!allDone ? stepsCard : null}

        <Card data-testid="bot-mode">
          <CardTitle>{t('modeTitle')}</CardTitle>
          <p className="mt-1 text-sm text-ink-muted">{t('modeHint')}</p>
          {!owner ? <p className="mt-2 text-sm text-ink-muted">{t('ownerOnly')}</p> : null}
          <ul className="mt-3 flex flex-col gap-2">
            {BOT_MODES.map((m) => {
              const current = v.mode === m;
              return (
                <li
                  key={m}
                  className={cn(
                    'flex items-center gap-3 rounded-2xl border p-3',
                    current ? 'border-2 border-brand-500 bg-brand-50' : 'border-line',
                  )}
                  data-testid={`bot-mode-${m}`}
                  data-current={current ? 'yes' : 'no'}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full border-2',
                      current ? 'border-brand-600' : 'border-line',
                    )}
                  >
                    {current ? <span className="size-2.5 rounded-full bg-brand-600" /> : null}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{t(`mode.${m}`)}</p>
                    <p className="text-sm text-ink-muted">{t(`modeDesc.${m}`)}</p>
                  </div>
                  {current ? (
                    <Badge tone="ok" className="shrink-0">
                      {t('current')}
                    </Badge>
                  ) : owner ? (
                    <ActionButton
                      action={setBotModeAction}
                      fields={{ mode: m }}
                      size="sm"
                      variant={m === 'suggest' ? 'primary' : 'secondary'}
                      confirm={m === 'live' ? t('liveConfirm') : undefined}
                      data-testid={`bot-mode-${m}-choose`}
                    >
                      {t('choose')}
                    </ActionButton>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card data-testid="bot-audience">
          <CardTitle>{t('audienceTitle')}</CardTitle>
          <p className="mt-1 text-sm text-ink-muted">{t('audienceHint')}</p>
          {owner ? (
            <ActionForm action={setBotAudienceAction} testId="bot-audience-form">
              <div>
                <CheckboxField name="families" label={familiesLabel} defaultChecked={v.families} />
                <p className="ms-8 text-xs text-ink-muted">
                  {surface === 'dive' ? t('diversHint') : t('familiesHint')}
                </p>
              </div>
              {v.personalReviewedAt || v.leads ? (
                <div>
                  <CheckboxField name="leads" label={t('leads')} defaultChecked={v.leads} />
                  <p className="ms-8 text-xs text-ink-muted">{t('leadsHint')}</p>
                </div>
              ) : (
                <p
                  className="flex items-start gap-2 rounded-xl bg-warn/10 p-2 text-sm text-warn-ink [&_svg]:size-4 [&_svg]:shrink-0"
                  data-testid="bot-leads-locked"
                >
                  {icons.lock}
                  <span>{t('leadsLocked')}</span>
                </p>
              )}
              <div>
                <SubmitButton>{t('saveAudience')}</SubmitButton>
              </div>
            </ActionForm>
          ) : (
            <p className="mt-2 text-sm">
              {familiesLabel}: {yesNo(v.families)} · {t('leads')}: {yesNo(v.leads)}
            </p>
          )}
        </Card>

        {allDone ? stepsCard : null}

        <Card className="p-0">
          <details className="group">
            <summary className="min-h-tap flex cursor-pointer list-none items-center gap-2 p-4 font-semibold [&::-webkit-details-marker]:hidden [&_svg]:size-5">
              <span className="text-brand-ink">{icons.settings}</span>
              <span className="flex-1">{t('moreTitle')}</span>
              <span className="-rotate-90 text-ink-muted transition-transform group-open:rotate-90">
                {icons.chevron}
              </span>
            </summary>
            <ul className="flex flex-col gap-1 px-4 pb-3 text-sm">
              {links.knowledge ? (
                <li>
                  <Link
                    href={links.knowledge}
                    className="min-h-tap inline-block py-2 text-brand-ink underline"
                  >
                    {t('more.knowledge')}
                  </Link>
                </li>
              ) : null}
              {links.brain && owner ? (
                <li>
                  <Link
                    href={links.brain}
                    className="min-h-tap inline-block py-2 text-brand-ink underline"
                  >
                    {t('more.brain')}
                  </Link>
                </li>
              ) : null}
              {owner ? (
                <>
                  <li>
                    <Link
                      href={links.connections}
                      className="min-h-tap inline-block py-2 text-brand-ink underline"
                    >
                      {t('more.aiLevel')}
                    </Link>
                  </li>
                  <li>
                    <Link
                      href={links.whatsapp}
                      className="min-h-tap inline-block py-2 text-brand-ink underline"
                    >
                      {t('more.whatsapp')}
                    </Link>
                  </li>
                  <li>
                    <Link
                      href={links.ghl}
                      className="min-h-tap inline-block py-2 text-brand-ink underline"
                    >
                      {t('more.ghl')}
                    </Link>
                  </li>
                </>
              ) : null}
            </ul>
          </details>
        </Card>
      </div>
    </>
  );
}
