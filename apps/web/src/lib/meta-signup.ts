/**
 * The platform's own Meta app, for the one-button WhatsApp connection (Meta's Embedded Signup, the platform as a Tech
 * Provider). `META_APP_ID` and `META_ES_CONFIG_ID` go to the page (both are public); `META_APP_SECRET` and
 * `META_WEBHOOK_VERIFY_TOKEN` stay on the server. With `RSWIM_META_SIGNUP_FAKE=1` (demos, the E2E suite) the button
 * finishes without Meta and any code is a token.
 */
import { FakeMetaSignup, MetaGraphSignup, type MetaSignup } from '@rswim/integrations';

export interface MetaPlatformApp {
  appId: string;
  appSecret: string;
  configId: string | null;
  verifyToken: string | null;
}

const fake = () => process.env.RSWIM_META_SIGNUP_FAKE === '1';

/** The platform's Meta app, when the environment has one (fake mode stands in for it). */
export function metaPlatformApp(): MetaPlatformApp | null {
  if (fake())
    return {
      appId: 'fake-app',
      appSecret: 'f'.repeat(32),
      configId: 'fake-config',
      verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN || null,
    };
  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appId || !appSecret) return null;
  return {
    appId,
    appSecret,
    configId: process.env.META_ES_CONFIG_ID?.trim() || null,
    verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() || null,
  };
}

/** What the page needs to show the button: nothing when the platform has no Meta app or no signup configuration. */
export function signupButton():
  { mode: 'meta'; appId: string; configId: string } | { mode: 'fake' } | null {
  if (fake()) return { mode: 'fake' };
  const app = metaPlatformApp();
  return app?.configId ? { mode: 'meta', appId: app.appId, configId: app.configId } : null;
}

let fakeSignup: FakeMetaSignup | null = null;

/** Exchanges Embedded Signup's code for the business's token. */
export function metaSignup(app: MetaPlatformApp): MetaSignup {
  if (fake()) return (fakeSignup ??= new FakeMetaSignup());
  return new MetaGraphSignup({ appId: app.appId, appSecret: app.appSecret });
}
