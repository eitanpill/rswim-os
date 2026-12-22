/**
 * Arbox (arboxapp.com), read only: a business that runs on Arbox connects its key so the smart import reads its
 * clients, team, places and plans directly instead of a file (docs/imports/ARBOX.md).
 *
 * Public API v3 as published in the spec embedded in https://arboxserver.arboxapp.com/docs/api (2026-11):
 * base `https://arboxserver.arboxapp.com/api/public`, header `api-key`, list endpoints take `page` (from 1) and
 * `limit` (at most 500) and answer `{ statusCode, data: [...] }` with no total. The key also allows writes; this
 * adapter can only send GET requests to the paths in `ARBOX_READS`, and refuses anything else before it leaves.
 * Not yet exercised against a live account: tests use `FakeArbox` and recorded fake answers.
 */
import type { ImportConnectionSummary } from '@rswim/contracts';

export const ARBOX_BASE_URL = 'https://arboxserver.arboxapp.com/api/public';
/** The largest page Arbox serves. */
export const ARBOX_PAGE = 500;
/** How long one request may take. */
const TIMEOUT_MS = 15_000;
/** The longest wait Arbox may ask for (Retry-After) before the one retry. */
const MAX_RETRY_WAIT_MS = 5_000;

/** The only requests this adapter sends: GETs on these paths (a report path ends in its name). */
export const ARBOX_READS = [
  '/v3/locations',
  '/v3/users',
  '/v3/users/allStaffMembers',
  '/v3/users/memberships',
  '/v3/membershipTypes',
  '/v3/leads',
  '/v3/leads/converted',
  '/v3/leads/lost',
  '/v3/statuses',
  '/v3/sources',
  '/v3/schedule',
  '/v3/schedule/boxCategories',
  '/v3/customFields',
] as const;
const REPORT = /^\/v3\/reports\/[A-Za-z]+$/;

export type ArboxPath = (typeof ARBOX_READS)[number] | `/v3/reports/${string}`;
export type ArboxQuery = Record<string, string | number>;

/** One record of an Arbox list, as Arbox sends it (values are strings or null; the spec types nearly all as such). */
export type ArboxRecord = Record<string, unknown>;

/** Why reading Arbox failed, in words the owner's screen translates. */
export type ArboxFailure = 'badKey' | 'unreachable' | 'rateLimited' | 'failed';

export class ArboxError extends Error {
  constructor(
    readonly reason: ArboxFailure,
    readonly status?: number,
  ) {
    super(`Arbox ${reason}${status ? ` (${status})` : ''}`);
  }
}

/** Refuses any request that is not one of the reads above. */
export function assertArboxRead(path: string): asserts path is ArboxPath {
  if (!(ARBOX_READS as readonly string[]).includes(path) && !REPORT.test(path)) {
    throw new Error(`Arbox: ${path} is not a read this adapter sends`);
  }
}

export interface ArboxReader {
  /** One request. */
  get(path: ArboxPath, query?: ArboxQuery): Promise<ArboxRecord[]>;
}

export interface HttpArboxOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Waits between a rate-limited answer and its retry (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
}

/** Arbox over HTTP: GET only, one retry when Arbox asks to wait, 15 seconds a request. */
export class HttpArbox implements ArboxReader {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: HttpArboxOptions) {
    this.baseUrl = opts.baseUrl ?? ARBOX_BASE_URL;
    this.fetchImpl = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async get(path: ArboxPath, query: ArboxQuery = {}): Promise<ArboxRecord[]> {
    assertArboxRead(path);
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method: 'GET',
          headers: { 'api-key': this.opts.apiKey, accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw new ArboxError('unreachable');
      }
      if (res.status === 429 && attempt === 0) {
        const wait = Number(res.headers.get('retry-after')) * 1000;
        await this.sleep(
          Number.isFinite(wait) && wait > 0 ? Math.min(wait, MAX_RETRY_WAIT_MS) : 1000,
        );
        continue;
      }
      if (res.status === 429) throw new ArboxError('rateLimited', 429);
      if (res.status === 401 || res.status === 403) throw new ArboxError('badKey', res.status);
      // No content: an empty list.
      if (res.status === 204) return [];
      if (!res.ok) throw new ArboxError('failed', res.status);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new ArboxError('failed', res.status);
      }
      return recordsOf(body);
    }
  }
}

/** The records of an Arbox answer: `data` when it is a list (one record alone counts as a list of one). */
export function recordsOf(body: unknown): ArboxRecord[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (Array.isArray(data))
    return data.filter((r): r is ArboxRecord => !!r && typeof r === 'object');
  if (data && typeof data === 'object') return [data as ArboxRecord];
  return [];
}

/**
 * Every record of a list, page by page, until a page comes back short, the same page comes back again, or `max`
 * records were read (`capped`: there may be more).
 */
export async function readAll(
  arbox: ArboxReader,
  path: ArboxPath,
  query: ArboxQuery = {},
  max = 6000,
): Promise<{ records: ArboxRecord[]; capped: boolean }> {
  const records: ArboxRecord[] = [];
  let previous = '';
  for (let page = 1; ; page++) {
    const batch = await arbox.get(path, { ...query, page, limit: ARBOX_PAGE });
    const first = JSON.stringify(batch[0] ?? null);
    if (batch.length === 0 || (page > 1 && first === previous)) return { records, capped: false };
    previous = first;
    for (const r of batch) {
      if (records.length >= max) return { records, capped: true };
      records.push(r);
    }
    if (batch.length < ARBOX_PAGE) return { records, capped: false };
  }
}

const text = (v: unknown) =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';

/**
 * Checks the key and surveys the business: its places, active clients, team, active plans and open leads. The places
 * are read first, so a wrong key fails at once with `badKey`.
 */
export async function surveyArbox(
  arbox: ArboxReader,
  max = 6000,
): Promise<ImportConnectionSummary> {
  const locations = await arbox.get('/v3/locations', { limit: ARBOX_PAGE });
  const clients = await readAll(arbox, '/v3/users', { active: 1, only_clients: 1 }, max);
  const staff = await readAll(arbox, '/v3/users/allStaffMembers', {}, max);
  const plans = await readAll(arbox, '/v3/membershipTypes', { active: 1 }, max);
  const leads = await readAll(arbox, '/v3/leads', {}, max);
  const capped = clients.capped || staff.capped || plans.capped || leads.capped;
  return {
    locations: locations.map((l) => text(l.location_name)).filter(Boolean),
    clients: clients.records.length,
    staff: staff.records.length,
    plans: plans.records.length,
    leads: leads.records.length,
    ...(capped ? { capped } : {}),
  };
}

/** Everything the import reads from one Arbox business (raw records, as Arbox sent them). */
export interface ArboxBusiness {
  clients: ArboxRecord[];
  staff: ArboxRecord[];
  /** Active memberships: the plan, its price and what is owed. */
  memberships: ArboxRecord[];
  /** "קבועים": who is booked regularly into which class (day, hour, place, coach). */
  regulars: ArboxRecord[];
  /** "חוגים": children in courses, with their age and the family's group leader. */
  courses: ArboxRecord[];
  /** Some list reached its reading limit. */
  capped: boolean;
  /** Reports Arbox would not serve (the owner is told the groups or courses may be missing). */
  missing: ('regulars' | 'courses')[];
}

/**
 * Reads what the import needs from one Arbox business, list by list (at most `max` records each). A report Arbox does
 * not serve for this business (it answers an error) counts as empty: the clients alone still make families.
 */
export async function readArboxBusiness(arbox: ArboxReader, max = 6000): Promise<ArboxBusiness> {
  const clients = await readAll(arbox, '/v3/users', { active: 1, only_clients: 1 }, max);
  const staff = await readAll(arbox, '/v3/users/allStaffMembers', {}, max);
  const memberships = await readAll(arbox, '/v3/users/memberships', { active: 1 }, max);
  const missing: ArboxBusiness['missing'] = [];
  const report = async (name: string, as: 'regulars' | 'courses') => {
    try {
      return await readAll(arbox, `/v3/reports/${name}`, {}, max);
    } catch (e) {
      if (!(e instanceof ArboxError) || e.reason !== 'failed') throw e;
      missing.push(as);
      return { records: [], capped: false };
    }
  };
  const regulars = await report('regularsReport', 'regulars');
  const courses = await report('hugimBookingReport', 'courses');
  return {
    clients: clients.records,
    staff: staff.records,
    memberships: memberships.records,
    regulars: regulars.records,
    courses: courses.records,
    capped: [clients, staff, memberships, regulars, courses].some((l) => l.capped),
    missing,
  };
}

/** The key's last four characters, shown so the owner knows which key is in. */
export function arboxKeyHint(key: string): string {
  return key.trim().slice(-4);
}

/**
 * A business's Arbox in memory, for local runs, the E2E suite and the live demo (`RSWIM_ARBOX_FAKE=1`): fake people
 * only. A key containing "bad" is refused like a wrong key.
 */
export class FakeArbox implements ArboxReader {
  readonly calls: { path: string; query: ArboxQuery }[] = [];

  constructor(
    private readonly apiKey: string,
    private readonly data: Partial<Record<ArboxPath, ArboxRecord[]>> = FAKE_ARBOX_DATA,
  ) {}

  async get(path: ArboxPath, query: ArboxQuery = {}): Promise<ArboxRecord[]> {
    assertArboxRead(path);
    this.calls.push({ path, query });
    if (this.apiKey.includes('bad')) throw new ArboxError('badKey', 401);
    const all = this.data[path] ?? [];
    const limit = Number(query.limit ?? ARBOX_PAGE);
    const page = Number(query.page ?? 1);
    return all.slice((page - 1) * limit, page * limit);
  }
}

/** A small swim school on Arbox, every name and phone made up. */
export const FAKE_ARBOX_DATA: Partial<Record<ArboxPath, ArboxRecord[]>> = {
  '/v3/locations': [
    { location_id: '1', location_name: 'בריכת ההדר', address: 'רחוב הבריכה 1' },
    { location_id: '2', location_name: 'בריכת אפרת', address: 'רחוב המים 2' },
  ],
  '/v3/users': [
    {
      user_id: '101',
      first_name: 'נועה',
      last_name: 'לוי',
      phone: '0500000101',
      birthday: '2018-03-02',
      active: '1',
      user_role: 'user',
    },
    {
      user_id: '102',
      first_name: 'איתי',
      last_name: 'לוי',
      phone: '0500000101',
      birthday: '2016-07-19',
      active: '1',
      user_role: 'user',
    },
    {
      user_id: '103',
      first_name: 'מאיה',
      last_name: 'כהן',
      phone: '0500000103',
      birthday: '2019-11-30',
      active: '1',
      user_role: 'user',
    },
    {
      user_id: '104',
      first_name: 'רונית',
      last_name: 'כהן',
      phone: '0500000103',
      birthday: '1986-05-04',
      active: '1',
      user_role: 'user',
    },
    {
      user_id: '105',
      first_name: 'דוד',
      last_name: 'מזרחי',
      phone: '0500000105',
      birthday: '1979-01-15',
      active: '1',
      user_role: 'user',
    },
  ],
  '/v3/users/allStaffMembers': [
    {
      user_id: '201',
      first_name: 'יעל',
      last_name: 'מדריכה',
      phone: '0500000201',
      active: '1',
      user_role: 'coach',
    },
    {
      user_id: '202',
      first_name: 'אורי',
      last_name: 'מדריך',
      phone: '0500000202',
      active: '1',
      user_role: 'coach',
    },
  ],
  '/v3/membershipTypes': [
    {
      membership_type_id: '301',
      membership_type_name: 'חוג שחייה שבועי',
      price: '320',
      active: '1',
    },
    {
      membership_type_id: '302',
      membership_type_name: 'כרטיסייה 10 שיעורים',
      price: '900',
      active: '1',
    },
  ],
  '/v3/users/memberships': [
    {
      user_id: '101',
      membership_type_name: 'חוג שחייה שבועי',
      price: '320',
      debt: '0',
      active: '1',
    },
    {
      user_id: '102',
      membership_type_name: 'חוג שחייה שבועי',
      price: '320',
      debt: '320',
      active: '1',
    },
    {
      user_id: '103',
      membership_type_name: 'כרטיסייה 10 שיעורים',
      price: '900',
      debt: '0',
      active: '1',
    },
    {
      user_id: '105',
      membership_type_name: 'חוג שחייה שבועי',
      price: '320',
      debt: '0',
      active: '1',
    },
  ],
  '/v3/reports/regularsReport': [
    {
      user_id: '101',
      class_name: 'מתחילים',
      day_of_week: 'Sunday',
      start_time: '16:00:00',
      location_name: 'בריכת ההדר',
      staff_member: 'יעל מדריכה',
    },
    {
      user_id: '102',
      class_name: 'מתקדמים',
      day_of_week: 'Sunday',
      start_time: '17:00:00',
      location_name: 'בריכת ההדר',
      staff_member: 'יעל מדריכה',
    },
    {
      user_id: '102',
      class_name: 'כרישים',
      day_of_week: 'Thursday',
      start_time: '17:00:00',
      location_name: 'בריכת אפרת',
      staff_member: 'אורי מדריך',
    },
    {
      user_id: '103',
      class_name: 'מתחילים',
      day_of_week: 'Tuesday',
      start_time: '16:30:00',
      location_name: 'בריכת אפרת',
      staff_member: 'אורי מדריך',
    },
    {
      user_id: '105',
      class_name: 'מבוגרים',
      day_of_week: 'Monday',
      start_time: '20:00:00',
      location_name: 'בריכת ההדר',
      staff_member: 'יעל מדריכה',
    },
  ],
  '/v3/leads': [
    {
      user_id: '401',
      first_name: 'שירה',
      last_name: 'אברהם',
      phone: '0500000401',
      lead_status: 'חדש',
      lead_source: 'פייסבוק',
    },
    {
      user_id: '402',
      first_name: 'עומר',
      last_name: 'גולן',
      phone: '0500000402',
      lead_status: 'נקבע שיעור ניסיון',
      lead_source: 'אתר',
      location_name: 'בריכת אפרת',
    },
    {
      user_id: '403',
      first_name: 'נועה',
      last_name: 'שמש',
      phone: '0500000403',
      lead_status: 'בטיפול',
      lead_source: 'חבר מביא חבר',
    },
  ],
};
