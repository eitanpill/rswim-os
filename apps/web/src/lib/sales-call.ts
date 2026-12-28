/**
 * The platform team's calendar for the sales page's call (Pit 2026-12-28): a 15-minute phone call in GHL
 * (sub-account LeadYourWay, calendar "Aqua Swim - שיחת היכרות 15 דקות"). The page shows GHL's booking widget in a
 * frame, with the visitor's name and phone already filled in; the content policy allows that one origin
 * (`lib/security-headers.ts`). Shared by server and client code.
 */
export const SALES_CALENDAR_ORIGIN = 'https://api.leadconnectorhq.com';
const SALES_CALENDAR_ID = '8e4PAJuD0QPNOYbOWQSY';

/** The booking widget for a visitor who already left a name and a phone (GHL reads these four parameters). */
export function salesCalendarUrl(name: string, phone: string): string {
  const [first = '', ...rest] = name.trim().split(/\s+/);
  const q = new URLSearchParams({ first_name: first, last_name: rest.join(' '), phone });
  return `${SALES_CALENDAR_ORIGIN}/widget/booking/${SALES_CALENDAR_ID}?${q.toString()}`;
}
