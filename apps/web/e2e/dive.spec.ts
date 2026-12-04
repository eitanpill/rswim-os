/**
 * The Eilat freediving club (fake seed): every role lands on its own screen and does its main taps. The swim school
 * and the club never see each other's screens. Every name is invented.
 */
import { expect, test } from '@playwright/test';

test('the owner reads the bridge', async ({ page }) => {
  await page.goto('/dev/login?as=diveOwner');
  await expect(page).toHaveURL(/\/dive\/owner$/);
  await expect(page.getByTestId('org-name')).toContainText('כחול עמוק אילת');
  await expect(page.getByTestId('sea-card')).toBeVisible();
  await expect(page.getByTestId('kpi-revenue')).toContainText('₪');
  await expect(page.getByTestId('insights')).toContainText('דחוף');
  await expect(
    page.getByTestId('revenue-chart').locator('svg[role="img"] path').first(),
  ).toBeVisible();
  await expect(page.getByTestId('club-records')).toBeHidden();
  await page.getByTestId('owner-more').locator('summary').click();
  await expect(page.getByTestId('club-records')).toBeVisible();
  // The owner can open every staff screen.
  for (const tab of ['חדר מבצעים', 'דלפק', 'במים', 'צוללים'])
    await expect(page.getByRole('link', { name: tab })).toBeVisible();
});

test('the manager posts a windy sea and the rules close it', async ({ page }) => {
  await page.goto('/dev/login?as=diveManager');
  await expect(page).toHaveURL(/\/dive\/manager$/);
  await expect(page.getByTestId('board-session').first()).toBeVisible();
  const form = page.getByTestId('sea-form');
  await form.getByLabel('רוח (קשר)').fill('25');
  await form.getByLabel('גלים (ס״מ)').fill('80');
  await form.getByLabel('ראות (מ׳)').fill('12');
  await form.getByLabel('טמפ׳ מים (°C)').fill('25');
  await form.getByRole('button', { name: 'לפרסם את מצב הים' }).click();
  await expect(form.getByRole('status')).toContainText('לא נכנסים לים');
  await expect(page.getByTestId('shell-call')).toContainText('לא נכנסים לים');
});

test('the front desk rents gear out and takes it back', async ({ page }) => {
  await page.goto('/dev/login?as=diveOffice');
  await expect(page).toHaveURL(/\/dive\/office$/);
  await expect(page.getByTestId('session-tile').first()).toBeVisible();
  const rentals = page.getByTestId('rentals');
  const before = await rentals.getByRole('button', { name: 'הוחזר' }).count();
  await rentals.getByText('השכרת ציוד').click();
  await rentals.getByRole('button', { name: 'להשכיר' }).click();
  await expect(rentals.getByRole('status')).toContainText('הציוד יצא');
  await expect(rentals.getByRole('button', { name: 'הוחזר' })).toHaveCount(before + 1);
  await rentals.getByRole('button', { name: 'הוחזר' }).last().click();
  await expect(rentals.getByRole('button', { name: 'הוחזר' })).toHaveCount(before);
  await expect(page.getByTestId('leads').getByTestId('lead').first()).toBeVisible();
});

test('the desk combines filters on its diver list', async ({ page }) => {
  await page.goto('/dev/login?as=diveOffice');
  await page.goto('/dive/divers');
  const rows = page.getByTestId('diver-row');
  const all = await rows.count();
  expect(all).toBeGreaterThan(50);
  // A quick view, then one more filter from the full set: each narrows the list and shows as a removable chip.
  await page.getByTestId('quick-owes').click();
  await expect(page).toHaveURL(/balance=owes/);
  const owing = await rows.count();
  expect(owing).toBeLessThan(all);
  await expect(rows.first().getByText('חוב פתוח')).toBeVisible();
  await page.getByTestId('filter-upcoming').selectOption('booked');
  await expect(page).toHaveURL(/upcoming=booked/);
  await expect(page).toHaveURL(/balance=owes/);
  await expect(page.getByTestId('active-filters').getByRole('link')).toHaveCount(3);
  expect(await rows.count()).toBeLessThanOrEqual(owing);
  // Removing one keeps the other; clearing brings everyone back.
  await page.getByRole('link', { name: /הסרת הסינון תשלום/ }).click();
  await expect(page).not.toHaveURL(/balance=/);
  await expect(page).toHaveURL(/upcoming=booked/);
  await page.getByTestId('clear-filters').click();
  await expect(page).toHaveURL(/\/dive\/divers$/);
  await expect(rows).toHaveCount(all);
});

test('the instructor sees allowed depths and logs a dive', async ({ page }) => {
  await page.goto('/dev/login?as=diveInstructor');
  await expect(page).toHaveURL(/\/dive\/instructor$/);
  const diver = page.getByTestId('lineup-diver').first();
  await expect(diver).toContainText('מותר היום');
  await diver.getByText('תיעוד צלילה').click();
  await diver.getByLabel('עומק (מ׳)').fill('8');
  await diver.getByRole('button', { name: 'שמירה' }).click();
  await expect(diver.getByRole('status')).toContainText('הצלילה תועדה');
});

test('a dive that ends badly flags the diver, and the flag opens what happened', async ({
  page,
}) => {
  await page.goto('/dev/login?as=diveInstructor');
  await expect(page).toHaveURL(/\/dive\/instructor$/);
  // A diver with no incident yet, away from the first one the other instructor test logs for.
  const clean = page
    .getByTestId('lineup-diver')
    .filter({ hasNot: page.getByTestId('incident-chip') })
    .last();
  const name = (await clean.getByRole('link').first().innerText()).trim();
  // Found again by name: once the dive is saved the diver is no longer one without an incident.
  const diver = page
    .getByTestId('lineup-diver')
    .filter({ has: page.getByRole('link', { name, exact: true }) })
    .first();
  await diver.getByText('תיעוד צלילה').click();
  await diver.getByLabel('עומק (מ׳)').fill('18');
  await diver.getByLabel('תוצאה').selectOption({ label: 'LMC' });
  await diver.getByLabel('הערות').fill('סמבה קלה ביציאה, הבאדי תמך');
  await diver.getByRole('button', { name: 'שמירה' }).click();
  await expect(diver.getByRole('status')).toContainText('הצלילה תועדה');

  const chip = diver.getByTestId('incident-chip');
  await chip.getByTestId('tile-open').click();
  const details = chip.getByTestId('incident-details');
  await expect(details).toBeVisible();
  await expect(details).toContainText('מה קרה');
  await expect(details).toContainText('סמבה קלה ביציאה, הבאדי תמך');
  await expect(details).toContainText('איך טופל');
  await expect(details).toContainText('עדיין פתוח');
  await chip.getByTestId('tile-close').click();
  await expect(details).toBeHidden();
});

test('the diver sees her depth and books training', async ({ page }) => {
  await page.goto('/dev/login?as=diveCustomer');
  await expect(page).toHaveURL(/\/dive\/me$/);
  await expect(page.getByTestId('diver-banner')).toContainText('דנה');
  await expect(page.getByTestId('allowed-depth')).toContainText('27');
  await expect(page.getByTestId('my-passes')).toContainText('כרטיסיית 10 אימונים');
  await expect(page.getByTestId('depth-chart').locator('svg[role="img"]')).toBeVisible();
  const next = page.getByTestId('my-next').getByRole('button', { name: 'ביטול הרשמה' });
  const booked = await next.count();
  // Training on her punch card is confirmed at once; nothing to pay.
  await page
    .getByTestId('bookable')
    .getByRole('button', { name: 'להירשם', exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/dive\/me\?booked=1$/);
  await expect(next).toHaveCount(Math.min(booked + 1, 5));
  // A diver has no business on the staff screens.
  await page.goto('/dive/owner');
  await expect(page).toHaveURL(/\/dive\/me$/);
});

test('a booking counts only once the diver pays for it', async ({ page }) => {
  await page.goto('/dev/login?as=diveCustomer');
  await expect(page).toHaveURL(/\/dive\/me$/);
  // The workshop the office booked her into on WhatsApp still waits for her money.
  await expect(page.getByTestId('unpaid')).toBeVisible();
  await expect(page.getByTestId('my-next')).toContainText('ממתין לתשלום');
  await page.getByTestId('pay-link').first().click();
  await expect(page).toHaveURL(/\/dive\/me\/pay\//);
  await expect(page.getByTestId('checkout-amount')).toContainText('₪');
  // The club's own processor (Grow, sandboxed here): a card on its page, confirmed by its callback.
  await page.getByTestId('dive-pay-card').click();
  await expect(page).toHaveURL(/\/pay\/[A-Za-z0-9_-]+\/sandbox\?m=card/);
  await page.getByTestId('sandbox-approve').click();
  await expect(page.getByTestId('pay-paid')).toBeVisible();
  await page.goto('/dive/me');
  await expect(page.getByTestId('unpaid')).toHaveCount(0);
  await expect(page.getByTestId('my-next')).not.toContainText('ממתין לתשלום');
});

test('the desk takes payment and confirms the booking', async ({ page }) => {
  await page.goto('/dev/login?as=diveOffice');
  await expect(page).toHaveURL(/\/dive\/office$/);
  // The first session with someone to collect from; its tile opens the arrivals with the till form.
  const tiles = page.getByTestId('session-tile');
  const index = await tiles.evaluateAll((all) =>
    all.findIndex((el) => el.querySelector('[data-testid="settle"]')),
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const tile = tiles.nth(index);
  await tile.getByTestId('tile-open').click();
  const settle = tile.getByTestId('tile-dialog').getByTestId('settle');
  const before = await settle.count();
  const till = await page.getByTestId('till').innerText();
  await settle.first().getByTestId('settle-submit').click();
  await expect(settle).toHaveCount(before - 1);
  await expect(page.getByTestId('till')).not.toHaveText(till);
});

test('who is coming today: a tile per session opens every detail and the arrivals', async ({
  page,
}) => {
  await page.goto('/dev/login?as=diveOffice');
  const tiles = page.getByTestId('session-tile');
  expect(await tiles.count()).toBeGreaterThan(1);
  const index = await tiles.evaluateAll((all) =>
    all.findIndex((el) => el.querySelector('[data-testid="check-in"]')),
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const tile = tiles.nth(index);
  const dialog = tile.getByTestId('tile-dialog');
  await expect(dialog).toBeHidden();
  await tile.getByTestId('tile-open').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('session-details')).toContainText('מחיר לצולל');
  await expect(dialog.getByTestId('session-details')).toContainText('מדריכים');
  // Checking a diver in from the dialog keeps it open and updates the tile.
  const arrived = await dialog.getByText(/^הגיע\/ה \d/).count();
  await dialog.getByTestId('check-in').first().click();
  await expect(dialog.getByText(/^הגיע\/ה \d/)).toHaveCount(arrived + 1);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('tile-close').click();
  await expect(dialog).toBeHidden();
});

test('the desk decides what to charge: a pass given free, a booking collected at the club', async ({
  page,
}) => {
  await page.goto('/dev/login?as=diveOffice');
  await expect(page).toHaveURL(/\/dive\/office$/);
  const pass = page.getByTestId('sell-pass');
  await pass.getByLabel('תשלום', { exact: true }).selectOption('comp');
  await pass.getByRole('button', { name: 'הוספה לצולל' }).click();
  await expect(pass.getByRole('status')).toContainText('נוסף לצולל');
  await expect(page.getByTestId('till')).toBeVisible();
  const book = page.getByTestId('quick-book');
  // A beginners' session on a later day: open to any diver, and untouched by today's sea call or the hour of the run
  // (the first upcoming session may be one that needs a level the first diver lacks).
  const session = book.getByLabel('מפגש', { exact: true });
  const beginners = await session
    .locator('option')
    .evaluateAll((all) =>
      all
        .filter((o) => o.textContent?.includes('חוויית צלילה חופשית'))
        .map((o) => (o as HTMLOptionElement).value),
    );
  await session.selectOption(beginners.at(-1) ?? '');
  await book.getByLabel('תשלום', { exact: true }).selectOption('collect');
  await book.getByRole('button', { name: 'לרשום' }).click();
  await expect(book.getByRole('status')).toContainText('נרשם');
});

test('a diver buys a pass online and it is active once paid', async ({ page }) => {
  await page.goto('/dev/login?as=diveCustomer');
  await expect(page).toHaveURL(/\/dive\/me$/);
  await page.getByTestId('buy-pass').locator('summary').click();
  await page.getByTestId('buy-punch5').click();
  await expect(page).toHaveURL(/\/dive\/me\/pay\/pass\/punch5$/);
  await expect(page.getByTestId('checkout-amount')).toContainText('₪');
  await page.getByTestId('dive-pay-bit').click();
  await expect(page).toHaveURL(/\/sandbox\?m=bit/);
  await page.getByTestId('sandbox-approve').click();
  await expect(page.getByTestId('pay-paid')).toContainText('שולם בביט');
  await page.goto('/dive/me');
  await expect(page.getByTestId('my-passes')).toContainText('כרטיסיית 5 אימונים');
});

test('swim and dive stay apart, and the platform sees both', async ({ page }) => {
  await page.goto('/dev/login?as=owner');
  await page.goto('/dive/owner');
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto('/dev/login?as=diveOffice');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/dive\/office$/);
  await page.goto('/dev/login?as=platform');
  await page.goto('/platform');
  const network = page.getByTestId('network');
  await expect(network.getByTestId('network-eilat-deep-blue')).toContainText('מועדון צלילה חופשית');
  await expect(network.getByTestId('network-rswim-demo')).toContainText('בית ספר לשחייה');
});
