'use server';

import { z } from 'zod';
import { requestWhatsappScan } from '@rswim/domain-imports';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';

/** The owner asks for the WhatsApp scan (again): the worker reads her chats and leaves drafts for her approval. */
export async function requestWhatsappScanAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx, ctx) => requestWhatsappScan(tx, ctx, { auto: false }), {
    revalidate: '/admin/onboarding',
    success: 'whatsappScan.started',
  });
}
