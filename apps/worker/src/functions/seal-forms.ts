/**
 * Every night at 03:40 each school's signed forms that are still stored in the clear (from before sealing existed, or
 * written while the web app had no RSWIM_MASTER_KEY) are sealed under the school's forms key (migration 0106).
 */
import { schema } from '@rswim/db';
import { asPlatform, withOrg } from '@rswim/db/service';
import { sealOpenSignatures } from '@rswim/domain-dive';
import { sealOpenSubmissions } from '@rswim/domain-enrollment';
import { getDb, inngest } from '../client';

export const formsSeal = inngest.createFunction(
  {
    id: 'forms-seal',
    triggers: [{ cron: 'TZ=Asia/Jerusalem 40 3 * * *' }, { event: 'forms/seal.run' }],
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    if (!process.env.RSWIM_MASTER_KEY) return { skipped: 'no master key' };
    const orgIds = await step.run('find-orgs', () =>
      asPlatform(getDb(), async (tx) =>
        (await tx.select({ id: schema.organizations.id }).from(schema.organizations)).map(
          (r) => r.id,
        ),
      ),
    );
    let sealed = 0;
    for (const orgId of orgIds) {
      sealed += await step.run(`seal-${orgId}`, () =>
        withOrg(getDb(), orgId, async (tx) => {
          const a = await sealOpenSubmissions(tx, orgId);
          const b = await sealOpenSignatures(tx, orgId);
          return a + b;
        }),
      );
    }
    return { orgs: orgIds.length, sealed };
  },
);
