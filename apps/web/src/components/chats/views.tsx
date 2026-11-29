import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { displayPhoneIL } from '@rswim/contracts';
import { isDomainError } from '@rswim/domain-core';
import { listPersonalContacts } from '@rswim/domain-crm';
import {
  botPerformance,
  CHAT_FILTERS,
  getChat,
  listChats,
  type ChatFilter,
  type ChatRow,
} from '@rswim/domain-comms';
import { Badge, buttonVariants, Card, cn, EmptyState, StatTile } from '@rswim/ui';
import { ActionButton, ActionForm, Field, SubmitButton, TextareaField } from '@/components/form';
import { withSession } from '@/lib/db';
import {
  addPersonalContactAction,
  releaseChatAction,
  removePersonalContactAction,
  replyToChatAction,
  takeOverChatAction,
} from './actions';
import { dismissSuggestionAction, sendSuggestionAction } from '@/components/whatsapp/ghl-actions';

/** Where the conversations live: a swim school's messages, or a freediving club. */
export type ChatsBase = '/admin/messages/chats' | '/dive/chats';
type T = Awaited<ReturnType<typeof getTranslations>>;

const TIME = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem',
  day: 'numeric',
  month: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function chatFilter(raw: string | undefined): ChatFilter {
  return CHAT_FILTERS.find((f) => f === raw) ?? 'all';
}

/** A phone as the address bar carries it: digits only. */
const slug = (phone: string) => phone.replace(/\D/g, '');

function who(t: T, c: Pick<ChatRow, 'name' | 'kind' | 'phone'>): string {
  return c.name ?? (c.kind === 'staff' ? t('staff') : displayPhoneIL(c.phone));
}

/** The bot's month in four numbers, then every conversation with who holds it. */
export async function ChatsList({ base, filter }: { base: ChatsBase; filter: ChatFilter }) {
  const t = await getTranslations('chats');
  const { perf, chats } = await withSession(async (tx) => ({
    perf: await botPerformance(tx),
    chats: await listChats(tx, { filter }),
  }));
  return (
    <div className="flex flex-col gap-4">
      <section aria-label={t('perf.title')} data-testid="bot-performance">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <StatTile
            label={t('perf.alone')}
            value={perf.alonePercent === null ? '—' : `${perf.alonePercent}%`}
            hint={t('perf.aloneHint', { answered: perf.answered, total: perf.total })}
            tone="ok"
          />
          <StatTile
            label={t('perf.handedOff')}
            value={perf.handedOff}
            hint={
              perf.reasons[0]
                ? t('perf.topReason', { reason: t(`reason.${perf.reasons[0].reason}`) })
                : t('perf.noHandoffs')
            }
          />
          <StatTile
            label={t('perf.waiting')}
            value={perf.waiting}
            hint={t('perf.waitingHint')}
            tone={perf.waiting > 0 ? 'warn' : 'brand'}
          />
          <StatTile label={t('perf.held')} value={perf.held} hint={t('perf.heldHint')} />
        </div>
        <p className="mt-2 text-xs text-ink-muted">
          {t('perf.period')}
          {perf.bad > 0 ? ` · ${t('perf.bad', { n: perf.bad })}` : ''}
        </p>
      </section>

      <nav aria-label={t('filters')} className="flex flex-wrap gap-2 text-sm">
        {CHAT_FILTERS.map((f) => (
          <Link
            key={f}
            href={f === 'all' ? base : `${base}?show=${f}`}
            aria-current={f === filter ? 'page' : undefined}
            className={cn(
              'min-h-tap rounded-xl px-3 py-2',
              f === filter && 'bg-brand-50 font-semibold',
            )}
          >
            {t(`filter.${f}`)}
          </Link>
        ))}
        <Link
          href={`${base}/personal`}
          className="ms-auto min-h-tap rounded-xl px-3 py-2 text-ink-muted"
          data-testid="chats-personal-link"
        >
          {t('personal.link')}
        </Link>
      </nav>

      {chats.length === 0 ? (
        <Card>
          <EmptyState title={t(filter === 'all' ? 'empty' : 'emptyFilter')} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="chats">
          {chats.map((c) => (
            <li key={c.phone}>
              <Link
                href={`${base}/${slug(c.phone)}`}
                data-testid="chat"
                className="block rounded-2xl border border-line bg-surface-raised p-3 hover:border-brand-500"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{who(t, c)}</span>
                  <Badge>{t(`kind.${c.kind}`)}</Badge>
                  {c.held ? <Badge tone="warn">{t('heldBadge')}</Badge> : null}
                  {c.open > 0 ? (
                    <Badge tone="warn">{t('waitingBadge', { n: c.open })}</Badge>
                  ) : null}
                  {!c.held && c.bot === 'answered' ? (
                    <Badge tone="ok">{t('botAnswered')}</Badge>
                  ) : null}
                  <span className="ms-auto text-xs text-ink-muted">{TIME.format(c.lastAt)}</span>
                </span>
                <span className="mt-1 line-clamp-2 block text-sm text-ink-muted" dir="auto">
                  {c.lastDirection === 'out' ? `${t('us')}: ` : ''}
                  {c.lastBody}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One conversation: the whole thread, who holds it, and a reply box. */
export async function ChatView({ base, digits }: { base: ChatsBase; digits: string }) {
  if (!/^\d{8,15}$/.test(digits)) notFound();
  const phone = `+${digits}`;
  const t = await getTranslations('chats');
  const chat = await withSession((tx) => getChat(tx, phone)).catch((e: unknown) => {
    if (isDomainError(e)) notFound();
    throw e;
  });
  const held = chat.heldSince !== null;
  return (
    <div className="flex flex-col gap-4" data-testid="chat-view">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={base} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
          {t('back')}
        </Link>
        <h2 className="text-lg font-bold">{who(t, chat)}</h2>
        <Badge>{t(`kind.${chat.kind}`)}</Badge>
        {chat.name ? (
          <span dir="ltr" className="text-sm tabular-nums text-ink-muted">
            {displayPhoneIL(chat.phone)}
          </span>
        ) : null}
        {chat.householdId ? (
          <Link
            href={`/admin/families/${chat.householdId}`}
            className="text-sm text-brand-ink underline"
          >
            {t('familyCard')}
          </Link>
        ) : null}
      </div>

      <Card className={cn(held && 'border-warn')} data-testid="chat-hold">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">{held ? t('hold.on') : t('hold.off')}</p>
            <p className="text-sm text-ink-muted">
              {held
                ? t('hold.onHint', { when: TIME.format(chat.heldSince as Date) })
                : t('hold.offHint')}
            </p>
          </div>
          {held ? (
            <ActionButton
              action={releaseChatAction}
              fields={{ phone: chat.phone }}
              variant="secondary"
              data-testid="chat-release"
            >
              {t('hold.release')}
            </ActionButton>
          ) : (
            <ActionButton
              action={takeOverChatAction}
              fields={{ phone: chat.phone }}
              data-testid="chat-take"
            >
              {t('hold.take')}
            </ActionButton>
          )}
        </div>
      </Card>

      {chat.kind === 'lead' || chat.kind === 'unknown' ? (
        <Card data-testid="chat-personal" data-personal={chat.personal ? 'yes' : 'no'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">
                {chat.personal ? t('personal.on') : t('personal.off')}
              </p>
              <p className="text-sm text-ink-muted">
                {chat.personal ? t('personal.onHint') : t('personal.offHint')}
              </p>
            </div>
            {chat.personal ? (
              <ActionButton
                action={removePersonalContactAction}
                fields={{ phone: chat.phone }}
                variant="secondary"
                data-testid="chat-personal-remove"
              >
                {t('personal.remove')}
              </ActionButton>
            ) : (
              <ActionButton
                action={addPersonalContactAction}
                fields={{ phone: chat.phone, name: chat.name ?? '' }}
                variant="secondary"
                confirm={t('personal.confirm')}
                data-testid="chat-personal-add"
              >
                {t('personal.add')}
              </ActionButton>
            )}
          </div>
        </Card>
      ) : null}

      <Card>
        <ol className="mb-3 flex flex-col gap-2" data-testid="chat-lines">
          {chat.lines.map((m) => (
            <li
              key={`${m.direction}-${m.id}`}
              data-testid={`chat-line-${m.direction}`}
              className={
                m.direction === 'in'
                  ? 'me-8 rounded-2xl rounded-ss-sm bg-surface p-3 text-sm ring-1 ring-line/60'
                  : m.status === 'suggested'
                    ? 'ms-8 rounded-2xl rounded-se-sm border border-dashed border-warn bg-warn/10 p-3 text-sm'
                    : 'ms-8 rounded-2xl rounded-se-sm bg-brand-50 p-3 text-sm'
              }
            >
              <p className="whitespace-pre-wrap" dir="auto">
                {m.body}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                {TIME.format(m.at)}
                {m.direction === 'out' ? ` · ${t(`by.${m.by}`)}` : ''}
                {m.direction === 'out' && m.status ? ` · ${t(`status.${m.status}`)}` : ''}
              </p>
              {m.direction === 'out' && m.status === 'suggested' ? (
                <div className="mt-2 flex flex-wrap gap-2" data-testid="chat-suggestion">
                  <ActionButton
                    action={sendSuggestionAction}
                    fields={{ messageId: m.id }}
                    size="sm"
                    data-testid="chat-suggestion-send"
                  >
                    {t('suggestion.send')}
                  </ActionButton>
                  <ActionButton
                    action={dismissSuggestionAction}
                    fields={{ messageId: m.id }}
                    size="sm"
                    variant="ghost"
                    data-testid="chat-suggestion-dismiss"
                  >
                    {t('suggestion.dismiss')}
                  </ActionButton>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        <ActionForm action={replyToChatAction} resetOnSuccess testId="chat-reply">
          <input type="hidden" name="phone" value={chat.phone} />
          <TextareaField
            name="text"
            label={t('reply')}
            hint={chat.windowOpen ? t('replyHint') : t('windowClosed')}
            required
          />
          <SubmitButton>{t('send')}</SubmitButton>
        </ActionForm>
      </Card>
    </div>
  );
}

/**
 * The owner's personal contacts: numbers that are not the business's (friends, family). Their messages are not kept,
 * open no lead and get no bot answer. Added here, from a conversation, or by the smart import from GHL.
 */
export async function PersonalContacts({ base }: { base: ChatsBase }) {
  const t = await getTranslations('chats');
  const list = await withSession((tx) => listPersonalContacts(tx));
  return (
    <div className="flex flex-col gap-4" data-testid="personal-contacts">
      <div>
        <Link href={base} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
          {t('back')}
        </Link>
      </div>
      <Card>
        <h2 className="mb-1 text-lg font-bold">{t('personal.title')}</h2>
        <p className="mb-3 text-sm text-ink-muted">{t('personal.intro')}</p>
        <ActionForm action={addPersonalContactAction} testId="personal-add-form">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field name="phone" label={t('personal.phone')} inputMode="tel" dir="ltr" required />
            <Field name="name" label={t('personal.name')} />
          </div>
          <div>
            <SubmitButton data-testid="personal-add">{t('personal.addTyped')}</SubmitButton>
          </div>
        </ActionForm>
      </Card>
      <Card>
        {list.length === 0 ? (
          <EmptyState title={t('personal.none')} />
        ) : (
          <ul className="flex flex-col divide-y divide-line/60" data-testid="personal-list">
            {list.map((p) => (
              <li key={p.phone} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <p className="font-medium" dir="auto">
                    {p.name ?? displayPhoneIL(p.phone)}
                  </p>
                  <p className="text-xs text-ink-muted">
                    <span dir="ltr" className="tabular-nums">
                      {displayPhoneIL(p.phone)}
                    </span>
                    {p.fromImport ? ` · ${t('personal.fromImport')}` : null}
                  </p>
                </div>
                <ActionButton
                  action={removePersonalContactAction}
                  fields={{ phone: p.phone }}
                  variant="ghost"
                  data-testid="personal-remove"
                >
                  {t('personal.remove')}
                </ActionButton>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
