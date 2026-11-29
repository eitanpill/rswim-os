import 'server-only';
import { openSupportVisit, type SupportVisit } from '@rswim/domain-platform/support';
import type { Session } from './auth/types';
import { db } from './db';

/**
 * The platform admin's open visit in the school they are working in now (support access), or null for everyone
 * else. One small query, only for platform admins inside a school.
 */
export async function supportVisitFor(session: Session): Promise<SupportVisit | null> {
  if (!session.isPlatformAdmin || !session.orgId) return null;
  return openSupportVisit(db(), session.userId, session.orgId);
}
