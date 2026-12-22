'use server';

import { z } from 'zod';
import {
  GhlBridgeConnectInput,
  GhlBridgeModeInput,
  GhlStageMapInput,
  GhlWhatsAppInput,
} from '@rswim/contracts';
import {
  connectGhlBridge,
  disconnectGhlBridge,
  dismissSuggestion,
  requestGhlBridgeCheck,
  sendSuggestion,
  setGhlBridgeMode,
  setGhlWhatsApp,
  setGhlStageMap,
  setGhlStagePush,
  setGhlSync,
  setGhlWriteBack,
} from '@rswim/domain-comms';
import type { FormState } from '@/lib/form-state';
import { runForm } from '@/lib/forms';

/**
 * The GHL connection page and the WhatsApp page of a swim school and of a freediving club, and the screens that show
 * what is connected.
 */
const ALL = [
  '/admin/integrations/whatsapp',
  '/dive/whatsapp',
  '/admin/integrations/ghl',
  '/dive/ghl',
  '/admin/connections',
  '/dive/connections',
];
const CHATS = ['/admin/messages/chats', '/dive/chats'];

/** The owner connects (or replaces) the business's GHL sub-account; the token is never echoed back. */
export async function connectGhlBridgeAction(_: FormState, fd: FormData) {
  return runForm(fd, GhlBridgeConnectInput, (tx, ctx, input) => connectGhlBridge(tx, ctx, input), {
    revalidate: ALL,
    success: 'ghlBridge.connected',
  });
}

export async function checkGhlBridgeAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx, ctx) => requestGhlBridgeCheck(tx, ctx), {
    revalidate: ALL,
    success: 'ghlBridge.checkAsked',
  });
}

/** Shadow (the bots suggest) or live (the bots answer). */
export async function ghlBridgeModeAction(_: FormState, fd: FormData) {
  return runForm(fd, GhlBridgeModeInput, (tx, _ctx, input) => setGhlBridgeMode(tx, input), {
    revalidate: ALL,
    success: 'ghlBridge.modeSaved',
  });
}

/** The owner runs WhatsApp through the GHL connection (always starting in shadow mode), or stops. */
export async function ghlWhatsAppAction(_: FormState, fd: FormData) {
  return runForm(fd, GhlWhatsAppInput, (tx, _ctx, input) => setGhlWhatsApp(tx, input), {
    revalidate: ALL,
    success: 'ghlBridge.modeSaved',
  });
}

export async function disconnectGhlBridgeAction(_: FormState, fd: FormData) {
  return runForm(fd, z.object({}), (tx) => disconnectGhlBridge(tx), {
    revalidate: ALL,
    success: 'ghlBridge.disconnected',
  });
}

const Suggestion = z.object({ messageId: z.uuid() });

/** A person sends the bot's suggestion as it is. */
export async function sendSuggestionAction(_: FormState, fd: FormData) {
  return runForm(fd, Suggestion, (tx, ctx, { messageId }) => sendSuggestion(tx, ctx, messageId), {
    revalidate: CHATS,
    success: 'ghlBridge.suggestionSent',
  });
}

/** A person drops the bot's suggestion. */
export async function dismissSuggestionAction(_: FormState, fd: FormData) {
  return runForm(fd, Suggestion, (tx, _ctx, { messageId }) => dismissSuggestion(tx, messageId), {
    revalidate: CHATS,
    success: 'ghlBridge.suggestionDismissed',
  });
}

/** Whether changes made here go back to the business's GHL contacts (off by default). */
export async function ghlWriteBackAction(_: FormState, fd: FormData) {
  return runForm(fd, GhlWhatsAppInput, (tx, _ctx, input) => setGhlWriteBack(tx, input), {
    revalidate: ALL,
  });
}

/** The ongoing sync from GHL (feature A4): new contacts become leads, linked leads follow their pipeline stage. */
export async function ghlSyncAction(_: FormState, fd: FormData) {
  return runForm(fd, GhlWhatsAppInput, (tx, _ctx, input) => setGhlSync(tx, input), {
    revalidate: ALL,
  });
}

/** The owner's map of lead stages to her GHL pipeline (A4b). */
export async function ghlStageMapAction(_: FormState, fd: FormData) {
  return runForm(fd, GhlStageMapInput, (tx, _ctx, input) => setGhlStageMap(tx, input), {
    revalidate: ALL,
    success: 'ghlConnection.stageMapSaved',
  });
}

/** Leads that move here move their GHL opportunity too (A4b). */
export async function ghlStagePushAction(_: FormState, fd: FormData) {
  return runForm(fd, GhlWhatsAppInput, (tx, _ctx, input) => setGhlStagePush(tx, input), {
    revalidate: ALL,
  });
}
