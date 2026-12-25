import type { ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { PlanFeature } from '@rswim/contracts';
import { myFeatures } from '@rswim/domain-platform';
import { PageHeader } from '@rswim/ui';
import { withSession } from '@/lib/db';
import { inNativeApp } from '@/lib/native-app-server';
import { icons } from '@/components/icons';

const LINKS = [
  'board',
  'chats',
  'bot',
  'leads',
  'lodging',
  'connections',
  'import',
  'join',
  'onboarding',
  'plan',
  'branding',
  'templates',
  'reports',
  'brain',
  'copilot',
  'messages',
  'transport',
  'cohorts',
  'institutions',
  'attendance',
  'makeups',
  'trials',
  'closures',
  'forms',
  'groups',
  'terms',
  'shifts',
  'slots',
  'waitlist',
  'venues',
  'programs',
  'prices',
  'policies',
  'reimbursement',
  'staff',
  'payroll',
  'substitutes',
  'recruiting',
  'payments',
  'receipts',
  'whatsapp',
  'ghl',
] as const;
const HREF: Record<(typeof LINKS)[number], string> = {
  board: '/admin/board',
  chats: '/admin/messages/chats',
  bot: '/admin/bot',
  leads: '/admin/leads',
  lodging: '/admin/lodging',
  connections: '/admin/connections',
  import: '/admin/import',
  join: '/admin/join',
  onboarding: '/admin/onboarding',
  plan: '/admin/plan',
  branding: '/admin/branding',
  templates: '/admin/templates',
  reports: '/admin/reports',
  brain: '/admin/brain',
  copilot: '/admin/copilot',
  messages: '/admin/messages',
  transport: '/admin/transport',
  cohorts: '/admin/cohorts',
  institutions: '/admin/institutions',
  attendance: '/admin/attendance',
  makeups: '/admin/makeups',
  trials: '/admin/trials',
  closures: '/admin/closures',
  forms: '/admin/forms',
  groups: '/admin/groups',
  terms: '/admin/terms',
  shifts: '/admin/shifts',
  slots: '/admin/slots',
  waitlist: '/admin/waitlist',
  venues: '/admin/venues',
  programs: '/admin/programs',
  prices: '/admin/prices',
  policies: '/admin/policies',
  reimbursement: '/admin/reimbursement',
  staff: '/admin/staff',
  payroll: '/admin/staff/payroll',
  substitutes: '/admin/staff/substitutes',
  recruiting: '/admin/staff/recruiting',
  payments: '/admin/integrations/payments',
  receipts: '/admin/integrations/receipts',
  whatsapp: '/admin/integrations/whatsapp',
  ghl: '/admin/integrations/ghl',
};

/** Screens that exist only on plans that include them. */
const FEATURE: Partial<Record<(typeof LINKS)[number], PlanFeature>> = {
  reports: 'reports',
  copilot: 'copilot',
  transport: 'transport',
  cohorts: 'courses',
  institutions: 'institutions',
};

const ICON: Record<(typeof LINKS)[number], ReactNode> = {
  board: icons.board,
  chats: icons.chat,
  bot: icons.bot,
  leads: icons.userPlus,
  lodging: icons.bed,
  connections: icons.plug,
  import: icons.inbox,
  join: icons.link,
  onboarding: icons.star,
  plan: icons.star,
  branding: icons.palette,
  templates: icons.chat,
  reports: icons.board,
  brain: icons.bot,
  copilot: icons.bot,
  messages: icons.mail,
  transport: icons.bus,
  cohorts: icons.tent,
  institutions: icons.school,
  attendance: icons.check,
  makeups: icons.swap,
  trials: icons.star,
  closures: icons.alert,
  forms: icons.pen,
  groups: icons.families,
  terms: icons.calendar,
  shifts: icons.repeat,
  slots: icons.user,
  waitlist: icons.clock,
  venues: icons.wave,
  programs: icons.book,
  prices: icons.tag,
  policies: icons.file,
  reimbursement: icons.repeat,
  staff: icons.user,
  payroll: icons.money,
  substitutes: icons.userPlus,
  recruiting: icons.sprout,
  payments: icons.card,
  receipts: icons.receipt,
  whatsapp: icons.chat,
  ghl: icons.user,
};

/**
 * The same screens, grouped the way an owner thinks about the business: what she opens during the week first, the
 * screens she sets up now and then folded under one heading (UX review 2026-12-18: 33 tiles in one list hid the daily
 * ones). Messages left this list for the bottom bar, which took the group board's place.
 */
const SECTIONS: { key: string; links: (typeof LINKS)[number][]; settings?: boolean }[] = [
  {
    key: 'daily',
    links: [
      'attendance',
      'board',
      'makeups',
      'waitlist',
      'trials',
      'leads',
      'chats',
      'bot',
      'forms',
      'closures',
      'lodging',
      'transport',
    ],
  },
  { key: 'team', links: ['staff', 'substitutes', 'payroll', 'recruiting'] },
  { key: 'smart', links: ['brain', 'copilot', 'reports'] },
  {
    key: 'schedule',
    settings: true,
    links: ['groups', 'slots', 'shifts', 'terms', 'cohorts', 'institutions', 'venues', 'programs'],
  },
  {
    key: 'money',
    settings: true,
    links: ['prices', 'policies', 'reimbursement', 'payments', 'receipts', 'plan'],
  },
  {
    key: 'business',
    settings: true,
    links: [
      'onboarding',
      'branding',
      'templates',
      'join',
      'import',
      'connections',
      'whatsapp',
      'ghl',
    ],
  },
];

/** Settings and back-office screens that don't earn a place in the bottom bar. */
export default async function MorePage() {
  const t = await getTranslations('admin.more');
  const features = await withSession((tx) => myFeatures(tx));
  // The subscription is managed on the website only, never in the store app (store stage 8).
  const app = await inNativeApp();
  const allowed = (k: (typeof LINKS)[number]) => {
    if (!LINKS.includes(k)) return false;
    if (app && k === 'plan') return false;
    const f = FEATURE[k];
    return !f || features[f];
  };
  return (
    <>
      <PageHeader icon={icons.board} title={t('title')} />
      <div className="flex flex-col gap-5">
        {SECTIONS.filter((s) => !s.settings).map((section) => (
          <Section key={section.key} section={section} allowed={allowed} t={t} />
        ))}
        <details className="group rounded-2xl" data-testid="more-settings">
          <summary className="flex min-h-tap cursor-pointer items-center gap-2 rounded-2xl border border-line/70 bg-surface-raised px-3 font-semibold">
            <span aria-hidden className="text-brand-ink">
              {icons.settings}
            </span>
            {t('sections.settings')}
          </summary>
          <div className="mt-4 flex flex-col gap-5">
            {SECTIONS.filter((s) => s.settings).map((section) => (
              <Section key={section.key} section={section} allowed={allowed} t={t} />
            ))}
          </div>
        </details>
      </div>
    </>
  );
}

function Section({
  section,
  allowed,
  t,
}: {
  section: (typeof SECTIONS)[number];
  allowed: (k: (typeof LINKS)[number]) => boolean;
  t: Awaited<ReturnType<typeof getTranslations<'admin.more'>>>;
}) {
  const links = section.links.filter(allowed);
  if (links.length === 0) return null;
  return (
    <section aria-labelledby={`more-${section.key}`}>
      <h2
        id={`more-${section.key}`}
        className="mb-2 flex items-center gap-2 text-sm font-bold tracking-wide text-ink-muted before:h-4 before:w-1 before:rounded-full before:bg-brand-500 before:content-['']"
      >
        {t(`sections.${section.key}`)}
      </h2>
      <ul className="stagger grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {links.map((k) => (
          <li key={k}>
            {/* On a phone a tile is one row, icon and name (about half the height); the hint joins from sm up. */}
            <Link
              href={HREF[k]}
              className="glow-tile lift flex h-full min-h-tap items-center gap-2 rounded-2xl p-2 hover:border-brand-500 sm:flex-col sm:items-start sm:gap-1 sm:p-3"
              data-testid={`more-${k}`}
            >
              <span
                aria-hidden
                className="grid size-8 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-ink shadow-[0_0_14px_oklch(from_var(--color-brand-500)_l_c_h/0.45)] sm:size-10 [&_svg]:size-5 sm:[&_svg]:size-[22px]"
              >
                {ICON[k]}
              </span>
              <span className="text-sm font-semibold leading-tight sm:text-base">
                {t(`${k}.title`)}
              </span>
              <span className="hidden text-xs text-ink-muted sm:line-clamp-2">
                {t(`${k}.hint`)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
