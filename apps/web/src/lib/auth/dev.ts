/**
 * Local-only login that skips Supabase: pick a demo persona, get a cookie.
 * Enabled with RSWIM_DEV_AUTH=1 (never on a Vercel production deployment), or on the public live demo
 * (RSWIM_DEMO_MODE=1), which runs on fake data and fake providers only (deploy/demo).
 * The personas match the fake seed data (packages/db/src/personas.ts).
 *
 * The cookie holds a persona key. A newcomer who has just opened a school holds `newcomer@<orgId>`: they are that
 * school's owner. Someone who has just joined a freediving club through its link holds `diveNewcomer@<orgId>`: they
 * are a diver (customer) there. The two-hats persona holds `twoHats@<orgId>` for the school it picked from its switcher.
 * The parents who find their school in the app hold `familyNewcomer@<orgId>` / `knownParent@<orgId>` once they joined.
 * The database checks the membership on every statement regardless.
 */
import {
  ACCOUNT_PERSONAS,
  DEMO_ORG,
  DIVE_MANAGER_PERMISSIONS,
  DIVE_ORG,
  DIVE_PERSONAS,
  PERSONAS,
  SECOND_ORG,
  TWO_HATS_ROLES,
  type AccountPersonaKey,
  type DivePersonaKey,
  type PersonaKey,
} from '@rswim/db/personas';
import { demoProfile } from '@rswim/db/demo-profiles';
import type { Session } from './types';

export const DEV_COOKIE = 'rswim_dev_session';

/** The public live demo: persona sign-in, a demo banner, fake providers only, data reset nightly. */
export function isDemoMode(): boolean {
  return process.env.RSWIM_DEMO_MODE === '1';
}

export function isDevAuthEnabled(): boolean {
  // Staging and production (RSWIM_ENV) never offer persona sign-in, whatever else is set by mistake.
  if (process.env.RSWIM_ENV === 'production' || process.env.RSWIM_ENV === 'staging') return false;
  if (isDemoMode()) return true;
  return process.env.RSWIM_DEV_AUTH === '1' && process.env.VERCEL_ENV !== 'production';
}

/** On the live demo the owner wears the first name the demo was seeded with (its profile, or RSWIM_DEMO_OWNER_NAME). */
export function personaName(key: DevKey): string {
  if (key === 'owner' && isDemoMode()) return `${demoProfile().ownerFirstName} (דמו)`;
  if (key in DIVE_PERSONAS) return DIVE_PERSONAS[key as DivePersonaKey].name;
  return key in PERSONAS
    ? PERSONAS[key as PersonaKey].name
    : ACCOUNT_PERSONAS[key as AccountPersonaKey].name;
}

export type DevKey = PersonaKey | AccountPersonaKey | DivePersonaKey;

export const isPersonaKey = (v: unknown): v is DevKey =>
  typeof v === 'string' && (v in PERSONAS || v in ACCOUNT_PERSONAS || v in DIVE_PERSONAS);

export const isDivePersona = (k: DevKey): k is DivePersonaKey => k in DIVE_PERSONAS;

/** Personas whose cookie may name a school: the one they opened, joined or picked. */
const ORG_SUFFIX_KEYS = new Set<DevKey>([
  'newcomer',
  // The platform admin inside a school it entered from the console (support access, owner there).
  'platform',
  'diveNewcomer',
  'twoHats',
  'familyNewcomer',
  'knownParent',
]);

/** Parents who find their swim school in the app (store launch, stage 4): a parent at the school they joined. */
export const FAMILY_FINDERS = new Set<DevKey>(['familyNewcomer', 'knownParent']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function devSessionFor(
  key: DevKey,
  orgId?: string,
  vertical?: 'swim' | 'freediving',
): Session {
  if (key === 'newcomer' || key === 'platform') {
    const p = ACCOUNT_PERSONAS[key];
    const owner = orgId !== undefined;
    return {
      userId: p.userId,
      orgId: owner ? orgId : null,
      role: owner ? 'owner' : null,
      permissions: [],
      isPlatformAdmin: key === 'platform',
      displayName: p.name,
      ...(owner ? { vertical: vertical ?? 'swim' } : {}),
      mode: 'dev',
    };
  }
  if (key === 'diveNewcomer') {
    const joined = orgId !== undefined;
    return {
      userId: ACCOUNT_PERSONAS.diveNewcomer.userId,
      orgId: joined ? orgId : null,
      role: joined ? 'parent' : null,
      permissions: [],
      isPlatformAdmin: false,
      displayName: ACCOUNT_PERSONAS.diveNewcomer.name,
      ...(joined ? { vertical: 'freediving' as const } : {}),
      mode: 'dev',
    };
  }
  if (key === 'familyNewcomer' || key === 'knownParent') {
    const p = ACCOUNT_PERSONAS[key];
    const joined = orgId !== undefined;
    return {
      userId: p.userId,
      orgId: joined ? orgId : null,
      role: joined ? 'parent' : null,
      permissions: [],
      isPlatformAdmin: false,
      displayName: p.name,
      ...(joined ? { vertical: 'swim' as const } : {}),
      mode: 'dev',
    };
  }
  if (key === 'leaver') {
    return {
      userId: ACCOUNT_PERSONAS.leaver.userId,
      orgId: SECOND_ORG.id,
      role: 'parent',
      permissions: [],
      isPlatformAdmin: false,
      displayName: ACCOUNT_PERSONAS.leaver.name,
      orgName: SECOND_ORG.name,
      vertical: 'swim',
      mode: 'dev',
    };
  }
  if (key === 'twoHats') {
    // An instructor at the demo school and a parent at the second one; the cookie says which school they picked.
    const picked = orgId === SECOND_ORG.id ? SECOND_ORG : DEMO_ORG;
    return {
      userId: ACCOUNT_PERSONAS.twoHats.userId,
      orgId: picked.id,
      role: TWO_HATS_ROLES[picked.id],
      permissions: [],
      isPlatformAdmin: false,
      displayName: ACCOUNT_PERSONAS.twoHats.name,
      orgName: picked.name,
      vertical: 'swim',
      mode: 'dev',
    };
  }
  if (isDivePersona(key)) {
    const d = DIVE_PERSONAS[key];
    return {
      userId: d.userId,
      orgId: DIVE_ORG.id,
      role: d.role,
      permissions: key === 'diveManager' ? [...DIVE_MANAGER_PERMISSIONS] : [],
      isPlatformAdmin: false,
      displayName: d.name,
      orgName: DIVE_ORG.name,
      vertical: 'freediving',
      mode: 'dev',
    };
  }
  const p = PERSONAS[key];
  return {
    userId: p.userId,
    orgId: DEMO_ORG.id,
    role: p.role,
    permissions: [],
    isPlatformAdmin: false,
    displayName: personaName(key),
    orgName: DEMO_ORG.name,
    vertical: 'swim',
    mode: 'dev',
  };
}

/**
 * The cookie value for a persona, optionally inside a school it just opened (and, for a newly opened school, its
 * kind: `newcomer@<orgId>@freediving` lands in /dive).
 */
export const devCookieValue = (key: DevKey, orgId?: string, vertical?: 'swim' | 'freediving') =>
  orgId ? `${key}@${orgId}${vertical ? `@${vertical}` : ''}` : key;

/**
 * Without Supabase (local runs, E2E, the live demo) a new owner's sign-up makes a real row in auth.users and this
 * cookie stands in for their session: `signup.<userId>`, then `signup.<userId>@<orgId>@<vertical>` once they opened
 * their business. Only where persona sign-in is allowed; the database checks memberships on every statement.
 */
const SIGNUP_PREFIX = 'signup.';
export const signupCookieValue = (
  userId: string,
  orgId?: string,
  vertical?: 'swim' | 'freediving',
) => `${SIGNUP_PREFIX}${userId}${orgId ? `@${orgId}${vertical ? `@${vertical}` : ''}` : ''}`;

/** The user id of a fake sign-up session's cookie, or null for anything else. */
export function signupUserId(value: string | undefined): string | null {
  if (!value?.startsWith(SIGNUP_PREFIX)) return null;
  const id = value.slice(SIGNUP_PREFIX.length).split('@')[0] ?? '';
  return UUID.test(id) ? id : null;
}

function readSignupCookie(value: string): Session | null {
  const [head, orgId, vertical, ...rest] = value.split('@');
  const userId = signupUserId(head);
  if (!userId || rest.length) return null;
  if (orgId !== undefined && !UUID.test(orgId)) return null;
  if (vertical !== undefined && vertical !== 'swim' && vertical !== 'freediving') return null;
  return {
    userId,
    orgId: orgId ?? null,
    role: orgId ? 'owner' : null,
    permissions: [],
    isPlatformAdmin: false,
    ...(orgId ? { vertical: (vertical ?? 'swim') as 'swim' | 'freediving' } : {}),
    mode: 'dev',
  };
}

export function readDevCookie(value: string | undefined): Session | null {
  if (!value || !isDevAuthEnabled()) return null;
  if (value.startsWith(SIGNUP_PREFIX)) return readSignupCookie(value);
  const [key, orgId, vertical, ...rest] = value.split('@');
  if (rest.length) return null;
  if (
    vertical !== undefined &&
    ((key !== 'newcomer' && key !== 'platform') ||
      (vertical !== 'swim' && vertical !== 'freediving'))
  )
    return null;
  if (!isPersonaKey(key)) return null;
  if (orgId !== undefined && (!ORG_SUFFIX_KEYS.has(key) || !UUID.test(orgId))) return null;
  if (key === 'twoHats' && orgId !== undefined && !(orgId in TWO_HATS_ROLES)) return null;
  return devSessionFor(key, orgId, vertical as 'swim' | 'freediving' | undefined);
}
