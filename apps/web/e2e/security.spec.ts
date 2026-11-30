/**
 * What every response tells the browser (lib/security-headers.ts), and where the browser reports back. The content
 * policy is report-only for now, and the last test holds it to what the app really does: the day the policy is
 * enforced, nothing that works today may stop working.
 */
import { expect, test, type Page } from '@playwright/test';

test('every response carries the security headers, and nothing is blocked yet', async ({
  request,
}) => {
  for (const path of ['/login', '/manifest.webmanifest', '/api/health']) {
    const headers = (await request.get(path)).headers();
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy'], path).toContain('camera=()');
    const policy = headers['content-security-policy-report-only'];
    expect(policy, path).toContain("default-src 'self'");
    expect(policy, path).toContain("frame-ancestors 'self'");
    expect(policy, path).toContain('report-uri /api/csp-report');
    expect(policy, path).not.toContain('unsafe-eval');
    expect(headers['content-security-policy'], path).toBeUndefined();
    expect(headers['x-frame-options'], path).toBeUndefined();
  }
});

test('the report address takes a report without a sign-in and says nothing back', async ({
  request,
}) => {
  const report = await request.post('/api/csp-report', {
    headers: { 'content-type': 'application/csp-report' },
    data: JSON.stringify({
      'csp-report': {
        'document-uri': 'http://localhost:3100/login',
        'effective-directive': 'img-src',
        'blocked-uri': 'https://elsewhere.example/a.png',
      },
    }),
    maxRedirects: 0,
  });
  expect(report.status()).toBe(204);
  expect(await report.text()).toBe('');
  const junk = await request.post('/api/csp-report', { data: 'not a report', maxRedirects: 0 });
  expect(junk.status()).toBe(204);
});

/** Collects what the content policy objects to: the browser raises the same event for a report-only policy. */
async function watchPolicy(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { cspSeen: string[] };
    w.cspSeen = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      w.cspSeen.push(`${e.effectiveDirective} ${e.blockedURI}`),
    );
  });
  return () => page.evaluate(() => (window as unknown as { cspSeen: string[] }).cspSeen);
}

test('the main screens stay inside the content policy', async ({ page }) => {
  test.setTimeout(120_000);
  const seen = await watchPolicy(page);
  const objections: string[] = [];
  const visit = async (path: string) => {
    await page.goto(path, { waitUntil: 'load' });
    // The page's own scripts have run by now; a moment for what they start.
    await page.waitForTimeout(500);
    objections.push(...(await seen()).map((o) => `${path}: ${o}`));
  };

  // Signed out: the landing page, sign-in, sign-up, a school's public page.
  for (const path of ['/', '/login', '/login/phone', '/signup', '/schools']) await visit(path);
  // The owner's screens with the most on them.
  await page.goto('/dev/login?as=owner');
  for (const path of ['/admin', '/admin/families', '/admin/money', '/admin/bot', '/admin/more'])
    await visit(path);
  // A parent and a freediving club.
  await page.goto('/dev/login?as=parent');
  await visit('/parent');
  await page.goto('/dev/login?as=dive');
  await visit('/dive');

  expect(objections).toEqual([]);
});
