import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  IMPORT_CONNECTION_PROVIDERS,
  IMPORT_CONNECTION_STATUSES,
  IMPORT_KINDS,
} from '@rswim/contracts';
import { bytea, createdAt, id, inList, orgId, updatedAt } from './_helpers';
import { organizations } from './tenancy';

/** One row per import (GHL contacts, or a file of families, divers or staff): counts in `stats`, a line per source record in `report`. */
export const importRuns = pgTable(
  'import_runs',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('running'),
    stats: jsonb('stats').notNull().default({}),
    report: jsonb('report').notNull().default([]),
    error: text('error'),
    createdBy: uuid('created_by'),
    startedAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** A file import: the uploaded file's name, its table while it is a draft ({ headers, rows }), and its mapping. */
    fileName: text('file_name'),
    source: jsonb('source'),
    mapping: jsonb('mapping').notNull().default({}),
    /** What a saved file import created ({ households, students, divers, staff }: ids), for taking it back. */
    created: jsonb('created').notNull().default({}),
    committedAt: timestamp('committed_at', { withTimezone: true }),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
  },
  (t) => [
    unique('import_runs_org_id').on(t.organizationId, t.id),
    index('import_runs_org_started').on(t.organizationId, t.startedAt),
    check(
      'import_runs_status_check',
      sql`${t.status} in ('draft', 'running', 'succeeded', 'failed', 'undone')`,
    ),
  ],
);

/**
 * What schools taught the import brain about column headers (stage ב׳ 5b): one row per school, kind of sheet and
 * header (normalized), with the field its owner gave that header when she corrected a smart import she saved. Only
 * headers and field names, never a row. Read across schools only through `app.shared_import_headers()`, which answers
 * a header once at least three schools taught it the same field. Control plane only: no signed-in role reads it.
 */
export const importHeaderLessons = pgTable(
  'import_header_lessons',
  {
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    header: text('header').notNull(),
    field: text('field').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.kind, t.header] }),
    index('import_header_lessons_kind_header').on(t.kind, t.header),
    check('import_header_lessons_kind_check', sql.raw(`kind in (${inList(IMPORT_KINDS)})`)),
    check(
      'import_header_lessons_size_check',
      sql`char_length(${t.header}) between 1 and 60 and char_length(${t.field}) between 1 and 40`,
    ),
  ],
);

/**
 * Another system a business connects so the smart import reads it directly (Arbox first): one row per system. The key
 * is sealed with the org's data key (`enc_key`); signed-in users never select it (column grants, migration 0119), and
 * only the owner opens it, through `app.import_connection_key()`, to read the system for an import. Nothing is ever
 * written to the other system. `summary` is what the last check found (`ImportConnectionSummary`).
 */
export const importConnections = pgTable(
  'import_connections',
  {
    id: id(),
    organizationId: orgId().references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    status: text('status').notNull().default('connected'),
    encKey: bytea('enc_key').notNull(),
    /** The key's last four characters, so the owner knows which key is in. */
    keyHint: text('key_hint').notNull(),
    summary: jsonb('summary'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    checkError: text('check_error'),
    connectedBy: uuid('connected_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('import_connections_org_id').on(t.organizationId, t.id),
    unique('import_connections_org_provider').on(t.organizationId, t.provider),
    check(
      'import_connections_provider_check',
      sql.raw(`provider in (${inList(IMPORT_CONNECTION_PROVIDERS)})`),
    ),
    check(
      'import_connections_status_check',
      sql.raw(`status in (${inList(IMPORT_CONNECTION_STATUSES)})`),
    ),
  ],
);
