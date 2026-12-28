/**
 * The security headers every response carries (next.config.ts sets them on all paths).
 *
 * Three are rules the browser follows at once. The content policy is enforced (fix plan, item 14), except two of its
 * rules that are only reported to /api/csp-report: showing the site inside another site's frame (a business may open
 * the app inside its CRM) and where a form may send its answer (a payment page). Each will be enforced once its
 * reports show nobody relies on it (docs/DECISIONS.md, 2026-11-30 and 2026-12-04).
 */
import { CLARITY_SOURCES, clarityProjectId } from './clarity';
import { SALES_CALENDAR_ORIGIN } from './sales-call';

type Env = Readonly<Record<string, string | undefined>>;

export const CSP_REPORT_PATH = '/api/csp-report';

/** Where the browser sends error reports, when the build has an address for them (never the key in it). */
function errorReportsOrigin(env: Env): string[] {
  try {
    return env.NEXT_PUBLIC_SENTRY_DSN ? [new URL(env.NEXT_PUBLIC_SENTRY_DSN).origin] : [];
  } catch {
    return [];
  }
}

/** The hosting's review toolbar: on a pull request's preview only (staging and the live site are not previews). */
const PREVIEW_TOOLBAR: Record<string, string[]> = {
  'script-src': ['https://vercel.live'],
  'style-src': ['https://vercel.live'],
  'img-src': ['https://vercel.live', 'https://vercel.com'],
  'font-src': ['https://vercel.live', 'https://assets.vercel.com'],
  'connect-src': ['https://vercel.live', 'wss://ws-us3.pusher.com'],
  'frame-src': ['https://vercel.live'],
};

/**
 * Meta's JavaScript SDK, for the one-button WhatsApp connection (Embedded Signup) on the owner's WhatsApp page: the
 * SDK's script, its small frames and calls to Meta, only when the platform has a Meta app (`META_APP_ID`). The signup
 * itself opens in Meta's own popup window.
 */
const META_SDK: Record<string, string[]> = {
  'script-src': ['https://connect.facebook.net'],
  'frame-src': [
    'https://www.facebook.com',
    'https://web.facebook.com',
    'https://staticxx.facebook.com',
  ],
  'connect-src': ['https://www.facebook.com', 'https://graph.facebook.com'],
  'img-src': ['https://www.facebook.com'],
};

/** The rules still only reported, not enforced. */
const REPORTED_ONLY = ['frame-ancestors', 'form-action'];

function policyDirectives(env: Env): Record<string, string[]> {
  const dev = env.NODE_ENV !== 'production';
  const preview = env.VERCEL_ENV === 'preview';
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // Next.js writes each page's data as inline scripts. A per-request nonce takes the place of 'unsafe-inline'
    // when the policy is enforced; until then this line still reports any script from another site and any eval.
    'script-src': ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...errorReportsOrigin(env), ...(dev ? ['ws:'] : [])],
    // The platform team's booking calendar on the sales page's call form (lib/sales-call.ts).
    'frame-src': ["'self'", SALES_CALENDAR_ORIGIN],
    'frame-ancestors': ["'self'"],
    'form-action': ["'self'"],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
  };
  if (env.META_APP_ID) {
    for (const [name, sources] of Object.entries(META_SDK)) directives[name]?.push(...sources);
  }
  // Microsoft Clarity on the public sales page and sign-up (components/clarity.tsx), when the platform set its id.
  if (clarityProjectId(env)) {
    for (const [name, sources] of Object.entries(CLARITY_SOURCES))
      directives[name]?.push(...sources);
  }
  if (preview) {
    for (const [name, sources] of Object.entries(PREVIEW_TOOLBAR))
      directives[name]?.push(...sources);
  }
  return directives;
}

function serialize(directives: Record<string, string[]>): string {
  return Object.entries({ ...directives, 'report-uri': [CSP_REPORT_PATH] })
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}

/** The whole policy, sent report-only: what it would block, the enforced part included, goes to the report. */
export function contentSecurityPolicy(env: Env): string {
  return serialize(policyDirectives(env));
}

/** The part the browser enforces: the whole policy without the rules still only reported. */
export function enforcedContentSecurityPolicy(env: Env): string {
  return serialize(
    Object.fromEntries(
      Object.entries(policyDirectives(env)).filter(([name]) => !REPORTED_ONLY.includes(name)),
    ),
  );
}

export function securityHeaders(env: Env): { key: string; value: string }[] {
  return [
    // A file is only ever what its content type says: an upload can't be run as a script or a page.
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // Another site gets our origin at most, never the path: a payment or invite address is a key in itself.
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    // Nothing in the app uses these; a script that got in can't ask for them either.
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
    },
    { key: 'Content-Security-Policy', value: enforcedContentSecurityPolicy(env) },
    { key: 'Content-Security-Policy-Report-Only', value: contentSecurityPolicy(env) },
  ];
}
