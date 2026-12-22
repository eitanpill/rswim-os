'use server';

/**
 * Importing a file from the previous system (SaaS stage 5), for a swim school (/admin/import) and a freediving club
 * (/dive/import): upload or link, check the columns, preview, save, take back within a day, and ask imported families
 * to sign a new standing order.
 */
import { getTranslations } from 'next-intl/server';
import '@/lib/brain-modules';
import { z } from 'zod';
import {
  IMPORT_KINDS_BY_VERTICAL,
  ImportKind,
  SMART_MAX_FILES,
  UPLOAD_MAX_BYTES,
} from '@rswim/contracts';
import { DomainError, toDomainError } from '@rswim/domain-core';
import { confirmCopilotAction, dismissCopilotAction } from '@rswim/domain-copilot';
import {
  askImportQuestions,
  carryCorrections,
  closeImportQuestions,
  CommitInput,
  commitImport,
  getSmartImport,
  proposeImportFollowups,
  commitSmartImport,
  createImportDraft,
  createSmartDraft,
  discardImport,
  discardSmartImport,
  keepApart,
  KeepApartInput,
  setupChoice,
  SetupChoiceInput,
  fetchSheet,
  fetchWorkbook,
  MappingInput,
  readSheets,
  readTable,
  requestMandates,
  saveMapping,
  saveSmartSheet,
  SmartCommitInput,
  SmartSheetInput,
  teachSharedHeaders,
  undoImport,
  undoSmartImport,
  type NamedTable,
  type SmartSheet,
  ARBOX_FILE_NAME,
  ARBOX_LINK,
  lastLinkImport,
  arboxSheets,
  openImportKey,
  type Table,
} from '@rswim/domain-imports';
import { ArboxError, readAll, readArboxBusiness } from '@rswim/integrations';
import { bringArboxLeads } from '@rswim/domain-crm';
import { chosenFile } from './dive-files';
import { arboxOffered, arboxReader } from './import-connections';
import { todayIL } from './options';
import type { FormState } from './form-state';
import { runForm } from './forms';
import { readSmartUpload, suggestMapping } from './imports';
import { requestOrigin } from './payments';
import { getSession } from './auth/session';
import { withControlPlane, withSession } from './db';

const Base = z.enum(['/admin/import', '/dive/import']);
const base = (fd: FormData) => Base.catch('/admin/import').parse(fd.get('base'));

/** Reads the upload (a file or a Google Sheets link) before any database work, so a slow download holds no lock. */
async function readSource(fd: FormData): Promise<{ table: Table; fileName: string }> {
  const file = chosenFile(fd, 'file');
  const link = String(fd.get('sheetUrl') ?? '').trim();
  if (file) {
    if (file.size > UPLOAD_MAX_BYTES) throw new DomainError('imports.errors.tooLarge');
    return {
      table: await readTable(file.name, new Uint8Array(await file.arrayBuffer())),
      fileName: file.name,
    };
  }
  if (link) return { table: await fetchSheet(link), fileName: 'Google Sheets' };
  throw new DomainError('imports.errors.noFile');
}

export async function uploadImportAction(_: FormState, fd: FormData): Promise<FormState> {
  const t = await getTranslations();
  const session = await getSession();
  const kinds: readonly string[] = IMPORT_KINDS_BY_VERTICAL[session?.vertical ?? 'swim'];
  const kind = ImportKind.safeParse(fd.get('kind'));
  if (!kind.success || !kinds.includes(kind.data)) {
    return {
      ok: false,
      errors: { kind: t('forms.errors.invalid') },
      message: t('forms.fixErrors'),
    };
  }
  let source: { table: Table; fileName: string };
  try {
    source = await readSource(fd);
  } catch (e) {
    const de = toDomainError(e);
    if (!de) throw e;
    return { ok: false, errors: {}, message: t(de.code, de.params) };
  }
  const mapping = await suggestMapping(kind.data, source.table);
  const to = base(fd);
  return runForm(
    fd,
    z.object({}),
    (tx, ctx) => createImportDraft(tx, ctx, { kind: kind.data, ...source, mapping }),
    { redirectTo: (id) => `${to}/${id}` },
  );
}

export async function saveMappingAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(fd, MappingInput, (tx, _ctx, input) => saveMapping(tx, input), {
    // The form is drawn again from the saved mapping (and the preview below it), which is the confirmation.
    revalidate: `${to}/${String(fd.get('importId'))}`,
  });
}

export async function discardImportAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(
    fd,
    z.object({ importId: z.uuid() }),
    (tx, _ctx, { importId }) => discardImport(tx, importId),
    { redirectTo: () => to },
  );
}

export async function commitImportAction(_: FormState, fd: FormData) {
  const to = base(fd);
  const t = await getTranslations('imports');
  return runForm(
    fd,
    CommitInput,
    (tx, ctx, input) => commitImport(tx, ctx, input, { balanceDescription: t('balanceEntry') }),
    { revalidate: [to, `${to}/${String(fd.get('importId'))}`], success: 'imports.saved' },
  );
}

export async function undoImportAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(
    fd,
    z.object({ importId: z.uuid() }),
    (tx, _ctx, { importId }) => undoImport(tx, importId),
    {
      revalidate: [to, `${to}/${String(fd.get('importId'))}`],
      success: (r, tr) => tr('imports.undone', { removed: r.removed, kept: r.kept }),
    },
  );
}

export async function requestMandatesAction(_: FormState, fd: FormData) {
  const to = base(fd);
  const t = await getTranslations('imports');
  const publicUrl = await requestOrigin();
  return runForm(
    fd,
    z.object({ importId: z.uuid() }),
    async (tx, ctx, { importId }) => {
      try {
        return await requestMandates(tx, ctx, {
          importId,
          publicUrl,
          description: t('mandateDescription'),
        });
      } catch (e) {
        // The processor message is written for a paying customer; the owner needs to hear what to connect.
        if (toDomainError(e)?.code === 'payments.errors.notConnected') {
          throw new DomainError('imports.errors.noProcessor');
        }
        throw e;
      }
    },
    {
      revalidate: `${to}/${String(fd.get('importId'))}`,
      success: (n, tr) => tr('imports.mandates.sent', { count: n }),
    },
  );
}

// ─── The smart import ───────────────────────────────────────────────────────

/** Every chosen file and the sheet link, read into sheets before any database work. */
async function readSmartSources(fd: FormData) {
  const files = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  const link = String(fd.get('sheetUrl') ?? '').trim();
  if (files.length === 0 && !link) throw new DomainError('imports.errors.noFile');
  if (files.length > SMART_MAX_FILES) {
    throw new DomainError('imports.errors.tooManyFiles', { max: SMART_MAX_FILES });
  }
  const total = files.reduce((a, f) => a + f.size, 0);
  if (total > UPLOAD_MAX_BYTES) throw new DomainError('imports.errors.tooLarge');
  const out: { fileName: string; sheets: NamedTable[] }[] = [];
  for (const file of files) {
    out.push({
      fileName: file.name,
      sheets: await readSheets(file.name, new Uint8Array(await file.arrayBuffer())),
    });
  }
  if (link) {
    out.push({
      fileName: 'Google Sheets',
      // Every tab of the shared spreadsheet, each with its name.
      sheets: await fetchWorkbook(link),
    });
  }
  return { sources: out, link: link || null };
}

export async function uploadSmartImportAction(_: FormState, fd: FormData): Promise<FormState> {
  const t = await getTranslations();
  const session = await getSession();
  let sheets: SmartSheet[];
  let fileNames: string[];
  let link: string | null;
  try {
    const read = await readSmartSources(fd);
    const sources = read.sources;
    link = read.link;
    fileNames = sources.map((s) => s.fileName);
    sheets = await readSmartUpload(session?.vertical ?? 'swim', sources);
  } catch (e) {
    const de = toDomainError(e);
    if (!de) throw e;
    return { ok: false, errors: {}, message: t(de.code, de.params) };
  }
  const to = base(fd);
  return runForm(
    fd,
    z.object({}),
    async (tx, ctx) => {
      const id = await createSmartDraft(tx, ctx, { fileNames, sheets, link });
      // What the plan guessed goes to the owner as questions (here and on her WhatsApp).
      await askImportQuestions(tx, ctx, id);
      return id;
    },
    { redirectTo: (id) => `${to}/${id}` },
  );
}

/**
 * Reads the Google sheet of a saved import again (stage ב׳ 4): every tab afresh, with the owner's corrections from
 * that read, into a new draft whose review screen says what changed. Nothing is saved until she saves it.
 */
export async function resyncSmartImportAction(_: FormState, fd: FormData): Promise<FormState> {
  const t = await getTranslations();
  const session = await getSession();
  const importId = z.uuid().safeParse(fd.get('importId'));
  const earlier = importId.success
    ? await withSession((tx) => getSmartImport(tx, importId.data))
    : null;
  if (!earlier?.link || earlier.status !== 'succeeded') {
    return { ok: false, errors: {}, message: t('common.errors.notFound') };
  }
  const link = earlier.link;
  let sheets: SmartSheet[];
  try {
    const fresh = await readSmartUpload(session?.vertical ?? 'swim', [
      { fileName: 'Google Sheets', sheets: await fetchWorkbook(link) },
    ]);
    sheets = carryCorrections(fresh, earlier.sheets);
  } catch (e) {
    const de = toDomainError(e);
    if (!de) throw e;
    return { ok: false, errors: {}, message: t(de.code, de.params) };
  }
  const to = base(fd);
  return runForm(
    fd,
    z.object({}),
    async (tx, ctx) => {
      const id = await createSmartDraft(tx, ctx, {
        fileNames: ['Google Sheets'],
        sheets,
        link,
        syncOf: earlier.id,
      });
      await askImportQuestions(tx, ctx, id);
      return id;
    },
    { redirectTo: (id) => `${to}/${id}` },
  );
}

export async function saveSmartSheetAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(
    fd,
    SmartSheetInput,
    async (tx, ctx, input) => {
      await saveSmartSheet(tx, input);
      await askImportQuestions(tx, ctx, input.importId);
    },
    { revalidate: `${to}/${String(fd.get('importId'))}` },
  );
}

export async function discardSmartImportAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(
    fd,
    z.object({ importId: z.uuid() }),
    async (tx, _ctx, { importId }) => {
      await discardSmartImport(tx, importId);
      await closeImportQuestions(tx, importId);
    },
    { redirectTo: () => to },
  );
}

export async function commitSmartImportAction(_: FormState, fd: FormData) {
  const to = base(fd);
  const t = await getTranslations('imports');
  return runForm(
    fd,
    SmartCommitInput,
    async (tx, ctx, input) => {
      const r = await commitSmartImport(tx, ctx, input, { balanceDescription: t('balanceEntry') });
      // The questions nobody answered close with the guess standing; the brain proposes what comes next.
      await closeImportQuestions(tx, input.importId);
      const run = await getSmartImport(tx, input.importId);
      if (run) await proposeImportFollowups(tx, ctx, run);
      // Her corrections teach other schools too (headers only, stage ב׳ 5b); a failure here never stops the save.
      if (run) await withControlPlane((p) => teachSharedHeaders(p, run.sheets)).catch(() => 0);
      return r;
    },
    { revalidate: [to, `${to}/${String(fd.get('importId'))}`], success: 'imports.saved' },
  );
}

export async function undoSmartImportAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(
    fd,
    z.object({ importId: z.uuid() }),
    (tx, ctx, { importId }) => undoSmartImport(tx, ctx, importId),
    {
      revalidate: [to, `${to}/${String(fd.get('importId'))}`],
      success: (r, tr) => tr('imports.undone', { removed: r.removed, kept: r.kept }),
    },
  );
}

export async function keepApartAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(fd, KeepApartInput, (tx, _ctx, input) => keepApart(tx, input), {
    revalidate: `${to}/${String(fd.get('importId'))}`,
  });
}

export async function setupChoiceAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(fd, SetupChoiceInput, (tx, _ctx, input) => setupChoice(tx, input), {
    revalidate: `${to}/${String(fd.get('importId'))}`,
  });
}

/** The owner answers one of the brain's questions about a draft, or decides a follow-up of a saved import. */
export async function importBrainAction(_: FormState, fd: FormData) {
  const to = base(fd);
  return runForm(
    fd,
    z.object({ importId: z.uuid(), actionId: z.uuid(), answer: z.enum(['yes', 'no']) }),
    async (tx, ctx, { actionId, answer }) => {
      if (answer === 'no') return dismissCopilotAction(tx, ctx, actionId);
      const r = await confirmCopilotAction(tx, ctx, actionId);
      if (r.status === 'failed') throw new DomainError(r.code, r.params);
    },
    { revalidate: [`${to}/${String(fd.get('importId'))}`, '/admin/brain'] },
  );
}

/**
 * Reads the business's Arbox (docs/imports/ARBOX.md, stage 2) into a smart-import draft: its clients and team become
 * sheets, and the review screen shows everything before anything is saved. Arbox is read before any database work
 * that holds a lock; only the owner can open the key.
 */
export async function importFromArboxAction(_: FormState, fd: FormData): Promise<FormState> {
  const t = await getTranslations();
  const session = await getSession();
  const fail = (key: string) => ({ ok: false, errors: {}, message: t(key) }) as FormState;
  if (!arboxOffered()) return fail('imports.connect.errors.notOffered');
  const vertical = session?.vertical ?? 'swim';
  const key = await withSession((tx, ctx) => openImportKey(tx, ctx, 'arbox'));
  if (!key) return fail('imports.connect.errors.notConnected');
  // A read after a saved one (stage 3) carries the owner's corrections over and shows what changed since.
  const earlier = await withSession((tx) => lastLinkImport(tx, ARBOX_LINK));
  let sheets: SmartSheet[];
  try {
    const data = await readArboxBusiness(arboxReader(key));
    const tables = arboxSheets(data, vertical, todayIL());
    if (tables.length === 0) return fail('imports.connect.errors.empty');
    const fresh = await readSmartUpload(vertical, [{ fileName: ARBOX_FILE_NAME, sheets: tables }]);
    sheets = earlier ? carryCorrections(fresh, earlier.sheets) : fresh;
  } catch (e) {
    if (e instanceof ArboxError) return fail(`imports.connect.checkError.${e.reason}`);
    const de = toDomainError(e);
    if (!de) throw e;
    return { ok: false, errors: {}, message: t(de.code, de.params) };
  }
  const to = base(fd);
  return runForm(
    fd,
    z.object({}),
    async (tx, ctx) => {
      const id = await createSmartDraft(tx, ctx, {
        fileNames: [ARBOX_FILE_NAME],
        sheets,
        link: ARBOX_LINK,
        syncOf: earlier?.id ?? null,
      });
      await askImportQuestions(tx, ctx, id);
      return id;
    },
    { redirectTo: (id) => `${to}/${id}` },
  );
}

/**
 * Arbox's open leads onto the leads board (docs/imports/ARBOX.md, stage 3), read inside the owner's request with the
 * sealed key. Asking again adds only phones that are not on file yet; nothing is written to Arbox.
 */
export async function importArboxLeadsAction(_: FormState, fd: FormData): Promise<FormState> {
  const t = await getTranslations();
  const fail = (key: string) => ({ ok: false, errors: {}, message: t(key) }) as FormState;
  if (!arboxOffered()) return fail('imports.connect.errors.notOffered');
  const key = await withSession((tx, ctx) => openImportKey(tx, ctx, 'arbox'));
  if (!key) return fail('imports.connect.errors.notConnected');
  let records: Awaited<ReturnType<typeof readAll>>['records'];
  try {
    records = (await readAll(arboxReader(key), '/v3/leads', {}, 6000)).records;
  } catch (e) {
    if (e instanceof ArboxError) return fail(`imports.connect.checkError.${e.reason}`);
    throw e;
  }
  return runForm(fd, z.object({}), (tx, ctx) => bringArboxLeads(tx, ctx, records), {
    revalidate: base(fd),
    success: (r, tr) => tr('imports.connect.leads.done', { ...r }),
  });
}
