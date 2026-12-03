import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { BOT_MODES, type BotMode } from '@rswim/contracts';
import { botSetup } from '@rswim/domain-comms';
import { Badge, buttonVariants, Card, CardTitle, cn } from '@rswim/ui';
import { AutoRefresh } from '@/components/auto-refresh';
import { icons } from '@/components/icons';
import { ActionButton, ActionForm, SubmitButton } from '@/components/form';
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
const STATE_DOT: Record<BotMode, string> = {
  off: 'bg-ink-muted',
  suggest: 'bg-warn',
  live: 'bg-ok-strong',
};

/** How many of the steps are done, as a ring with the count in the middle. */
function ProgressRing({ done, total, label }: { done: number; total: number; label: string }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <span
      className="relative flex size-14 shrink-0 items-center justify-center"
      role="img"
      aria-label={label}
    >
      <svg viewBox="0 0 52 52" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="26" cy="26" r={r} fill="none" strokeWidth="5" className="stroke-line" />
        <circle
          cx="26"
          cy="26"
          r={r}
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          className="stroke-brand-600"
          strokeDasharray={`${(c * done) / Math.max(total, 1)} ${c}`}
        />
      </svg>
      <span className="flex flex-col items-center leading-none" aria-hidden>
        <span className="text-lg font-bold">{done}</span>
        <span className="text-[10px] text-ink-muted">/{total}</span>
      </span>
    </span>
  );
}

/** One audience row: icon, label and hint, and a switch (a checkbox drawn as a switch, posted with the form). */
function Toggle({
  name,
  icon,
  label,
  hint,
  defaultChecked,
}: {
  name: string;
  icon: React.ReactNode;
  label: string;
  hint: string;
  defaultChecked: boolean;
}) {
  return (
    <label className="flex min-h-tap cursor-pointer items-center gap-3 py-3">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-ink [&_svg]:size-5"
        aria-hidden
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-ink-muted">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        name={name}
        defaultChecked={defaultChecked}
        className="relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-line transition-colors before:absolute before:start-0.5 before:top-0.5 before:size-6 before:rounded-full before:bg-white before:shadow before:transition-transform checked:bg-brand-600 checked:before:translate-x-5 rtl:checked:before:-translate-x-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      />
    </label>
  );
}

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
  // A bot that is on but has no WhatsApp to read from answers nobody: say that rather than "answers by itself".
  const noChannel = state !== 'off' && v.channel === 'none';
  const shown = noChannel ? 'noChannel' : state;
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

  const doneCount = steps.filter((s) => s.done).length;
  const moreLinks = [
    links.knowledge ? { href: links.knowledge, label: t('more.knowledge') } : null,
    links.brain && owner ? { href: links.brain, label: t('more.brain') } : null,
    owner ? { href: links.connections, label: t('more.aiLevel') } : null,
    owner ? { href: links.whatsapp, label: t('more.whatsapp') } : null,
    owner ? { href: links.ghl, label: t('more.ghl') } : null,
  ].flatMap((l) => (l ? [l] : []));
  const stepNodes: Record<string, React.ReactNode> = {
    connect: (
      <Step
        key="connect"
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
    ),
    test: (
      <Step
        key="test"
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
    ),
    personal: (
      <Step
        key="personal"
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
    ),
    knowledge: links.knowledge ? (
      <Step
        key="knowledge"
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
    ) : null,
    trial: (
      <Step
        key="trial"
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
    ),
    live: (
      <Step
        key="live"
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
    ),
  };

  /** Only the next step is open; the others (done or later) fold into one line. */
  const stepsCard = (
    <Card data-testid="bot-steps" data-next={nextKey ?? 'none'}>
      <div className="flex items-center gap-3">
        <ProgressRing
          done={doneCount}
          total={steps.length}
          label={t('stepsDone', { done: doneCount, total: steps.length })}
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold">{allDone ? t('stepsTitleDone') : t('stepsTitle')}</h2>
          {!allDone ? <p className="text-sm text-ink-muted">{t('stepsHintShort')}</p> : null}
        </div>
      </div>
      {nextKey ? <ol className="mt-3 flex flex-col gap-2">{stepNodes[nextKey]}</ol> : null}
      <details className="group mt-2 border-t border-line pt-1" data-testid="bot-steps-rest">
        <summary className="min-h-tap flex cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden [&_svg]:size-4">
          <span className="text-ok-ink">{icons.check}</span>
          <span className="flex-1">
            {allDone
              ? t('stepsShowAll')
              : t('stepsFolded', { done: doneCount, later: steps.length - doneCount - 1 })}
          </span>
          <span className="-rotate-90 text-ink-muted transition-transform group-open:rotate-90">
            {icons.chevron}
          </span>
        </summary>
        <ol className="flex flex-col gap-1 pb-2">
          {steps.filter((s) => s.key !== nextKey).map((s) => stepNodes[s.key])}
        </ol>
      </details>
    </Card>
  );

  return (
    <>
      {header}
      <div className="flex flex-col gap-4" data-testid="bot-setup" data-mode={state}>
        <Card
          className={cn('border-2', noChannel ? STATE_CARD.suggest : STATE_CARD[state])}
          data-testid="bot-state"
          data-channel={v.channel}
        >
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className={cn(
                'size-3 shrink-0 rounded-full',
                noChannel ? STATE_DOT.suggest : STATE_DOT[state],
              )}
            />
            <h2 className="text-xl font-bold">{t(`state.${shown}`)}</h2>
          </div>
          <p className="mt-1 text-sm text-ink-muted">{t(`stateHint.${shown}`)}</p>

          <ul
            className="mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-line/50 p-1"
            data-testid="bot-mode"
            aria-label={t('modeTitle')}
          >
            {BOT_MODES.map((m) => {
              const current = v.mode === m;
              return (
                <li
                  key={m}
                  data-testid={`bot-mode-${m}`}
                  data-current={current ? 'yes' : 'no'}
                  className="flex"
                >
                  {current ? (
                    <span
                      aria-current="true"
                      className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-brand-600 px-2 text-sm font-semibold text-white shadow-sm"
                    >
                      {t(`mode.${m}`)}
                    </span>
                  ) : owner ? (
                    <ActionButton
                      action={setBotModeAction}
                      fields={{ mode: m }}
                      size="sm"
                      variant="ghost"
                      className="w-full bg-transparent font-medium text-ink-muted hover:bg-surface-raised"
                      confirm={m === 'live' ? t('liveConfirm') : undefined}
                      data-testid={`bot-mode-${m}-choose`}
                      title={t(`modeDesc.${m}`)}
                    >
                      {t(`mode.${m}`)}
                    </ActionButton>
                  ) : (
                    <span className="flex min-h-11 flex-1 items-center justify-center px-2 text-sm text-ink-muted">
                      {t(`mode.${m}`)}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {!owner ? <p className="mt-2 text-xs text-ink-muted">{t('ownerOnly')}</p> : null}

          <p
            className="mt-3 flex items-center gap-2 text-sm text-ink-muted [&_svg]:size-4 [&_svg]:shrink-0"
            data-testid="bot-state-channel"
          >
            {icons.plug}
            <span>
              {t('channel.label')}{' '}
              <span className="font-medium text-ink">{t(`channel.${v.channel}`)}</span>
            </span>
          </p>
          {v.channel === 'none' ? (
            <p className="mt-2 text-sm font-medium text-warn-ink">{t('noChannel')}</p>
          ) : null}
          {v.mode === 'live' && v.bridge === 'shadow' ? (
            <p className="mt-2 text-sm text-warn-ink">{t('bridgeShadow')}</p>
          ) : null}

          <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
            <span className="text-brand-ink [&_svg]:size-5" aria-hidden>
              {icons.chat}
            </span>
            <p className="min-w-0 flex-1 text-sm font-medium" data-testid="bot-state-waiting">
              {v.suggestionsWaiting > 0
                ? t('suggestionsWaiting', { n: v.suggestionsWaiting })
                : v.messagesWaiting > 0
                  ? t('messagesWaiting', { n: v.messagesWaiting })
                  : t('nothingWaiting')}
            </p>
            <Link
              href={links.chats}
              className={buttonVariants({
                size: 'sm',
                variant:
                  v.suggestionsWaiting > 0 || v.messagesWaiting > 0 ? 'primary' : 'secondary',
              })}
            >
              {t('toChatsShort')}
            </Link>
          </div>
        </Card>

        {!allDone ? stepsCard : null}

        <Card data-testid="bot-audience">
          <CardTitle>{t('audienceTitle')}</CardTitle>
          {owner ? (
            <ActionForm action={setBotAudienceAction} testId="bot-audience-form">
              <div className="flex flex-col divide-y divide-line">
                <Toggle
                  name="families"
                  icon={icons.families}
                  label={familiesLabel}
                  hint={surface === 'dive' ? t('diversHint') : t('familiesHint')}
                  defaultChecked={v.families}
                />
                {v.personalReviewedAt || v.leads ? (
                  <Toggle
                    name="leads"
                    icon={icons.userPlus}
                    label={t('leads')}
                    hint={t('leadsHint')}
                    defaultChecked={v.leads}
                  />
                ) : (
                  <p
                    className="flex items-start gap-2 py-3 text-sm text-warn-ink [&_svg]:size-4 [&_svg]:shrink-0"
                    data-testid="bot-leads-locked"
                  >
                    {icons.lock}
                    <span>{t('leadsLocked')}</span>
                  </p>
                )}
              </div>
              <p className="text-xs text-ink-muted">{t('audienceHint')}</p>
              <div>
                <SubmitButton size="sm">{t('saveAudience')}</SubmitButton>
              </div>
            </ActionForm>
          ) : (
            <dl className="mt-2 flex flex-wrap gap-2 text-sm">
              <Chip on={v.families} testId="bot-state-families">
                {familiesLabel}: {yesNo(v.families)}
              </Chip>
              <Chip on={v.leads} testId="bot-state-leads">
                {t('leads')}: {yesNo(v.leads)}
              </Chip>
            </dl>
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
            <ul className="flex flex-col divide-y divide-line px-4 pb-2 text-sm">
              {moreLinks.map((l) => (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    className="min-h-tap flex items-center gap-2 py-2 [&_svg]:size-4"
                  >
                    <span className="flex-1">{l.label}</span>
                    <span className="rotate-180 text-ink-muted">{icons.chevron}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      </div>
    </>
  );
}
