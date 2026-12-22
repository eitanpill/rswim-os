/**
 * Another system the business connects so the smart import reads it directly instead of a file (Arbox first,
 * docs/imports/ARBOX.md). The owner pastes the system's key once; it is checked by surveying the business (places,
 * clients, team, plans, leads), sealed with the organization's data key and never shown again. Only the owner opens
 * it (`app.import_connection_key`), inside her own request: nothing runs in the background and nothing is written to
 * the other system.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ImportConnectionProvider,
  type ImportConnectionStatus,
  type ImportConnectionSummary,
} from '@rswim/contracts';
import { and, eq, schema, sql, type Tx } from '@rswim/db';
import {
  decryptField,
  DomainError,
  encryptField,
  orgDataKey,
  type ServiceContext,
} from '@rswim/domain-core';

const { importConnections } = schema;

/** Why a key did not work, as the reader of the other system says it (`ArboxError.reason`). */
export type ConnectionFailure = 'badKey' | 'unreachable' | 'rateLimited' | 'failed';
const FAILURES: readonly ConnectionFailure[] = ['badKey', 'unreachable', 'rateLimited', 'failed'];

/** Surveys the other system with a plain key (`surveyArbox` over `HttpArbox` or `FakeArbox`, or a test double). */
export type SurveyConnection = (
  provider: ImportConnectionProvider,
  key: string,
) => Promise<ImportConnectionSummary>;

export const ConnectImportSystemInput = z.object({
  provider: ImportConnectionProvider,
  key: z.string().trim().min(8).max(500),
});
export type ConnectImportSystemInput = z.input<typeof ConnectImportSystemInput>;

const enc = (rowId: string) => ({ table: 'import_connections', column: 'enc_key', rowId });

/** The reason a survey failed: the reader's own reason, else `failed`. */
export function failureOf(e: unknown): ConnectionFailure {
  const reason = (e as { reason?: unknown } | null)?.reason;
  return FAILURES.includes(reason as ConnectionFailure) ? (reason as ConnectionFailure) : 'failed';
}

export interface ImportConnectionView {
  id: string;
  provider: ImportConnectionProvider;
  status: ImportConnectionStatus;
  keyHint: string;
  summary: ImportConnectionSummary | null;
  checkedAt: Date | null;
  checkError: ConnectionFailure | null;
}

/** The business's connected systems as the owner and the office see them: never the key. */
export async function listImportConnections(tx: Tx): Promise<ImportConnectionView[]> {
  const rows = await tx
    .select({
      id: importConnections.id,
      provider: importConnections.provider,
      status: importConnections.status,
      keyHint: importConnections.keyHint,
      summary: importConnections.summary,
      checkedAt: importConnections.checkedAt,
      checkError: importConnections.checkError,
    })
    .from(importConnections)
    .orderBy(importConnections.provider);
  return rows.map((r) => ({
    ...r,
    provider: r.provider as ImportConnectionProvider,
    status: r.status as ImportConnectionStatus,
    summary: (r.summary as ImportConnectionSummary | null) ?? null,
    checkError: (r.checkError as ConnectionFailure | null) ?? null,
  }));
}

/**
 * The owner connects (or replaces) a system's key. The survey runs first: a key the system refuses is not saved at
 * all, while a system that did not answer (down, slow, busy) keeps the key as `failed` so she can check again later.
 */
export async function connectImportSystem(
  tx: Tx,
  ctx: ServiceContext,
  raw: ConnectImportSystemInput,
  opts: { survey: SurveyConnection },
) {
  const input = ConnectImportSystemInput.parse(raw);
  const dek = await orgDataKey(tx, ctx.orgId);
  if (!dek) throw new DomainError('payments.errors.noMasterKey');

  let summary: ImportConnectionSummary | null = null;
  let error: ConnectionFailure | null = null;
  try {
    summary = await opts.survey(input.provider, input.key);
  } catch (e) {
    error = failureOf(e);
  }
  if (error === 'badKey') throw new DomainError('imports.connect.errors.badKey');

  const [existing] = await tx
    .select({ id: importConnections.id })
    .from(importConnections)
    .where(
      and(
        eq(importConnections.organizationId, ctx.orgId),
        eq(importConnections.provider, input.provider),
      ),
    );
  const rowId = existing?.id ?? randomUUID();
  const status: ImportConnectionStatus = error ? 'failed' : 'connected';
  const values = {
    status,
    encKey: encryptField(dek, input.key, enc(rowId)),
    keyHint: input.key.slice(-4),
    summary,
    checkedAt: new Date(),
    checkError: error,
    connectedBy: ctx.userId,
  };
  if (existing) {
    const done = await tx
      .update(importConnections)
      .set(values)
      .where(eq(importConnections.id, rowId))
      .returning({ id: importConnections.id });
    if (done.length === 0) throw new DomainError('imports.connect.errors.ownerOnly');
  } else {
    await tx
      .insert(importConnections)
      .values({ id: rowId, organizationId: ctx.orgId, provider: input.provider, ...values });
  }
  return { id: rowId, status, error, summary };
}

/**
 * The sealed key of a connected system, opened for the owner alone (null for anyone else, or when it was
 * disconnected).
 */
export async function openImportKey(
  tx: Tx,
  ctx: ServiceContext,
  provider: ImportConnectionProvider,
): Promise<string | null> {
  const r = await tx.execute<{ k: Buffer | null }>(
    sql`select app.import_connection_key(${provider}) as k`,
  );
  const sealed = r.rows[0]?.k;
  if (!sealed) return null;
  const [row] = await tx
    .select({ id: importConnections.id })
    .from(importConnections)
    .where(eq(importConnections.provider, provider));
  if (!row) return null;
  const dek = await orgDataKey(tx, ctx.orgId);
  if (!dek) throw new DomainError('payments.errors.noMasterKey');
  return decryptField(dek, sealed, enc(row.id));
}

/** The owner checks the saved key again (after a failure, or to refresh the counts). */
export async function checkImportSystem(
  tx: Tx,
  ctx: ServiceContext,
  raw: { provider: ImportConnectionProvider },
  opts: { survey: SurveyConnection },
) {
  const provider = ImportConnectionProvider.parse(raw.provider);
  const key = await openImportKey(tx, ctx, provider);
  if (!key) throw new DomainError('imports.connect.errors.notConnected');
  let summary: ImportConnectionSummary | null = null;
  let error: ConnectionFailure | null = null;
  try {
    summary = await opts.survey(provider, key);
  } catch (e) {
    error = failureOf(e);
  }
  const status: ImportConnectionStatus = error ? 'failed' : 'connected';
  await tx
    .update(importConnections)
    .set({
      status,
      checkedAt: new Date(),
      checkError: error,
      ...(summary ? { summary } : {}),
    })
    .where(eq(importConnections.provider, provider));
  return { status, error, summary };
}

/** Disconnects: the key is wiped; what was already imported stays. */
export async function disconnectImportSystem(tx: Tx, raw: { provider: ImportConnectionProvider }) {
  const provider = ImportConnectionProvider.parse(raw.provider);
  const rows = await tx
    .delete(importConnections)
    .where(eq(importConnections.provider, provider))
    .returning({ id: importConnections.id });
  if (rows.length === 0) throw new DomainError('imports.connect.errors.notConnected');
}
