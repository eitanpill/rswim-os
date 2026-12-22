import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, CardTitle } from '@rswim/ui';
import { arboxOffered } from '@/lib/import-connections';
import type { Base } from './import-mandates';

/** The systems a school or club may be coming from, in the order the picker shows them. */
export const IMPORT_SOURCES = [
  'arbox',
  'boostapp',
  'hoogos',
  'ghl',
  'excel',
  'sheets',
  'other',
] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** Hoogos is a swim schools' system: a club is not offered it. */
export function sourcesFor(base: Base): readonly ImportSource[] {
  return base === '/dive/import' ? IMPORT_SOURCES.filter((s) => s !== 'hoogos') : IMPORT_SOURCES;
}

/** `?from=` as the picker wrote it, or nothing for anything else. */
export function importSourceOf(
  from: string | string[] | undefined,
  base: Base,
): ImportSource | null {
  const value = Array.isArray(from) ? from[0] : from;
  return sourcesFor(base).find((s) => s === value) ?? null;
}

const pill =
  'inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-medium hover:border-brand-500';

/**
 * "Which system did you work with?" (docs/imports/ARBOX.md, stage 4): one question at the top of the import screen.
 * Each answer says how to take the data out of that system and where it goes here: Arbox's key when it is offered,
 * the GHL page, or the smart upload below for everything that leaves as a file.
 */
export async function ImportSourcePicker({
  base,
  from,
}: {
  base: Base;
  from: ImportSource | null;
}) {
  const t = await getTranslations('imports.from');
  return (
    <Card data-testid="import-source">
      <CardTitle>{t('title')}</CardTitle>
      <p className="mb-3 text-sm text-ink-muted">{t('hint')}</p>
      <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
        {sourcesFor(base).map((s) => (
          <Link
            key={s}
            href={`${base}?from=${s}#import-source`}
            scroll={false}
            aria-current={from === s ? 'true' : undefined}
            data-testid={`import-source-${s}`}
            className={
              from === s
                ? `${pill} border-brand-600 bg-brand-50 text-brand-ink`
                : `${pill} border-line`
            }
          >
            {t(`names.${s}`)}
          </Link>
        ))}
      </nav>
      {from ? <SourceSteps base={base} from={from} /> : null}
    </Card>
  );
}

async function SourceSteps({ base, from }: { base: Base; from: ImportSource }) {
  const t = await getTranslations('imports.from');
  const ghl = base === '/dive/import' ? '/dive/ghl' : '/admin/integrations/ghl';
  const link = 'font-semibold text-brand-ink underline underline-offset-4';
  if (from === 'ghl') {
    return (
      <div className="mt-4 text-sm" id="import-source" data-testid="import-source-steps">
        <p className="mb-2">{t('ghl.text')}</p>
        <Link href={ghl} className={link} data-testid="import-source-go">
          {t('ghl.go')}
        </Link>
      </div>
    );
  }
  // Arbox with its key, when this deployment offers it; otherwise Arbox leaves as files like the rest.
  const steps = from === 'arbox' && arboxOffered() ? 'arboxKey' : from;
  const target = steps === 'arboxKey' ? '#import-connect-arbox' : '#smart-upload';
  return (
    <div className="mt-4 text-sm" id="import-source" data-testid="import-source-steps">
      <ol className="mb-2 list-decimal ps-5">
        <li>{t(`${steps}.step1`)}</li>
        <li>{t(`${steps}.step2`)}</li>
        <li>{t(`${steps}.step3`)}</li>
      </ol>
      {steps === 'arboxKey' ? null : <p className="mb-2 text-ink-muted">{t('whatMatters')}</p>}
      <a href={target} className={link} data-testid="import-source-go">
        {steps === 'arboxKey' ? t('toKey') : t('toUpload')}
      </a>
      {from === 'other' && base === '/admin/import' ? (
        <p className="mt-2 text-ink-muted">
          {t('setup')}{' '}
          <Link href="/admin/onboarding" className={link}>
            {t('setupGo')}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
