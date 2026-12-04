/**
 * The business brain (docs/AI-BRAIN.md) with the rules-based stand-in model (RSWIM_COPILOT_FAKE=1): the owner lets
 * payment links run on their own, the chat then sends one at once and the journal undoes it; a link above the cap
 * waits for the owner on the home page, and dropping it as too small teaches the brain; the stop switch pauses
 * everything. Only payment links change level here, so
 * the copilot spec's moves (which run in parallel on the same database) keep waiting for approval. Fake data only.
 */
import { expect, test, type Page } from '@playwright/test';

const STUDENT = 'אורי לוי';

const ask = async (page: Page, prompt: string) => {
  await page.goto('/admin/copilot');
  await page.getByTestId('copilot-form').locator('textarea[name="prompt"]').fill(prompt);
  await page.getByTestId('copilot-form').getByRole('button').click();
  // The copilot spec asks in parallel on the same school, so find this exchange by its words, not by a count.
  const exchange = page.getByTestId('copilot-exchange').filter({ hasText: prompt }).first();
  await expect(exchange).toBeVisible();
  return exchange;
};

const setPaymentLevel = async (page: Page, level: 'approve' | 'auto') => {
  await page.goto('/admin/brain');
  await page.getByTestId('brain-table-open').click();
  await page.getByTestId('brain-level-payment_link').selectOption(level);
  await page.getByTestId('brain-save').click();
  await expect(page.getByTestId('brain-settings').getByRole('status')).toContainText('נשמרו');
};

test('the owner lets payment links run alone, undoes one, approves above the cap and pauses', async ({
  page,
}) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/more');
  await page.getByTestId('more-brain').click();
  await expect(page).toHaveURL(/\/admin\/brain$/);
  await expect(page.getByTestId('brain-status')).toHaveAttribute('data-paused', 'no');
  // Free text and cancelled lessons never run alone: "on its own" is not offered.
  await expect(
    page.getByTestId('brain-level-message_family').locator('option[value="auto"]'),
  ).toHaveCount(0);

  await setPaymentLevel(page, 'auto');
  const small = await ask(page, `תשלח קישור תשלום להורים של ${STUDENT} על 150`);
  await expect(small.getByTestId('copilot-answer')).toContainText('שלחתי');
  await expect(small.getByTestId('copilot-action')).toHaveAttribute('data-status', 'confirmed');

  await page.goto('/admin/brain/journal');
  const done = page.getByTestId('agent-action').filter({ hasText: '150' }).first();
  await expect(done).toHaveAttribute('data-status', 'confirmed');
  await expect(done).toContainText('בוצע לבד');
  await done.getByTestId('agent-undo').click();
  await expect(done).toHaveAttribute('data-status', 'undone');

  const big = await ask(page, `תשלח קישור תשלום להורים של ${STUDENT} על 900`);
  await expect(big.getByTestId('copilot-answer')).toContainText('מחכה לאישור');
  await page.goto('/admin');
  const waiting = page
    .getByTestId('home-brain-waiting')
    .getByTestId('agent-action')
    .filter({ hasText: '900' });
  await expect(waiting.getByTestId('agent-wait-reason')).toContainText('התקרה');
  // She drops it as too small: the journal keeps why, and the brain learns the smallest link worth proposing.
  await waiting.getByTestId('agent-dismiss-too_small').click();
  await expect(waiting).toHaveCount(0);
  await page.goto('/admin/brain/journal');
  await expect(page.getByTestId('agent-action').filter({ hasText: '900' }).first()).toContainText(
    'סכום קטן מדי',
  );

  await page.goto('/admin/brain');
  await expect(page.getByTestId('brain-learning')).toBeVisible();
  await expect(page.getByTestId('learning-min-link')).toContainText('₪');
  await page.getByTestId('brain-pause').click();
  await expect(page.getByTestId('brain-status')).toHaveAttribute('data-paused', 'yes');
  await page.getByTestId('brain-pause').click();
  await expect(page.getByTestId('brain-status')).toHaveAttribute('data-paused', 'no');
  await setPaymentLevel(page, 'approve');
  await expect(page.getByTestId('brain-profile-careful')).toContainText('פעיל');
});

test('the office admin cannot see or change the brain', async ({ page }) => {
  await page.goto('/dev/login?as=admin');
  await page.goto('/admin/brain');
  await expect(page.getByTestId('brain-owner-only')).toBeVisible();
  await expect(page.getByTestId('brain-settings')).toHaveCount(0);
});

test('the owner sets the WhatsApp number that approves waiting actions', async ({ page }) => {
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/brain');
  const card = page.getByTestId('brain-whatsapp');
  await card.locator('input[name="phone"]').fill('123');
  await card.getByTestId('brain-whatsapp-save').click();
  await expect(card.getByRole('alert')).toContainText('מספר טלפון לא תקין');
  await card.locator('input[name="phone"]').fill('050-999-0001');
  await card.getByTestId('brain-whatsapp-save').click();
  await expect(card.getByRole('status')).toContainText('המספר נשמר');
  await expect(card).toContainText('נשלחות גם לוואטסאפ');
  await page.reload();
  await expect(card.locator('input[name="phone"]')).toHaveValue('+972509990001');
});

test('the owner reads what the brain remembers, adds a note and deletes it', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/brain');
  await page.getByTestId('brain-memory-link').click();
  await expect(page).toHaveURL(/\/admin\/brain\/memory$/);
  // The demo school's notes and last winter's heating failure.
  await expect(page.getByTestId('memory-notes')).toContainText('באיחור של שבוע');
  await expect(page.getByTestId('memory-events')).toContainText('תקלה במערכת החימום');
  const form = page.getByTestId('memory-add-form');
  await form
    .locator('textarea[name="body"]')
    .fill('בדיקת זיכרון: הקייטנה של פסח התמלאה תוך יומיים');
  await form.getByTestId('memory-add-save').click();
  await expect(form.getByRole('status')).toContainText('המוח יזכור');
  const row = page
    .getByTestId('memory-notes')
    .getByTestId('memory-row')
    .filter({ hasText: 'בדיקת זיכרון' });
  await expect(row).toContainText('מהמסך הזה');
  await row.getByTestId('memory-archive').click();
  await expect(row).toHaveCount(0);
});

test("the office admin cannot read the brain's memory", async ({ page }) => {
  await page.goto('/dev/login?as=admin');
  await page.goto('/admin/brain/memory');
  await expect(page.getByTestId('brain-owner-only')).toBeVisible();
  await expect(page.getByTestId('memory-notes')).toHaveCount(0);
});

test('the owner looks ahead: the coming months as ranges, from home to how they were worked out', async ({
  page,
}) => {
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin');
  const card = page.getByTestId('home-forecast');
  await expect(card).toBeVisible();
  // Three months, each "places, joining, leaving" (a range or one number).
  await expect(card.getByTestId('home-forecast-months').locator('li')).toHaveCount(3);
  await expect(card.getByTestId('home-forecast-months')).toContainText('מקומות');
  await card.getByTestId('home-forecast-more').click();
  await expect(page).toHaveURL(/\/admin\/brain\/forecast$/);
  await expect(page.getByTestId('forecast-table').locator('tbody tr')).toHaveCount(3);
  await expect(page.getByTestId('forecast-how')).toContainText('בלי בינה מלאכותית');
  await expect(page.getByTestId('forecast-ahead')).toBeVisible();
  await page.goto('/admin/brain');
  await expect(page.getByTestId('brain-forecast-link')).toHaveAttribute(
    'href',
    '/admin/brain/forecast',
  );
});

test("the office admin cannot read the brain's forecast", async ({ page }) => {
  await page.goto('/dev/login?as=admin');
  await page.goto('/admin/brain/forecast');
  await expect(page.getByTestId('brain-owner-only')).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByTestId('home-forecast')).toHaveCount(0);
});

test("the owner reads the weekly coach: this week's note and the weeks it kept", async ({
  page,
}) => {
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/brain');
  await page.getByTestId('brain-coach-link').click();
  await expect(page).toHaveURL(/\/admin\/brain\/coach$/);
  await expect(page.getByTestId('coach-this-week')).toContainText('השבוע');
  await expect(page.getByTestId('coach-history')).toContainText('השבועות הקודמים');
  // Last month in review: the demo school has a month behind it.
  await expect(page.getByTestId('coach-month-note')).toContainText('📊 סיכום');
  await expect(page.getByTestId('coach-month-note')).toContainText('בסוף החודש');
});

test('the office admin cannot read the weekly coach', async ({ page }) => {
  await page.goto('/dev/login?as=admin');
  await page.goto('/admin/brain/coach');
  await expect(page.getByTestId('brain-owner-only')).toBeVisible();
  await expect(page.getByTestId('coach-this-week')).toHaveCount(0);
});
