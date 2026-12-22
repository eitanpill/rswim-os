'use server';

import { z } from 'zod';
import { ImportConnectionProvider } from '@rswim/contracts';
import {
  checkImportSystem,
  connectImportSystem,
  disconnectImportSystem,
} from '@rswim/domain-imports';
import { DomainError } from '@rswim/domain-core';
import type { FormState } from './form-state';
import { runForm } from './forms';
import { arboxOffered, surveyConnection } from './import-connections';

/** The swim school's import screen and the dive club's show the same connections. */
const PAGES = ['/admin/import', '/dive/import'];

const Connect = z.object({
  provider: ImportConnectionProvider,
  key: z
    .string()
    .trim()
    .min(8, 'imports.connect.errors.keyShort')
    .max(500, 'imports.connect.errors.keyShort'),
});
const Provider = z.object({ provider: ImportConnectionProvider });

function offered() {
  if (!arboxOffered()) throw new DomainError('imports.connect.errors.notOffered');
}

/** The owner connects (or replaces) a system's key; the key is never echoed back to the form. */
export async function connectImportSystemAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    Connect,
    (tx, ctx, input) => {
      offered();
      return connectImportSystem(tx, ctx, input, { survey: surveyConnection });
    },
    {
      revalidate: PAGES,
      success: (r, tr) =>
        tr(
          r.status === 'connected'
            ? 'imports.connect.connected'
            : 'imports.connect.savedNotWorking',
        ),
    },
  );
}

export async function checkImportSystemAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    Provider,
    (tx, ctx, input) => {
      offered();
      return checkImportSystem(tx, ctx, input, { survey: surveyConnection });
    },
    {
      revalidate: PAGES,
      success: (r, tr) =>
        tr(
          r.status === 'connected' ? 'imports.connect.checked' : 'imports.connect.savedNotWorking',
        ),
    },
  );
}

export async function disconnectImportSystemAction(_: FormState, fd: FormData) {
  return runForm(fd, Provider, (tx, _ctx, input) => disconnectImportSystem(tx, input), {
    revalidate: PAGES,
    success: 'imports.connect.disconnected',
  });
}
