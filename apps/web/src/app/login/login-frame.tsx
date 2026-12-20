import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { brandingForHost, brandPalette } from '@rswim/domain-platform';
import { demoProfile } from '@rswim/db/demo-profiles';
import { isDemoMode } from '@/lib/auth/dev';
import { WaterBand } from '@/components/aqua-hero';
import { withAnon } from '@/lib/db';

/** On a school's own verified domain, sign-in wears that school's name and colour. */
export async function hostBranding() {
  const host = (await headers()).get('host');
  if (!host || !process.env.DATABASE_URL) return null;
  return withAnon((tx) => brandingForHost(tx, host));
}

export async function LoginFrame({
  title,
  error,
  children,
}: {
  title: string;
  error?: string;
  children: ReactNode;
}) {
  const t = await getTranslations();
  const known = [
    'invalid',
    'phone',
    'code',
    'code_expired',
    'sms_wait',
    'sms_failed',
    'email',
    'email_wait',
    'email_failed',
    'no_membership',
    'not_configured',
    'confirm',
  ];
  const brand = await hostBranding();
  return (
    <main
      className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-10"
      style={brandPalette(brand?.hue)}
      data-brand={brand?.hue ?? undefined}
    >
      {brand ? (
        <div className="text-center" data-testid="login-brand">
          <p className="text-3xl font-bold text-brand-ink">{brand.displayName ?? brand.name}</p>
          <p className="text-ink-muted">{t('login.poweredBy')}</p>
        </div>
      ) : (
        <div
          className="aqua-hero aqua-in rounded-card px-5 pb-12 pt-6 text-center"
          data-testid="login-brand"
        >
          <WaterBand />
          <p className="text-3xl font-bold">
            <span className="aqua-float inline-block" aria-hidden="true">
              🌊
            </span>{' '}
            {t('app.name')}
          </p>
          <p className="text-white/90">{isDemoMode() ? demoProfile().tagline : t('app.tagline')}</p>
        </div>
      )}
      <section className="aqua-in rounded-card border border-line bg-surface-raised p-5 shadow-sm">
        <h1 className="mb-4 text-xl font-semibold">{title}</h1>
        {error && known.includes(error) ? (
          <p
            role="alert"
            className="mb-4 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger-ink"
          >
            {t(`login.errors.${error}`)}
          </p>
        ) : null}
        {children}
      </section>
    </main>
  );
}

export const inputClass =
  'block min-h-tap w-full rounded-xl border border-line bg-surface px-3 text-base focus:outline-2 focus:outline-brand-500';
