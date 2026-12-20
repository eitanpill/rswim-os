/**
 * The WhatsApp scan at setup (Pit 2026-12-20): once a school connects its WhatsApp (its GHL sub-account, or its own
 * number with the phone app's history), the worker reads its chats with Claude and prepares two things for the owner:
 * a smart-import draft of the children who attend today with their groups (reviewed and saved on the import screen),
 * and the business's recurring answers as suggestions on the bot screen (the bot uses none before she approves it).
 * Nothing is sent to anyone and nothing is saved to families from here.
 *
 * A scan lives in `import_runs` (provider 'whatsapp', kind 'scan'): `source` says whether it started by itself and from
 * where it read, `stats` the counts, `created.draftId` the import draft it made.
 */
import { sql, type Tx } from '@rswim/db';
import { DomainError, emit, type ServiceContext } from '@rswim/domain-core';
import { createSmartDraft } from './smart';
import {
  rosterOfScan,
  rosterSheet,
  type ScanChatMeta,
  type ScanChild,
} from './whatsapp-scan-policies';

export const WHATSAPP_SCAN_REQUESTED = 'imports.whatsapp_scan_requested';
const PROVIDER = 'whatsapp';

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

export interface WhatsappScan {
  id: string;
  status: 'running' | 'succeeded' | 'failed';
  auto: boolean;
  /** Where the chats came from: 'ghl' or 'meta'; null until the worker started. */
  from: string | null;
  stats: Record<string, number>;
  draftId: string | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

interface ScanRow {
  id: string;
  status: WhatsappScan['status'];
  source: { auto?: boolean; from?: string } | null;
  stats: Record<string, number> | null;
  created: { draftId?: string } | null;
  error: string | null;
  started_at: Date | string;
  finished_at: Date | string | null;
}

const toScan = (r: ScanRow): WhatsappScan => ({
  id: r.id,
  status: r.status,
  auto: r.source?.auto === true,
  from: r.source?.from ?? null,
  stats: r.stats ?? {},
  draftId: r.created?.draftId ?? null,
  error: r.error,
  startedAt: new Date(r.started_at),
  finishedAt: r.finished_at ? new Date(r.finished_at) : null,
});

/** The newest scan of this business, or null. */
export async function latestWhatsappScan(tx: Tx): Promise<WhatsappScan | null> {
  const [r] = await rows<ScanRow>(
    tx,
    sql`select id, status, source, stats, created, error, created_at as started_at, finished_at from import_runs
        where provider = ${PROVIDER} and kind = 'scan' order by created_at desc limit 1`,
  );
  return r ? toScan(r) : null;
}

export async function getWhatsappScan(tx: Tx, id: string): Promise<WhatsappScan | null> {
  const [r] = await rows<ScanRow>(
    tx,
    sql`select id, status, source, stats, created, error, created_at as started_at, finished_at from import_runs
        where id = ${id} and provider = ${PROVIDER} and kind = 'scan'`,
  );
  return r ? toScan(r) : null;
}

/**
 * Asks the worker to scan. The owner may ask again at any time but one that is still running (an hour at most); a
 * scan that starts by itself (`auto`, when WhatsApp is connected) runs only for a business that never had one.
 * Answers the scan's id, or null when an automatic one was not needed.
 */
export async function requestWhatsappScan(
  tx: Tx,
  ctx: ServiceContext,
  opts: { auto: boolean },
): Promise<string | null> {
  const [busy] = await rows<{ id: string; auto: boolean }>(
    tx,
    sql`select id from import_runs where provider = ${PROVIDER} and kind = 'scan' and status = 'running'
          and created_at > now() - interval '1 hour' limit 1`,
  );
  if (busy) {
    if (opts.auto) return null;
    throw new DomainError('whatsappScan.errors.running');
  }
  if (opts.auto) {
    const [any] = await rows<{ id: string }>(
      tx,
      sql`select id from import_runs where provider = ${PROVIDER} and kind = 'scan' and status <> 'failed' limit 1`,
    );
    if (any) return null;
  }
  const [run] = await rows<{ id: string }>(
    tx,
    sql`insert into import_runs (organization_id, provider, kind, status, source, created_by)
        values (${ctx.orgId}, ${PROVIDER}, 'scan', 'running', ${JSON.stringify({ auto: opts.auto })}::jsonb,
                ${ctx.userId})
        returning id`,
  );
  const id = (run as { id: string }).id;
  await emit(tx, {
    organizationId: ctx.orgId,
    type: WHATSAPP_SCAN_REQUESTED,
    payload: { scanId: id },
    idempotencyKey: `${WHATSAPP_SCAN_REQUESTED}:${id}`,
  });
  return id;
}

/** The worker says where it reads from, once it knows. */
export async function startWhatsappScan(tx: Tx, scanId: string, from: 'ghl' | 'meta') {
  await tx.execute(
    sql`update import_runs set source = coalesce(source, '{}'::jsonb) || ${JSON.stringify({ from })}::jsonb
        where id = ${scanId} and status = 'running'`,
  );
}

/**
 * The worker's result: the roster becomes an import draft (when it has rows), the counts go on the scan. Answers the
 * draft's id. A scan that is no longer running is left alone, so a retried step does nothing twice.
 */
export async function finishWhatsappScan(
  tx: Tx,
  ctx: ServiceContext,
  scanId: string,
  result: {
    children: readonly ScanChild[];
    chats: ReadonlyMap<number, ScanChatMeta>;
    business: 'swim' | 'freediving';
    stats: Record<string, number>;
  },
): Promise<string | null> {
  const scan = await getWhatsappScan(tx, scanId);
  if (!scan || scan.status !== 'running') return scan?.draftId ?? null;
  const roster = rosterOfScan(result.business === 'swim' ? result.children : [], result.chats);
  const draftId =
    roster.rows.length > 0
      ? await createSmartDraft(tx, ctx, {
          fileNames: ['WhatsApp'],
          sheets: [rosterSheet(roster.rows)],
        })
      : null;
  const stats = {
    ...result.stats,
    rows: roster.rows.length,
    groups: roster.groups,
    noSlot: roster.noSlot,
    noPhone: roster.noPhone,
    leads: roster.leads,
    past: roster.past,
  };
  await tx.execute(
    sql`update import_runs set status = 'succeeded', finished_at = now(), stats = ${JSON.stringify(stats)}::jsonb,
               created = ${JSON.stringify(draftId ? { draftId } : {})}::jsonb
        where id = ${scanId}`,
  );
  return draftId;
}

/** Records why the scan failed, where the owner sees it. */
export async function failWhatsappScan(tx: Tx, scanId: string, error: string) {
  await tx.execute(
    sql`update import_runs set status = 'failed', error = ${error.slice(0, 500)}, finished_at = now()
        where id = ${scanId} and status = 'running'`,
  );
}
