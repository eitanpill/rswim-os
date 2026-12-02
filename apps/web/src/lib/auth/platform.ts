import type { Session } from './types';

/** Where a platform admin confirms the code from their authenticator app before the console opens. */
export const SECOND_FACTOR_PATH = '/me/security';

/**
 * Whether this session may use the platform console and enter schools: a platform admin who signed in with a second
 * factor. Dev sign-in (refused on production) has none and passes, so local runs and the E2E suite keep working.
 */
export function platformAccess(session: Session | null): 'ok' | 'notAdmin' | 'secondFactor' {
  if (!session?.isPlatformAdmin) return 'notAdmin';
  if (session.mode === 'dev' || session.secondFactor) return 'ok';
  return 'secondFactor';
}
