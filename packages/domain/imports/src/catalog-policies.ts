/**
 * The import brain's view of the whole system (stage ב׳ 1): which place in the system each column of a sheet belongs
 * to, also when it is not a field of the sheet's kind (`IMPORT_CATALOG`), and the guard that keeps people's contact
 * details out of anything sent to Claude: phones, emails and ID numbers become tokens ([phone#1]) that stay the same
 * across every sheet of the upload, so Claude can still tell that two rows share a phone, and only code holds the
 * values. Nothing here touches the database or the network.
 */
import {
  IMPORT_CATALOG,
  IMPORT_DESTINATIONS,
  normalizeHeader,
  toE164IL,
  type ImportDestination,
  type ImportMapping,
} from '@rswim/contracts';

type Vertical = 'swim' | 'freediving';

/** The places a business of this kind has. */
export function destinationsFor(vertical: Vertical): ImportDestination[] {
  return IMPORT_DESTINATIONS.filter((d) => IMPORT_CATALOG[d].verticals.includes(vertical));
}

/** The place a header names by itself, or null: an exact hint first, else the longest hint of 3 letters or more inside it. */
export function destinationOfHeader(header: string, vertical: Vertical): ImportDestination | null {
  const h = normalizeHeader(header);
  if (!h) return null;
  let best: ImportDestination | null = null;
  let bestLen = 0;
  for (const d of destinationsFor(vertical)) {
    for (const raw of IMPORT_CATALOG[d].headers) {
      const hint = normalizeHeader(raw);
      if (hint === h) return d;
      if (hint.length >= 3 && h.includes(hint) && hint.length > bestLen) {
        [best, bestLen] = [d, hint.length];
      }
    }
  }
  return best;
}

/**
 * Where the columns the sheet's kind does not take belong in the system, by their headers; Claude's reading fills the
 * ones the headers do not tell (`withElsewhere`). Mapped columns are the kind's and are left out.
 */
export function elsewhereByRules(
  headers: readonly string[],
  mapping: ImportMapping,
  vertical: Vertical,
): Record<string, ImportDestination> {
  const out: Record<string, ImportDestination> = {};
  headers.forEach((h, i) => {
    if (mapping[String(i)]) return;
    const d = destinationOfHeader(h, vertical);
    if (d) out[String(i)] = d;
  });
  return out;
}

/** The rules' places with Claude's added for columns the rules left, only known places of this business, never a mapped column. */
export function withElsewhere(
  rules: Record<string, ImportDestination>,
  suggested: Record<string, string> | undefined,
  mapping: ImportMapping,
  vertical: Vertical,
): Record<string, ImportDestination> {
  const known = new Set<string>(destinationsFor(vertical));
  const out = { ...rules };
  for (const [col, d] of Object.entries(suggested ?? {})) {
    if (col in out || !(col in mapping) || mapping[col] || !known.has(d)) continue;
    out[col] = d as ImportDestination;
  }
  return out;
}

// ─── Contact details never leave the code ───────────────────────────────────

/** An Israeli ID number (5 to 9 digits) whose check digit is right. */
export function isIsraeliId(digits: string): boolean {
  if (!/^\d{5,9}$/.test(digits)) return false;
  const id = digits.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const n = Number(id[i]) * ((i % 2) + 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

const EMAIL = /[^\s@<>()[\],;:"']+@[^\s@<>()[\],;:"']+\.[a-z]{2,}/gi;
/** A run of digits with the separators people put in phones, starting and ending with a digit. */
const NUMBER = /\+?\d[\d\s()-]{3,}\d/g;

export type ContactKind = 'phone' | 'email' | 'id';

/**
 * Replaces contact details in text with tokens. One instance per upload: the same phone (in any spelling) or email is
 * the same token in every sheet. `value(token)` gives the original back to code that needs it.
 */
export class ContactTokens {
  private readonly byValue = new Map<string, string>();
  private readonly byToken = new Map<string, string>();
  private readonly counts: Record<ContactKind, number> = { phone: 0, email: 0, id: 0 };

  private token(kind: ContactKind, key: string, original: string): string {
    const seen = this.byValue.get(`${kind}:${key}`);
    if (seen) return seen;
    const token = `[${kind}#${++this.counts[kind]}]`;
    this.byValue.set(`${kind}:${key}`, token);
    this.byToken.set(token, original);
    return token;
  }

  /** The text with every email, phone and ID number replaced by its token. */
  cell(text: string): string {
    if (!text) return text;
    const emails = text.replace(EMAIL, (m) => this.token('email', m.toLowerCase(), m));
    return emails.replace(NUMBER, (m) => {
      const phone = toE164IL(m);
      if (phone) return this.token('phone', phone, m);
      const digits = m.replace(/\D/g, '');
      if (m === digits && isIsraeliId(digits)) return this.token('id', digits.padStart(9, '0'), m);
      return m;
    });
  }

  /** Every cell of the rows, tokenised. */
  rows(rows: readonly (readonly string[])[]): string[][] {
    return rows.map((r) => r.map((c) => this.cell(c)));
  }

  /** The original text behind a token, or null. */
  value(token: string): string | null {
    return this.byToken.get(token) ?? null;
  }

  /** How many different phones, emails and ID numbers were replaced. */
  get found(): Readonly<Record<ContactKind, number>> {
    return { ...this.counts };
  }
}
