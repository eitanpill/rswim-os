/**
 * No main screen of any role may throw in the browser or write an error to its console. The owner's home once did on
 * every load: a block element inside a paragraph, which made React throw the server's page away and draw it again.
 * Each role signs in and opens its screens; anything the browser complains about fails the role's test.
 */
import { expect, test, type Page } from '@playwright/test';

const SCREENS: Record<string, string[]> = {
  // Signed out: the landing page, the ways in, the school search, the privacy policy.
  visitor: ['/', '/login', '/login/phone', '/login/forgot', '/signup', '/schools', '/privacy'],
  owner: [
    '/admin',
    '/admin/families',
    '/admin/board',
    '/admin/money',
    '/admin/more',
    '/admin/bot',
    '/admin/leads',
    '/admin/messages',
    '/admin/brain',
  ],
  instructor: ['/instructor', '/instructor/hours', '/instructor/profile'],
  parent: ['/parent', '/parent/schedule', '/parent/payments', '/parent/documents'],
  accountant: ['/accountant'],
  escort: ['/transport'],
  platform: ['/platform'],
  diveOwner: ['/dive/owner', '/dive/divers'],
  diveOffice: ['/dive/office'],
  diveInstructor: ['/dive/instructor'],
  diveCustomer: ['/dive/me'],
};

/** Collects uncaught errors and console errors; each call hands over what came in since the last one. */
function watchErrors(page: Page): () => string[] {
  let seen: string[] = [];
  page.on('pageerror', (error) => seen.push(`uncaught: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') seen.push(`console: ${message.text()}`);
  });
  return () => {
    const batch = seen;
    seen = [];
    return batch;
  };
}

for (const [who, paths] of Object.entries(SCREENS)) {
  test(`${who}: the main screens open without an error in the browser`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);
    const found: string[] = [];
    if (who !== 'visitor') {
      const landed = await page.goto(`/dev/login?as=${who}`, { waitUntil: 'load' });
      expect(landed?.ok(), who).toBe(true);
      errors();
    }
    for (const path of paths) {
      const response = await page.goto(path, { waitUntil: 'load' });
      // The screen itself, not a redirect to some other one.
      expect(response?.ok(), path).toBe(true);
      expect(new URL(page.url()).pathname, path).toBe(path);
      // React takes the page over after it loads; an error in that step arrives a moment later.
      await page.waitForTimeout(500);
      found.push(...errors().map((e) => `${path} ${e}`));
    }
    expect(found).toEqual([]);
  });
}
