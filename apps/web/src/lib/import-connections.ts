import 'server-only';
import type { SurveyConnection } from '@rswim/domain-imports';
import { FakeArbox, HttpArbox, surveyArbox, type ArboxReader } from '@rswim/integrations';
import { isDemoMode } from './auth/dev';

/** Local runs, the E2E suite and the live demo read a made-up Arbox (any key without "bad" works). */
export function arboxSandbox(): boolean {
  return process.env.RSWIM_ARBOX_FAKE === '1' || isDemoMode();
}

/**
 * Whether the owner is offered to connect Arbox at all: in a sandbox, or once the real adapter was tried against a
 * live account and the platform turned it on with `RSWIM_ARBOX_LIVE=1` (docs/imports/ARBOX.md).
 */
export function arboxOffered(): boolean {
  return arboxSandbox() || process.env.RSWIM_ARBOX_LIVE === '1';
}

/** The business's Arbox for one key (read only). */
export function arboxReader(key: string): ArboxReader {
  return arboxSandbox() ? new FakeArbox(key) : new HttpArbox({ apiKey: key });
}

/** Checks a key by surveying the system it belongs to. */
export const surveyConnection: SurveyConnection = async (provider, key) => {
  switch (provider) {
    case 'arbox':
      return surveyArbox(arboxReader(key));
  }
};
