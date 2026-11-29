/**
 * The smart import from a business's GHL sub-account (feature A2, 2026-11-28): every contact is sorted into what it is
 * for the business, the owner corrects the sort, and only then is anything saved.
 */
import { z } from 'zod';

/** customer: a family (or diver) of today; lead: still being worked; past: a customer of before; skip: not relevant. */
export const SMART_CLASSES = ['customer', 'lead', 'past', 'skip'] as const;
export const SmartClass = z.enum(SMART_CLASSES);
export type SmartClass = z.infer<typeof SmartClass>;

/** Why a contact got its class: what the rules saw, Claude's reading of the conversation, or the owner's own choice. */
export const SMART_REASONS = [
  'existing',
  'won',
  'stage',
  'tag',
  'ai',
  'default',
  'no_contact',
  'owner',
] as const;
export type SmartReason = (typeof SMART_REASONS)[number];

/** At most this many WhatsApp conversations are read per import (the newest), and this many messages of each. */
export const SMART_MAX_CONVERSATIONS = 400;
export const SMART_MESSAGES_PER_CONVERSATION = 15;
