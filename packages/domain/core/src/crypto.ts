/**
 * Envelope encryption for sensitive fields (ID numbers, medical notes, bank details) — ADR-0005.
 * A per-org data key (DEK) encrypts fields; the DEK is stored wrapped by the master key (KEK) from the environment.
 * Format of every ciphertext: version (1 byte) | iv (12) | auth tag (16) | ciphertext.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { sql, type Tx } from '@rswim/db';

const VERSION = 1;
const IV_LEN = 12;
const TAG_LEN = 16;

function seal(key: Buffer, plaintext: Buffer, aad: string): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]);
}

function open(key: Buffer, sealed: Buffer, aad: string): Buffer {
  if (sealed[0] !== VERSION) throw new Error(`Unsupported ciphertext version ${sealed[0]}`);
  const iv = sealed.subarray(1, 1 + IV_LEN);
  const tag = sealed.subarray(1 + IV_LEN, 1 + IV_LEN + TAG_LEN);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(1 + IV_LEN + TAG_LEN)), decipher.final()]);
}

export function parseMasterKey(base64: string | undefined): Buffer {
  if (!base64) throw new Error('RSWIM_MASTER_KEY is not set');
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) throw new Error('RSWIM_MASTER_KEY must be 32 bytes, base64-encoded');
  return key;
}

/** Creates a fresh data key for an org and returns it with its wrapped form for org_keys.wrapped_dek. */
export function createDataKey(masterKey: Buffer, orgId: string): { dek: Buffer; wrapped: Buffer } {
  const dek = randomBytes(32);
  return { dek, wrapped: seal(masterKey, dek, `dek:${orgId}`) };
}

export function unwrapDataKey(masterKey: Buffer, orgId: string, wrapped: Buffer): Buffer {
  return open(masterKey, wrapped, `dek:${orgId}`);
}

/**
 * Encrypts one field. The AAD binds the ciphertext to its table, column and row, so a value copied into
 * another row or column will not decrypt.
 */
export function encryptField(dek: Buffer, value: string, context: FieldContext): Buffer {
  return seal(dek, Buffer.from(value, 'utf8'), aadFor(context));
}

export function decryptField(dek: Buffer, sealed: Buffer, context: FieldContext): string {
  return open(dek, sealed, aadFor(context)).toString('utf8');
}

export interface FieldContext {
  table: string;
  column: string;
  rowId: string;
}

const aadFor = (c: FieldContext) => `${c.table}.${c.column}:${c.rowId}`;

/**
 * The org's data key, for services that write or read encrypted fields as the office or the tenant's worker. The
 * database hands out the wrapped key of the caller's own organization only (app.wrapped_dek); unwrapping it needs
 * RSWIM_MASTER_KEY. Returns null when either is missing, and the caller refuses the operation.
 */
export async function orgDataKey(
  tx: Tx,
  orgId: string,
  masterKeyBase64 = process.env.RSWIM_MASTER_KEY,
): Promise<Buffer | null> {
  if (!masterKeyBase64) return null;
  const r = await tx.execute(sql`select app.wrapped_dek() as k`);
  const wrapped = (r.rows[0] as { k: Buffer | null } | undefined)?.k;
  if (!wrapped) return null;
  return unwrapDataKey(parseMasterKey(masterKeyBase64), orgId, wrapped);
}

/**
 * The school's forms key: health answers, drawn signatures and insurance policy numbers are sealed with it (migration
 * 0106). Any member's session gets it from the database (families and divers sign and read their own forms; row
 * security decides which rows), and it opens nothing else. With `create`, the first writer makes and stores it.
 * Returns null without RSWIM_MASTER_KEY, or when the school has none yet and `create` is off.
 */
export async function formsKey(
  tx: Tx,
  orgId: string,
  { create = false }: { create?: boolean } = {},
  masterKeyBase64 = process.env.RSWIM_MASTER_KEY,
): Promise<Buffer | null> {
  if (!masterKeyBase64) return null;
  const master = parseMasterKey(masterKeyBase64);
  const aad = `forms:${orgId}`;
  const r = await tx.execute(sql`select app.forms_key() as k`);
  let wrapped = (r.rows[0] as { k: Buffer | null } | undefined)?.k ?? null;
  if (!wrapped && create) {
    const fresh = seal(master, randomBytes(32), aad);
    const s = await tx.execute(sql`select app.set_forms_key(${fresh}) as k`);
    wrapped = (s.rows[0] as { k: Buffer | null } | undefined)?.k ?? null;
  }
  return wrapped ? open(master, wrapped, aad) : null;
}

/** Seals any JSON value (form answers, signature strokes) bound to its table, column and row. */
export function sealJson(key: Buffer, value: unknown, context: FieldContext): Buffer {
  return encryptField(key, JSON.stringify(value), context);
}

export function openJson<T>(key: Buffer, sealed: Buffer, context: FieldContext): T {
  return JSON.parse(decryptField(key, sealed, context)) as T;
}
