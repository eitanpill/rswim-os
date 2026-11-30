/**
 * The bot's personal invite (WhatsApp track): the link opens the school's page and a sign-in for the invited phone.
 * A link can be passed on, so someone who only holds it sees how the number ends and nothing else about the person.
 * A made-up link shows that it is not known. Every phone is fake.
 */
import { expect, test } from '@playwright/test';
import { leadWithInvite } from './worker';

test("a new customer's invite opens the school and asks for the invited phone", async ({
  page,
}) => {
  const token = await leadWithInvite('+972585550041', 'נטע ברק');
  await page.goto(`/i/${token}`);
  await expect(page.getByTestId('join-school')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('הוזמנת להצטרף');
  await expect(page.getByTestId('invite-how')).toContainText('מסתיים ב-41');
  // Neither the name nor more of the number, on the page or in what the server sent for it.
  await expect(page.locator('body')).not.toContainText('נטע');
  expect(await page.content()).not.toMatch(/נטע|5550041|585550/);

  await page.getByTestId('invite-sign-in').click();
  await expect(page).toHaveURL(new RegExp(`/login/phone\\?invite=${token}`));
  await expect(page.locator('input[name="phone"]')).toHaveValue('');
  await expect(page.getByTestId('invite-phone-hint')).toContainText('מסתיים ב-41');
  await expect(page.locator('input[name="invite"]')).toHaveValue(token);
  expect(await page.content()).not.toMatch(/נטע|5550041|585550/);

  await page.goto('/i/AbCdEf0123456789_-not-a-real-invite');
  await expect(page.getByTestId('invite-unknown')).toBeVisible();
});
