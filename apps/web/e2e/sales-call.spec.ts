/**
 * The sales page's main button (Pit 2026-12-28): a visitor asks for a 15-minute call, leaves a name and a phone, and
 * the team's calendar opens with both filled in. All data is fake.
 */
import { expect, test } from '@playwright/test';

test('a visitor asks for a call and gets the calendar with the details filled in', async ({
  page,
}) => {
  // The calendar itself is GHL's page; the test only checks what it is asked for.
  await page.route('https://api.leadconnectorhq.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>calendar</p>' }),
  );
  await page.goto('/?utm_source=e2e&utm_campaign=test');
  await page.getByTestId('landing-call').click();
  await expect(page).toHaveURL(/\/call\?utm_source=e2e&utm_campaign=test$/);
  const form = page.getByTestId('call');
  await form.getByRole('button', { name: 'ממשיכים לבחירת שעה' }).click();
  await expect(form.getByText('מספר טלפון לא תקין')).toBeVisible();
  await form.getByLabel('שם מלא').fill('דנה בדיקה');
  await form.getByLabel('טלפון').fill('050-000-0001');
  await form.getByLabel('שם בית הספר (לא חובה)').fill('בריכת הדמו');
  await form.getByRole('button', { name: 'ממשיכים לבחירת שעה' }).click();
  const calendar = page.getByTestId('call-calendar');
  await expect(calendar).toBeVisible();
  const src = await calendar.locator('iframe').getAttribute('src');
  const url = new URL(src ?? '');
  expect(url.origin).toBe('https://api.leadconnectorhq.com');
  expect(url.searchParams.get('first_name')).toBe('דנה');
  expect(url.searchParams.get('phone')).toBe('+972500000001');
  await expect(page.getByTestId('call-signup')).toHaveAttribute('href', '/signup');
});
