import { describe, expect, it } from 'vitest';
import {
  contentSecurityPolicy,
  enforcedContentSecurityPolicy,
  securityHeaders,
} from './security-headers';

const production = { NODE_ENV: 'production' };
const directive = (policy: string, name: string) =>
  policy
    .split('; ')
    .find((d) => d.startsWith(`${name} `))
    ?.split(' ')
    .slice(1);

describe('securityHeaders', () => {
  it('sends the three plain rules, the enforced content policy and the whole policy as a report', () => {
    const headers = Object.fromEntries(securityHeaders(production).map((h) => [h.key, h.value]));
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Permissions-Policy']).toBe(
      'camera=(), microphone=(), geolocation=(), browsing-topics=()',
    );
    expect(headers['Content-Security-Policy-Report-Only']).toBe(contentSecurityPolicy(production));
    expect(headers['Content-Security-Policy']).toBe(enforcedContentSecurityPolicy(production));
    // Being shown inside another site's frame is reported, not blocked: no frame rule of its own.
    expect(headers).not.toHaveProperty('X-Frame-Options');
  });
});

describe('contentSecurityPolicy', () => {
  it('keeps everything on this site and says where to report', () => {
    const policy = contentSecurityPolicy(production);
    expect(directive(policy, 'default-src')).toEqual(["'self'"]);
    expect(directive(policy, 'script-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(policy, 'connect-src')).toEqual(["'self'"]);
    expect(directive(policy, 'frame-ancestors')).toEqual(["'self'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'"]);
    expect(directive(policy, 'object-src')).toEqual(["'none'"]);
    expect(directive(policy, 'report-uri')).toEqual(['/api/csp-report']);
    expect(policy.endsWith('report-uri /api/csp-report')).toBe(true);
  });

  it('enforces all of it but the frame and form rules, which stay reported only', () => {
    const enforced = enforcedContentSecurityPolicy(production);
    expect(directive(enforced, 'script-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(enforced, 'object-src')).toEqual(["'none'"]);
    expect(directive(enforced, 'frame-ancestors')).toBeUndefined();
    expect(directive(enforced, 'form-action')).toBeUndefined();
    expect(directive(enforced, 'report-uri')).toEqual(['/api/csp-report']);
  });

  it('lets the browser reach the error tracker, without the key from its address', () => {
    const policy = contentSecurityPolicy({
      ...production,
      NEXT_PUBLIC_SENTRY_DSN: 'https://publickey123@o42.ingest.de.sentry.io/77',
    });
    expect(directive(policy, 'connect-src')).toEqual(["'self'", 'https://o42.ingest.de.sentry.io']);
    expect(policy).not.toContain('publickey123');
    expect(
      directive(
        contentSecurityPolicy({ ...production, NEXT_PUBLIC_SENTRY_DSN: 'not an address' }),
        'connect-src',
      ),
    ).toEqual(["'self'"]);
  });

  it('allows what a dev server needs only outside a production build', () => {
    const dev = contentSecurityPolicy({ NODE_ENV: 'development' });
    expect(directive(dev, 'script-src')).toContain("'unsafe-eval'");
    expect(directive(dev, 'connect-src')).toContain('ws:');
    expect(contentSecurityPolicy(production)).not.toContain('unsafe-eval');
  });

  it("allows the hosting's review toolbar on a preview deployment only", () => {
    const preview = contentSecurityPolicy({ ...production, VERCEL_ENV: 'preview' });
    expect(directive(preview, 'script-src')).toContain('https://vercel.live');
    expect(directive(preview, 'frame-src')).toEqual([
      "'self'",
      'https://api.leadconnectorhq.com',
      'https://vercel.live',
    ]);
    expect(directive(preview, 'frame-ancestors')).toEqual(["'self'"]);
    expect(contentSecurityPolicy({ ...production, VERCEL_ENV: 'production' })).not.toContain(
      'vercel',
    );
  });

  it("allows Meta's SDK only when the platform has a Meta app (one-button WhatsApp)", () => {
    const meta = contentSecurityPolicy({ ...production, META_APP_ID: '1234567890' });
    expect(directive(meta, 'script-src')).toContain('https://connect.facebook.net');
    expect(directive(meta, 'frame-src')).toContain('https://www.facebook.com');
    expect(directive(meta, 'connect-src')).toContain('https://graph.facebook.com');
    expect(
      directive(enforcedContentSecurityPolicy({ ...production, META_APP_ID: '1' }), 'script-src'),
    ).toContain('https://connect.facebook.net');
    expect(contentSecurityPolicy(production)).not.toContain('facebook');
  });
});
