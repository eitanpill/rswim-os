import Link from 'next/link';
import type { ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { PRODUCT } from '@rswim/contracts';
import { publicPlans, type PublicPlan } from '@rswim/domain-platform';
import { agorot } from '@rswim/money';
import { Money } from '@rswim/ui';
import { withAnon } from '@/lib/db';
import { TrackedVideo } from '@/components/tracked-video';

const LIMITS = ['students', 'staff', 'venues'] as const;
const limitOf = (p: PublicPlan, l: (typeof LIMITS)[number]) =>
  l === 'students' ? p.maxStudents : l === 'staff' ? p.maxStaff : p.maxVenues;
/** The plan the page marks as recommended (the middle one of the catalogue, Pit's growth plan). */
const RECOMMENDED_PLAN = 'growth';

const ctaBase =
  'flex min-h-14 items-center justify-center rounded-2xl px-3 text-center text-base leading-tight font-bold md:px-8 md:text-lg';
const ctaCall = `glow-button ${ctaBase}`;
const ctaAlone = `${ctaBase} border-2 border-white/60 bg-black/30 text-white backdrop-blur hover:bg-black/45`;
const card = 'rounded-card border border-line bg-surface-raised';
const bubbleIn =
  'max-w-[80%] self-start rounded-2xl rounded-es-sm bg-white/10 px-4 py-2.5 text-[15px]';

/**
 * What a visitor sees on the platform's address (Pit 2026-12-27: the old page was "boring"). Deep water, like the
 * office: a photo hero with the reel's line, the evening WhatsApp flood against the bot's answer, the real home
 * screen, three gains, the day-long explainer video, three steps to start, the prices and one button that comes back at the end.
 * Two buttons side by side (Pit 2026-12-29: the call alone was too dominant): a 15-minute call with the team (Pit
 * 2026-12-28: an owner who moves a whole school wants to talk first) and starting alone on the sign-up.
 */
export async function Landing({ callHref = '/call' }: { callHref?: string }) {
  const t = await getTranslations('landing');
  const tEnum = await getTranslations('enums');
  const locale = (await getLocale()) === 'en' ? 'en' : 'he';
  const plans = process.env.DATABASE_URL ? await withAnon((tx) => publicPlans(tx)) : [];
  const trialDays = plans[0]?.trialDays ?? 30;
  return (
    <main className="deep flex min-h-dvh flex-col" data-testid="landing">
      {/* The hero: the reel's opening shot under the headline. */}
      <section className="relative flex min-h-[44rem] flex-col justify-end overflow-hidden md:min-h-[40rem]">
        <img
          src="/landing/hero.jpg"
          alt={t('heroAlt')}
          className="absolute inset-0 h-full w-full object-cover object-[center_20%] md:object-[center_30%]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[oklch(16%_0.035_245/0.55)] via-transparent via-30% to-[oklch(16%_0.035_245)] to-90%"
        />
        <header className="absolute inset-x-0 top-0 mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-4">
          <p className="text-xl font-bold text-white">{PRODUCT.name}</p>
          <Link
            href="/login"
            className="inline-flex min-h-tap items-center rounded-xl bg-black/35 px-4 font-medium text-white backdrop-blur hover:bg-black/50"
          >
            {t('signIn')}
          </Link>
        </header>
        <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-4 px-5 pb-10">
          <h1 className="max-w-2xl text-4xl leading-[1.08] font-bold md:text-6xl">
            {t('title')} <span className="block text-brand-ink">{t('titleAccent')}</span>
          </h1>
          <p className="max-w-xl text-lg text-ink-muted">{t('subtitle')}</p>
          <CtaPair callHref={callHref} call={t('cta')} alone={t('ctaAlone')} testIds />
          <p className="text-center text-sm text-ink-muted md:text-start">{t('ctaHint')}</p>
        </div>
      </section>

      <div className="mx-auto flex w-full max-w-5xl flex-col gap-14 px-5 py-12">
        {/* The evening flood, then the same question answered by the bot. */}
        <section className="grid gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-3">
            <p className="text-sm font-bold text-warn-ink">{t('pain.kicker')}</p>
            <h2 className="text-3xl font-bold">{t('pain.title')}</h2>
            <div className={`${card} flex flex-col gap-2 p-4`}>
              {(['q1', 'q2', 'q3'] as const).map((q) => (
                <p key={q} className={bubbleIn}>
                  {t(`pain.${q}`)}
                </p>
              ))}
              <p className="mt-1 text-sm font-medium text-warn-ink">{t('pain.more')}</p>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="text-3xl font-bold md:mt-8">
              {t('fix.title')} <span className="text-brand-ink">{t('fix.titleAccent')}</span>
            </h2>
            <div className={`${card} glow-tile flex flex-col gap-2 p-4`} data-card>
              <p className={bubbleIn}>{t('pain.q3')}</p>
              <p className="max-w-[85%] self-end rounded-2xl rounded-ee-sm bg-brand-600 px-4 py-2.5 text-[15px] text-white">
                {t('fix.answer')}
              </p>
              <p className="self-end text-sm text-brand-ink">{t('fix.note')}</p>
            </div>
          </div>
        </section>

        {/* The real home screen, in a phone. */}
        <section className="flex flex-col items-center gap-4 text-center">
          <h2 className="text-3xl font-bold">{t('screen.title')}</h2>
          <p className="max-w-lg text-lg text-ink-muted">{t('screen.body')}</p>
          <div className="mt-2 rounded-[2.5rem] border border-line bg-surface-raised p-2.5 shadow-pop">
            <img
              src="/landing/home.jpg"
              alt={t('screen.alt')}
              width={540}
              height={941}
              loading="lazy"
              className="h-[25rem] w-[15rem] rounded-[2rem] object-cover object-top"
            />
          </div>
        </section>

        <section className="grid gap-3 md:grid-cols-3">
          {(
            [
              ['whatsapp', 'text-brand-ink', <ChatIcon key="i" />],
              ['money', 'text-warn-ink', <CardIcon key="i" />],
              ['office', 'text-ok-ink', <CalendarIcon key="i" />],
            ] as const
          ).map(([k, tone, icon]) => (
            <div key={k} className={`${card} flex gap-4 p-5 md:flex-col`} data-card>
              <span
                className={`flex size-12 flex-none items-center justify-center rounded-2xl bg-white/8 ${tone}`}
                data-glow-icon
              >
                {icon}
              </span>
              <div>
                <h3 className="mb-1 text-lg font-bold">{t(`points.${k}.title`)}</h3>
                <p className="text-ink-muted">{t(`points.${k}.body`)}</p>
              </div>
            </div>
          ))}
        </section>

        {/* Two and a half minutes of a normal day, from the sick instructor at 7:00 to the evening summary
            (item 36). Pit 2026-12-27: whoever got this far may watch the long one. */}
        <section className="flex flex-col gap-4" data-testid="landing-video">
          <h2 className="text-2xl font-bold">{t('videoTitle')}</h2>
          <TrackedVideo
            name="explainer"
            controls
            playsInline
            preload="none"
            poster="/landing/explainer.jpg"
            aria-label={t('videoLabel')}
            className="aspect-video w-full rounded-3xl border border-line bg-surface-raised"
          >
            <source src="/landing/explainer.mp4" type="video/mp4" />
          </TrackedVideo>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-2xl font-bold">{t('steps.title')}</h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {(['s1', 's2', 's3'] as const).map((s, i) => (
              <li key={s} className="flex items-start gap-4">
                <span className="glow-button flex size-10 flex-none items-center justify-center rounded-full font-bold">
                  {i + 1}
                </span>
                <p className="pt-1.5 text-lg">
                  <b>{t(`steps.${s}`)}</b>{' '}
                  <span className="text-ink-muted">{t(`steps.${s}Body`)}</span>
                </p>
              </li>
            ))}
          </ol>
          <p className="text-ink-muted">{t('dive')}</p>
        </section>

        {plans.length ? (
          <section className="flex flex-col gap-3" data-testid="landing-plans">
            <h2 className="text-2xl font-bold">{t('pricesTitle')}</h2>
            <p className="text-sm text-ink-muted">{t('pricesHint', { days: trialDays })}</p>
            <div className="mt-2 grid gap-4 md:grid-cols-3">
              {plans.map((p) => {
                const top = p.code === RECOMMENDED_PLAN;
                return (
                  <div
                    key={p.code}
                    className={`${card} relative flex flex-col gap-2 p-5 ${top ? 'glow-tile shadow-pop' : ''}`}
                    data-card
                    data-testid={`landing-plan-${p.code}`}
                  >
                    {top ? (
                      <span className="glow-button absolute -top-3 start-4 rounded-full px-3 py-0.5 text-xs font-bold">
                        {t('recommended')}
                      </span>
                    ) : null}
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="text-lg font-bold">{locale === 'en' ? p.nameEn : p.nameHe}</h3>
                      <p className="text-3xl font-bold">
                        <Money agorot={agorot(p.priceAgorot)} locale={locale} />{' '}
                        <span className="text-sm font-normal text-ink-muted">{t('perMonth')}</span>
                      </p>
                    </div>
                    <ul className="flex flex-col gap-1 text-sm text-ink-muted">
                      {LIMITS.map((l) => {
                        const max = limitOf(p, l);
                        return (
                          <li key={l}>
                            {tEnum(`planLimit.${l}`)}: {max === null ? t('unlimited') : max}
                          </li>
                        );
                      })}
                      {p.features.map((f) => (
                        <li key={f}>
                          ✓ {tEnum(`planFeature.${f}`)}
                          {f === 'copilot' && p.copilotQuestions !== null
                            ? ` (${tEnum('planCopilotQuestions', { count: p.copilotQuestions })})`
                            : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>

      {/* The ending: back to the reel's last shot, and the button again. */}
      <section className="relative flex min-h-[34rem] flex-col justify-end overflow-hidden">
        <img
          src="/landing/float.jpg"
          alt={t('finalAlt')}
          className="absolute inset-0 h-full w-full object-cover object-[center_35%]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[oklch(16%_0.035_245)] via-transparent via-40% to-[oklch(16%_0.035_245/0.92)] to-80%"
        />
        <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-4 px-5 pb-10">
          <h2 className="text-4xl leading-tight font-bold">
            {t('finalTitle')} <span className="block text-brand-ink">{t('finalAccent')}</span>
          </h2>
          <CtaPair callHref={callHref} call={t('cta')} alone={t('ctaAlone')} />
          <p className="text-center text-sm text-ink-muted md:text-start">{t('ctaHint')}</p>
        </div>
      </section>

      <footer className="mx-auto w-full max-w-5xl px-5 py-6 text-sm text-ink-muted">
        {t('footer', { email: PRODUCT.supportEmail })} ·{' '}
        <a href="/terms" className="hover:underline">
          {t('terms')}
        </a>{' '}
        ·{' '}
        <a href="/privacy" className="hover:underline">
          {t('privacy')}
        </a>
      </footer>
    </main>
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
const ChatIcon = () => (
  <Icon>
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  </Icon>
);
const CardIcon = () => (
  <Icon>
    <rect x="2" y="5" width="20" height="14" rx="2" />
    <path d="M2 10h20" />
  </Icon>
);
const CalendarIcon = () => (
  <Icon>
    <rect x="3" y="4" width="18" height="17" rx="2" />
    <path d="M3 9h18M8 2v4M16 2v4" />
  </Icon>
);

/** The page's two equal ways in, side by side on every screen: a call with the team, or starting alone. */
function CtaPair({
  callHref,
  call,
  alone,
  testIds = false,
}: {
  callHref: string;
  call: string;
  alone: string;
  testIds?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 md:flex md:self-start">
      <Link href={callHref} className={ctaCall} data-testid={testIds ? 'landing-call' : undefined}>
        {call}
      </Link>
      <Link
        href="/signup"
        className={ctaAlone}
        data-testid={testIds ? 'landing-signup' : undefined}
      >
        {alone}
      </Link>
    </div>
  );
}
