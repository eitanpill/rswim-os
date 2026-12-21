'use server';

import { z } from 'zod';
import {
  MetaTemplateInput,
  WhatsAppConnectInput,
  WhatsAppRegisterInput,
  WhatsAppSignupInput,
} from '@rswim/contracts';
import { DomainError } from '@rswim/domain-core';
import {
  assertWhatsAppOwner,
  connectWhatsApp,
  connectWhatsAppBySignup,
  disconnectWhatsApp,
  requestMetaTemplates,
  requestWhatsAppCheck,
  requestWhatsAppRegister,
  sendWhatsAppTest,
  setMetaTemplate,
} from '@rswim/domain-comms';
import { getTranslations } from 'next-intl/server';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';
import { metaPlatformApp, metaSignup } from '@/lib/meta-signup';

/** The connection page of a swim school and of a freediving club, and the screens that show whether it is on. */
const PAGE = ['/admin/integrations/whatsapp', '/dive/whatsapp'];
const ALL = [...PAGE, '/admin/connections', '/dive/connections'];

/** The owner connects (or replaces) the business's own number; the token and the secret are never echoed back. */
export async function connectWhatsAppAction(_: FormState, fd: FormData) {
  return runForm(fd, WhatsAppConnectInput, (tx, ctx, input) => connectWhatsApp(tx, ctx, input), {
    revalidate: ALL,
    success: 'whatsapp.connected',
  });
}

/**
 * The one button: Meta's Embedded Signup finished in the owner's browser and handed over a code that lives 30 seconds,
 * so it is exchanged here at once (not in the worker) for the business's token; the rest of the setup is the worker's.
 */
export async function signupWhatsAppAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    WhatsAppSignupInput,
    async (tx, ctx, input) => {
      const app = metaPlatformApp();
      if (!app) throw new DomainError('whatsapp.errors.signupOff');
      await assertWhatsAppOwner(tx);
      let accessToken: string;
      const signup = metaSignup(app);
      try {
        accessToken = await signup.exchange(input.code);
      } catch {
        throw new DomainError('whatsapp.errors.signupFailed');
      }
      // The page names the number; Meta must confirm it belongs to the account this code was given for.
      const owned = await signup
        .ownsNumber(accessToken, input.businessAccountId, input.phoneNumberId)
        .catch(() => false);
      if (!owned) throw new DomainError('whatsapp.errors.signupFailed');
      return connectWhatsAppBySignup(
        tx,
        ctx,
        {
          phoneNumberId: input.phoneNumberId,
          businessAccountId: input.businessAccountId,
          coexistence: input.coexistence,
        },
        { accessToken, appSecret: app.appSecret },
      );
    },
    { revalidate: [...ALL, '/admin/bot', '/dive/bot'], success: 'whatsapp.signup.done' },
  );
}

export async function disconnectWhatsAppAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx) => disconnectWhatsApp(tx), {
    revalidate: ALL,
    success: 'whatsapp.disconnected',
  });
}

/** Which approved Meta template carries one message outside the 24-hour window. */
export async function metaTemplateAction(_: FormState, fd: FormData) {
  return runForm(fd, MetaTemplateInput, (tx, ctx, input) => setMetaTemplate(tx, ctx, input), {
    revalidate: '/admin/messages/templates',
    success: 'whatsapp.templateSaved',
  });
}

/** "Check the connection": the worker asks Meta about the number and has its messages sent to us. */
export async function checkWhatsAppAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx, ctx) => requestWhatsAppCheck(tx, ctx), {
    revalidate: PAGE,
    success: 'whatsapp.live.checkAsked',
  });
}

/** "Register the number" on the Cloud API with the PIN of its two-step verification; the PIN is never echoed back. */
export async function registerWhatsAppAction(_: FormState, fd: FormData) {
  return runForm(
    fd,
    WhatsAppRegisterInput,
    (tx, ctx, input) => requestWhatsAppRegister(tx, ctx, input),
    {
      revalidate: PAGE,
      success: 'whatsapp.live.registerAsked',
    },
  );
}

/** Every message not yet at Meta goes to its review as a template. */
export async function submitMetaTemplatesAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx, ctx) => requestMetaTemplates(tx, ctx), {
    revalidate: PAGE,
    success: 'whatsapp.live.templatesAsked',
  });
}

/** A test message from the business's number to a phone the owner types. */
export async function testWhatsAppAction(_: FormState, fd: FormData) {
  const t = await getTranslations('whatsapp.live');
  return runForm(
    fd,
    z.object({ phone: z.string() }),
    (tx, ctx, { phone }) => sendWhatsAppTest(tx, ctx, { phone, text: t('testText') }),
    { revalidate: PAGE, success: 'whatsapp.live.testQueued' },
  );
}
