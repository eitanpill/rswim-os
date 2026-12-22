/**
 * Arbox's open leads, read for the leads board (one-click import, stage 3; docs/imports/ARBOX.md). Pure: what one row
 * of Arbox's `/v3/leads` becomes here. Arbox's statuses are the business's own words, so the stage is read from them:
 * a trial named there is a booked trial, a new one stays new, any other open status is a conversation under way.
 */
import { toE164IL, type LeadStage } from '@rswim/contracts';

export type ArboxLeadRow = Record<string, unknown>;

export interface ArboxLead {
  name: string | null;
  phoneE164: string | null;
  stage: LeadStage;
  /** What Arbox knew about it, for the lead's note: its source, status and branch. */
  note: string | null;
}

const text = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';

/** The stage an Arbox lead status means here. */
export function arboxLeadStage(status: string): LeadStage {
  const s = status.trim().toLowerCase();
  if (!s) return 'new';
  if (s.includes('ניסיון') || s.includes('trial')) return 'trial_booked';
  if (s.includes('חדש') || s === 'new' || s.startsWith('new ')) return 'new';
  return 'talking';
}

/** One Arbox lead as a lead here; null when it has neither a name nor a phone. */
export function arboxLeadOf(row: ArboxLeadRow): ArboxLead | null {
  const name =
    text(row.full_name) || [text(row.first_name), text(row.last_name)].filter(Boolean).join(' ');
  const phone = text(row.phone) || text(row.additional_phone);
  const phoneE164 = phone ? toE164IL(phone) : null;
  if (!name && !phoneE164) return null;
  const status = text(row.lead_status) || text(row.status);
  const note = [
    'מ-Arbox',
    text(row.lead_source) ? `מקור: ${text(row.lead_source)}` : null,
    status ? `סטטוס: ${status}` : null,
    text(row.location_name) ? `סניף: ${text(row.location_name)}` : null,
    text(row.email) || null,
  ]
    .filter(Boolean)
    .join(' · ');
  return { name: name || null, phoneE164, stage: arboxLeadStage(status), note };
}

/** Every Arbox lead worth a place on the board, one per phone (the first one Arbox lists wins). */
export function arboxLeadsOf(rows: readonly ArboxLeadRow[]): ArboxLead[] {
  const seen = new Set<string>();
  const out: ArboxLead[] = [];
  for (const row of rows) {
    const lead = arboxLeadOf(row);
    if (!lead) continue;
    if (lead.phoneE164) {
      if (seen.has(lead.phoneE164)) continue;
      seen.add(lead.phoneE164);
    }
    out.push(lead);
  }
  return out;
}
