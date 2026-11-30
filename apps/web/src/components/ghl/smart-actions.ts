'use server';

import { z } from 'zod';
import {
  addSmartImportPersonal,
  applySmartImport,
  discardSmartImport,
  requestSmartImport,
  saveSmartClasses,
  type SmartClassesInput,
  SmartImportInput,
  undoSmartImport,
} from '@rswim/domain-crm';
import { getTranslations } from 'next-intl/server';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';

/** The smart import from GHL (feature A2): a swim school's page and a freediving club's. */
const BASES = ['/admin/integrations/ghl', '/dive/ghl'] as const;
const Base = z.enum(BASES);
const ALL = [...BASES, '/admin/leads', '/admin/messages/chats/personal', '/dive/chats/personal'];
const WithBase = <T extends z.ZodRawShape>(shape: T) => z.object({ base: Base, ...shape });

export async function requestSmartImportAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    WithBase({ useAi: SmartImportInput.shape.useAi }),
    (tx, ctx, input) => requestSmartImport(tx, ctx, input),
    { revalidate: ALL, success: 'ghlImport.queued' },
  );
}

export async function saveSmartClassesAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    z.object({ base: Base }).passthrough(),
    (tx, _ctx, raw) => {
      const { base: _base, ...rest } = raw as Record<string, string>;
      return saveSmartClasses(tx, rest as z.input<typeof SmartClassesInput>);
    },
    {
      revalidate: ALL,
      success: (r: { changed: number }, tr) => tr('ghlImport.saved', { n: r.changed }),
    },
  );
}

export async function applySmartImportAction(_: FormState, fd: FormData) {
  const t = await getTranslations('ghlImport');
  return runForm(
    fd,
    WithBase({ importId: z.uuid() }),
    (tx, ctx, input) =>
      applySmartImport(tx, ctx, input.importId, { from: t('fromGhl'), past: t('pastNote') }),
    {
      revalidate: ALL,
      success: (r, tr) =>
        tr('ghlImport.applied', {
          families: r.households + r.divers,
          leads: r.leads,
          linked: r.linked,
        }),
    },
  );
}

export async function undoSmartImportAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    WithBase({ importId: z.uuid() }),
    (tx, _ctx, input) => undoSmartImport(tx, input.importId),
    {
      revalidate: ALL,
      success: (r, tr) => tr('ghlImport.undone', { removed: r.removed, kept: r.kept }),
    },
  );
}

export async function discardSmartImportAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    WithBase({ importId: z.uuid() }),
    (tx, _ctx, input) => discardSmartImport(tx, input.importId),
    { revalidate: ALL, redirectTo: () => fd.get('base') as string },
  );
}

/** An import brought in before the personal list existed: its "not relevant" contacts join that list now. */
export async function addSmartImportPersonalAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    WithBase({ importId: z.uuid() }),
    (tx, ctx, input) => addSmartImportPersonal(tx, ctx, input.importId),
    {
      revalidate: ALL,
      success: (r, tr) => tr('ghlImport.personalAdded', { n: r.added }),
    },
  );
}
