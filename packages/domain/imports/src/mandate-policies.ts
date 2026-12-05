/**
 * Standing orders the families already have at the business's processor (Grow's direct debits, say), the pure part.
 * Grow offers no way to list them over its API, so the owner downloads the list from the processor and adds it to the
 * smart import. Each row is joined, by phone, to a family already in the system or one the same import brings in;
 * once saved, that family counts as signed (nobody asks it to sign again) and the processor keeps charging it.
 */
import { normalizeHeader, toE164IL, type ImportMapping } from '@rswim/contracts';
import { parseMoney, type ImportContext, type Issue, type IssueCode } from './policies';

export interface PlannedMandate {
  /** Row of the combined table (data from 2). */
  row: number;
  name: string;
  phone: string;
  amountAgorot: number | null;
  dayOfMonth: number | null;
  cardLast4: string | null;
  reference: string | null;
  /** The family it joins when that family is already in the system; null when it comes in with this import. */
  householdId: string | null;
}

/** Words that say a standing order is no longer charged, compared after `normalizeHeader`. */
const ENDED = new Set(
  [
    'בוטל',
    'בוטלה',
    'מבוטל',
    'מבוטלת',
    'לא פעיל',
    'לא פעילה',
    'מושהה',
    'מושהית',
    'הסתיים',
    'הסתיימה',
    'נכשל',
    'cancelled',
    'canceled',
    'inactive',
    'paused',
    'ended',
    'stopped',
    'failed',
    'no',
    'לא',
    '0',
  ].map(normalizeHeader),
);

export function mandateActive(status: string | undefined): boolean {
  return status === undefined || !ENDED.has(normalizeHeader(status));
}

/** A charge day the database keeps (1-28); a later day (or junk) is not kept. */
export function parseChargeDay(value: string): number | null {
  const digits = value.match(/\d+/)?.[0];
  if (!digits) return null;
  const day = Number(digits);
  return day >= 1 && day <= 28 ? day : null;
}

/** The card's last four digits from "**** 1234", "1234" or a full masked number. */
export function parseLast4(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

function cells(row: readonly string[], mapping: ImportMapping): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [col, field] of Object.entries(mapping)) {
    if (!field) continue;
    const v = (row[Number(col)] ?? '').trim();
    if (v) out[field] = v;
  }
  return out;
}

/**
 * What each row of the processor's list will become. A row is left out when it has no phone, when its standing order
 * is no longer charged, when no family has its phone (in the system or in this import), or when it repeats another
 * row's reference.
 */
export function planMandates(
  rows: readonly (readonly string[])[],
  mapping: ImportMapping,
  ctx: Pick<ImportContext, 'families' | 'newFamilyPhones'>,
  issues: Issue[],
): { mandates: PlannedMandate[]; dataRows: number; skipped: number } {
  const mandates: PlannedMandate[] = [];
  const references = new Set<string>();
  let dataRows = 0;
  let skipped = 0;
  rows.forEach((row, i) => {
    const n = i + 2;
    const c = cells(row, mapping);
    if (Object.keys(c).length === 0) return;
    dataRows++;
    const fail = (code: IssueCode, value?: string) => {
      skipped++;
      issues.push({ row: n, code, severity: 'error', ...(value ? { value } : {}) });
    };
    const warn = (code: IssueCode, value: string) =>
      issues.push({ row: n, code, severity: 'warning', value });
    if (!mandateActive(c.status)) return fail('mandateEnded', c.status);
    const phone = c.phone ? toE164IL(c.phone) : null;
    if (!phone) return fail(c.phone ? 'badPhone' : 'mandateNoPhone', c.phone);
    const known = ctx.families?.get(phone);
    if (!known && !ctx.newFamilyPhones?.has(phone))
      return fail('mandateNoFamily', c.fullName ?? '');
    const reference = c.reference ?? null;
    if (reference) {
      if (references.has(reference)) return fail('duplicate', reference);
      references.add(reference);
    }
    let amountAgorot: number | null = null;
    if (c.amount) {
      const v = parseMoney(c.amount);
      if (v !== null && v > 0) amountAgorot = v;
      else warn('badMoney', c.amount);
    }
    let dayOfMonth: number | null = null;
    if (c.chargeDay) {
      dayOfMonth = parseChargeDay(c.chargeDay);
      if (dayOfMonth === null) warn('badChargeDay', c.chargeDay);
    }
    mandates.push({
      row: n,
      name: c.fullName ?? known?.name ?? '',
      phone,
      amountAgorot,
      dayOfMonth,
      cardLast4: c.cardLast4 ? parseLast4(c.cardLast4) : null,
      reference,
      householdId: known?.householdId ?? null,
    });
  });
  return { mandates, dataRows, skipped };
}
