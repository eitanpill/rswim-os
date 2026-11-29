/**
 * Support access: the platform admin enters a school from the console, works in it as its owner under a banner
 * that names the school, and leaves back to the console, where the visit is listed. A freediving club opens its
 * own screens. Uses the small second school and the second club, so other suites' counts stay the same.
 */
import { expect, test } from '@playwright/test';

test('the platform admin enters a school, works in it as owner and leaves', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/dev/login?as=platform');
  await page.goto('/platform');
  await page.getByTestId('school-demo-pool').getByTestId('enter-school').click();
  await expect(page).toHaveURL(/\/admin/);
  const banner = page.getByTestId('support-banner');
  await expect(banner).toContainText('כמנהל/ת פלטפורמה');
  // Every owner screen is open, and the banner stays on each one.
  await page.goto('/admin/families');
  await expect(banner).toBeVisible();
  await page.goto('/admin/integrations/ghl');
  await expect(banner).toBeVisible();

  await banner.getByTestId('support-exit').click();
  await expect(page).toHaveURL(/\/platform$/);
  await expect(page.getByTestId('support-visits')).toContainText('בריכת הדגמה');
  // Out of the school: its screens are closed again.
  await page.goto('/admin');
  await expect(page).not.toHaveURL(/\/admin/);
});

test('a freediving club opens on its own screens', async ({ page }) => {
  await page.goto('/dev/login?as=platform');
  await page.goto('/platform');
  await page.getByTestId('school-haifa-free-waves').getByTestId('enter-school').click();
  await expect(page).toHaveURL(/\/dive/);
  await expect(page.getByTestId('support-banner')).toBeVisible();
  await page.getByTestId('support-exit').click();
  await expect(page).toHaveURL(/\/platform$/);
});
