import { getTranslations } from 'next-intl/server';
import { Card, CardTitle } from '@rswim/ui';
import type { signedCopy } from '@rswim/domain-enrollment';
import { PrintButton } from '@/components/print-button';
import { SignatureImage } from '@/components/signature-image';
import { dateTimeIL } from '@/lib/attendance';

type Copy = NonNullable<Awaited<ReturnType<typeof signedCopy>>>;

/**
 * A swim school's signed form exactly as it was signed: the text of that version, the answers, who signed and when,
 * the drawn signature and the fingerprint of the text. The family and the office open it; it prints.
 */
export async function SignedForm({
  copy,
  childName,
  back,
  channel,
}: {
  copy: Copy;
  childName: string | null;
  back: { href: string; label: string };
  channel: string;
}) {
  const t = await getTranslations('enrollment.forms');
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4" data-testid="signed-form">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <a href={back.href} className="text-sm text-brand-ink hover:underline">
          {back.label}
        </a>
        <PrintButton label={t('print')} />
      </div>
      <Card>
        <CardTitle>
          {copy.title}
          {childName ? ` · ${childName}` : ''}
        </CardTitle>
        <p className="mb-2 text-xs text-ink-muted">{t('version', { n: copy.version })}</p>
        <div className="text-sm leading-relaxed whitespace-pre-line">{copy.body}</div>
      </Card>
      {copy.questions.length ? (
        <Card>
          <CardTitle>{t('answers')}</CardTitle>
          <ol className="flex flex-col divide-y divide-line text-sm">
            {copy.questions.map((q, i) => (
              <li key={q.code} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <span className="me-1.5 text-ink-muted tabular-nums">{i + 1}.</span>
                  {q.he}
                </span>
                <span
                  className={copy.answers[q.code] ? 'font-medium text-warn-ink' : 'text-ok-ink'}
                >
                  {copy.answers[q.code] ? t('yes') : t('no')}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
      <Card data-testid="signed-form-signature">
        <CardTitle>{t('signedTitle')}</CardTitle>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-ink-muted">{t('signedBy')}</dt>
          <dd>{copy.signerName ?? '—'}</dd>
          <dt className="text-ink-muted">{t('signedAt')}</dt>
          <dd>{dateTimeIL(copy.acceptedAt)}</dd>
          <dt className="text-ink-muted">{t('channel')}</dt>
          <dd>{channel}</dd>
        </dl>
        {copy.signature ? (
          <div className="mt-3">
            <SignatureImage
              strokes={copy.signature}
              label={t('signatureOf', { name: copy.signerName ?? '' })}
            />
          </div>
        ) : (
          <p className="mt-3 text-sm text-ink-muted">{t('noDrawing')}</p>
        )}
        <p className="mt-3 text-xs break-all text-ink-muted" dir="ltr">
          {t('fingerprint')}: {copy.textHash.slice(0, 16)}
          {copy.textIntact ? '' : ` · ${t('textChanged')}`}
        </p>
      </Card>
    </div>
  );
}
