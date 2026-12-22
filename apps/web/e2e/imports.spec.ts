/**
 * SaaS stage 5 acceptance: a business brings its people over from the previous system. The swim school's owner
 * uploads a Hebrew CSV of families, checks and corrects the columns, sees the bad row flagged before anything is
 * saved, imports the rest, sees who still has to sign a standing order, and takes the import back. The freediving
 * club's owner does the same with a divers file. Everyone in the files is made up, with fresh phone numbers per run
 * so a retry never meets the previous run's families.
 */
import { expect, test, type Page } from '@playwright/test';

/** Four fresh mobile numbers (05X-XXXXXXX) for this run. */
function phones(): string[] {
  const base = 1_000_000 + (Date.now() % 8_000_000);
  return [0, 1, 2, 3].map((i) => `054${String(base + i * 7).padStart(7, '0')}`);
}

function csv(rows: string[][]): Buffer {
  return Buffer.from(`\uFEFF${rows.map((r) => r.join(',')).join('\r\n')}\r\n`, 'utf8');
}

/** The one-file-by-kind upload sits in a closed section under the smart upload. */
async function openByKind(page: Page) {
  await page.getByTestId('import-by-kind').locator('summary').click();
}

async function upload(page: Page, kind: string, name: string, body: Buffer) {
  await openByKind(page);
  const form = page.getByTestId('import-upload');
  await form.getByLabel('מה יש בקובץ?').selectOption({ label: kind });
  await form
    .getByLabel('קובץ אקסל או CSV')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: body });
  await page.getByTestId('import-upload-submit').click();
  await expect(page.getByTestId('import-draft')).toBeVisible();
}

test('a file over the size limit is turned down in the browser, with the reason', async ({
  page,
}) => {
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/import');
  await openByKind(page);
  const form = page.getByTestId('import-upload');
  const file = form.getByLabel('קובץ אקסל או CSV');
  await file.setInputFiles({
    name: 'big.csv',
    mimeType: 'text/csv',
    buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 'a'),
  });
  await expect(form).toContainText('הקובץ גדול מדי (עד 4MB)');
  // Nothing is left in the field to send.
  expect(await file.evaluate((el: HTMLInputElement) => el.files?.length)).toBe(0);
  // A file inside the limit clears the message.
  await file.setInputFiles({ name: 'ok.csv', mimeType: 'text/csv', buffer: csv([['a', 'b']]) });
  await expect(form).not.toContainText('הקובץ גדול מדי');
});

test('AC: a families file is previewed with its problems, imported, and taken back', async ({
  page,
}) => {
  test.setTimeout(120_000);
  page.on('dialog', (d) => void d.accept());
  const [p1, p2, p3] = phones() as [string, string, string];

  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/more');
  await page.getByTestId('more-settings').click();
  await page.getByTestId('more-import').click();
  await expect(page).toHaveURL(/\/admin\/import$/);

  await upload(
    page,
    'משפחות',
    'families.csv',
    csv([
      ['שם ההורה', 'טלפון', 'שם הילד', 'תאריך לידה', 'יתרה', 'מידע נוסף'],
      ['רונית בדיקה', p1, 'נועה בדיקה', '05/03/2017', '120', 'אלרגיה לכלור'],
      ['רונית בדיקה', p1, 'איתי בדיקה', '11/09/2019', '', ''],
      ['משה ניסיון', p2, 'יעל ניסיון', '2018-01-20', '', ''],
      ['דנה דמה', p3, 'עומר דמה', '14.2.2016', '(80)', ''],
      ['בלי טלפון', '123', 'ילד', '', '', ''],
    ]),
  );

  // The rules placed the known headers; the free-text column waits for the owner.
  await expect(page.getByTestId('import-col-1')).toHaveValue('phone');
  await expect(page.getByTestId('import-col-5')).toHaveValue('');
  await expect(page.getByTestId('import-stat-records')).toHaveText('3');
  await expect(page.getByTestId('import-stat-skipped')).toHaveText('1');
  await expect(page.getByTestId('import-issues')).toContainText('מספר טלפון לא תקין');

  await page.getByTestId('import-col-5').selectOption('notes');
  await page.getByTestId('import-mapping-save').click();
  // The form is drawn again from the saved mapping.
  await expect(page.getByTestId('import-col-5')).toHaveValue('notes');
  await page.reload();
  await expect(page.getByTestId('import-col-5')).toHaveValue('notes');

  const commit = page.getByTestId('import-commit');
  await commit.getByLabel('הלקוחות שבקובץ הסכימו לקבל מאיתנו הודעות WhatsApp').check();
  await page.getByTestId('import-commit-submit').click();
  await expect(page.getByTestId('import-done')).toBeVisible();
  await expect(page.getByTestId('import-result')).toContainText('3 משפחות נכנסו');
  await expect(page.getByTestId('import-result')).toContainText('4 ילדים');
  await expect(page.getByTestId('import-mandates-summary')).toContainText('עוד לא: 3');
  await expect(page.getByTestId('import-mandates')).toContainText('בדיקה');

  await page.getByTestId('import-undo').click();
  await expect(page.getByTestId('import-result')).toContainText('3 נמחקו');
  await expect(page.getByTestId('import-undo')).toHaveCount(0);

  await page.goto('/admin/import');
  await expect(page.getByTestId('import-history').locator('li').first()).toContainText('בוטל');
});

test('AC: a freediving club imports its divers and takes them back', async ({ page }) => {
  test.setTimeout(90_000);
  page.on('dialog', (d) => void d.accept());
  const [p1, p2] = phones().slice(2) as [string, string];

  await page.goto('/dev/login?as=diveOwner');
  await page.goto('/dive/setup');
  await page.getByTestId('setup-to-import').click();
  await expect(page).toHaveURL(/\/dive\/import$/);

  await upload(
    page,
    'צוללים',
    'divers.csv',
    csv([
      ['שם מלא', 'נייד', 'אימייל', 'רמת הסמכה', 'עיר'],
      ['גל בדיקה', p1, 'gal@example.com', '2', 'אילת'],
      ['שיר ניסיון', p2, '', 'AIDA 3', 'באר שבע'],
    ]),
  );
  await expect(page.getByTestId('import-stat-records')).toHaveText('2');
  await page.getByTestId('import-commit-submit').click();
  await expect(page.getByTestId('import-result')).toContainText('2 צוללים נכנסו');

  await page.getByTestId('import-undo').click();
  await expect(page.getByTestId('import-result')).toContainText('2 נמחקו');
});

test('AC: the smart import reads several files and brings everyone in together', async ({
  page,
}) => {
  test.setTimeout(120_000);
  page.on('dialog', (d) => void d.accept());
  const [p1, p2, p3] = phones() as [string, string, string];
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/import');
  await page
    .getByTestId('smart-upload')
    .locator('input[type=file]')
    .setInputFiles([
      {
        name: 'tuesday.csv',
        mimeType: 'text/csv',
        buffer: csv([
          ['שם הילד', 'שם הורה', 'טלפון'],
          ['נועה חכמה', 'רותם חכמה', p1],
          ['עומר חכם', 'שירן חכם', p2],
        ]),
      },
      {
        name: 'wednesday.csv',
        mimeType: 'text/csv',
        buffer: csv([
          ['טלפון', 'שם הילד', 'הערות'],
          [p1, 'יואב חכמה', 'כרטיסייה 10, מעדיפים שלישי'],
        ]),
      },
      {
        name: 'team.csv',
        mimeType: 'text/csv',
        buffer: csv([
          ['שם מלא', 'נייד'],
          ['דנה חכמה', p3],
        ]),
      },
      {
        name: 'prices.csv',
        mimeType: 'text/csv',
        buffer: csv([
          ['מסלול', 'מחיר'],
          ['פעם בשבוע', '320'],
        ]),
      },
    ]);
  await page.getByTestId('smart-upload-submit').click();
  await expect(page.getByTestId('smart-draft')).toBeVisible();
  // One family with a child in each group's file, one more family, the team, and the price list left out.
  await expect(page.getByTestId('smart-summary')).toContainText('2 משפחות');
  await expect(page.getByTestId('smart-summary')).toContainText('3 ילדים');
  await expect(page.getByTestId('smart-summary')).toContainText('איש צוות אחד');
  await expect(page.getByTestId('smart-kind-select-s4')).toHaveValue('skip');
  // The brain read the rows too (contacts as tokens): the note in Yoav's row, shown to the owner before saving.
  await expect(
    page.getByTestId('smart-sheet-s2').getByTestId('smart-sheet-rowfacts'),
  ).toContainText('כרטיסייה 10');

  // The owner decides the team file is not for now.
  await page.getByTestId('smart-kind-select-s3').selectOption('skip');
  await page.getByTestId('smart-kind-save-s3').click();
  await expect(page.getByTestId('smart-summary')).not.toContainText('צוות');

  await page.getByTestId('smart-commit-submit').click();
  await expect(page.getByTestId('smart-done')).toBeVisible();
  await expect(page.getByTestId('smart-result')).toContainText('2 משפחות');
  await expect(page.getByTestId('import-mandates-summary')).toContainText('עוד לא: 2');

  await page.getByTestId('smart-undo').click();
  await expect(page.getByTestId('smart-result')).toContainText('2 נמחקו');
  await page.goto('/admin/import');
  await expect(page.getByTestId('smart-history').locator('li').first()).toContainText('בוטל');
});

test('AC: the smart import joins two parents and a row without a phone, and the owner can keep them apart', async ({
  page,
}) => {
  test.setTimeout(120_000);
  page.on('dialog', (d) => void d.accept());
  const [p1, p2] = phones() as [string, string];
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/import');
  await page
    .getByTestId('smart-upload')
    .locator('input[type=file]')
    .setInputFiles([
      {
        name: 'parents.csv',
        mimeType: 'text/csv',
        buffer: csv([
          ['שם הילד', 'שם הורה', 'טלפון', 'טלפון הורה 2'],
          ['גלי שקדי', 'מורן שקדי', p1, p2],
          ['גלי שקדי', 'אלון שקדי', p2, ''],
          ['ים שקדי', 'מורן שקדי', '', ''],
        ]),
      },
    ]);
  await page.getByTestId('smart-upload-submit').click();
  await expect(page.getByTestId('smart-draft')).toBeVisible();
  // The second parent's row and the row without a phone are one family with the first.
  await expect(page.getByTestId('smart-summary')).toContainText('משפחה אחת');
  await expect(page.getByTestId('smart-summary')).toContainText('2 ילדים');
  await expect(page.getByTestId('smart-joins').locator('li')).toHaveCount(2);

  // The owner says the second parent's row is a family of its own.
  await page.getByTestId('smart-apart-p2:3').click();
  await expect(page.getByTestId('smart-summary')).toContainText('2 משפחות');
  await expect(page.getByTestId('smart-joins').locator('li')).toHaveCount(1);
  await page.getByTestId('smart-join-p2:3').click();
  await expect(page.getByTestId('smart-summary')).toContainText('משפחה אחת');

  // The brain is not sure about the row joined by the parent's name alone, and asks (stage 4): no keeps it apart.
  const questions = page.getByTestId('import-questions');
  await expect(questions.locator('li')).toHaveCount(1);
  await expect(questions).toContainText('שקדי');
  await questions.getByRole('button', { name: 'לא' }).click();
  await expect(questions).toContainText('ענית לא');
  // Apart, the row has no phone to reach the family by: it is left out, with its child.
  await expect(page.getByTestId('smart-summary')).toContainText('משפחה אחת, ילד אחד');

  await page.getByTestId('smart-discard').click();
  await expect(page.getByTestId('smart-upload')).toBeVisible();
});

test('AC: the smart import reads the group names and plans the groups and places to open', async ({
  page,
}) => {
  test.setTimeout(120_000);
  page.on('dialog', (d) => void d.accept());
  const [p1, p2] = phones() as [string, string];
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/import');
  await page
    .getByTestId('smart-upload')
    .locator('input[type=file]')
    .setInputFiles([
      {
        name: 'groups.csv',
        mimeType: 'text/csv',
        buffer: csv([
          ['שם הילד', 'שם הורה', 'טלפון', 'קבוצה'],
          ['שקד אורן', 'נגה אורן', p1, "ה' 19:15 בריכת הניסוי"],
          ['תום אורן', 'נגה אורן', p1, "ה' 19:15 בריכת הניסוי"],
          ['ליה ברק', 'חן ברק', p2, 'כרישים'],
        ]),
      },
    ]);
  await page.getByTestId('smart-upload-submit').click();
  await expect(page.getByTestId('smart-draft')).toBeVisible();
  await expect(page.getByTestId('smart-draft')).toContainText('אפתח קבוצה חדשה אחת');
  const setup = page.getByTestId('smart-setup');
  await expect(setup.locator('li')).toHaveCount(2);
  await expect(setup).toContainText('חמישי · 19:15 · בריכת הניסוי (מקום חדש)');
  await expect(setup).toContainText('לא הבנתי מהשם את היום, את השעה');

  // The owner leaves it closed, then changes her mind.
  await setup.getByRole('button', { name: 'לא לפתוח' }).click();
  await expect(setup).toContainText('לא תיפתח');
  await expect(page.getByTestId('smart-draft')).not.toContainText('אפתח קבוצה');
  await setup.getByRole('button', { name: 'לפתוח בכל זאת' }).click();
  await expect(page.getByTestId('smart-draft')).toContainText('אפתח קבוצה חדשה אחת');

  await page.getByTestId('smart-discard').click();
  await expect(page.getByTestId('smart-upload')).toBeVisible();
});

test('AC: the owner connects Arbox with its key, sees what it holds, reads it into a draft, and disconnects', async ({
  page,
}) => {
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/import');
  const card = page.getByTestId('import-connect-arbox');
  await expect(card).toContainText('ייבוא מ-Arbox');
  const form = page.getByTestId('import-connect-arbox-form');
  // The made-up Arbox refuses any key with "bad" in it, like a wrong key: nothing is saved.
  await form.getByLabel('מפתח ה-API מ-Arbox').fill('bad-demo-key-0001');
  await page.getByTestId('import-connect-arbox-save').click();
  await expect(form).toContainText('Arbox לא מכיר את המפתח הזה');
  await expect(page.getByTestId('import-connect-arbox-status')).toHaveCount(0);

  await form.getByLabel('מפתח ה-API מ-Arbox').fill('demo-arbox-key-4321');
  await page.getByTestId('import-connect-arbox-save').click();
  const status = page.getByTestId('import-connect-arbox-status');
  await expect(status).toBeVisible();
  await expect(page.getByTestId('import-connect-found')).toContainText('5 לקוחות פעילים');
  await expect(page.getByTestId('import-connect-found')).toContainText('בריכת ההדר');
  await expect(status).toContainText('4321');
  await expect(card).not.toContainText('demo-arbox-key');

  // One press reads the business into a draft of the smart import: nothing is saved before the owner approves.
  await page.getByTestId('import-from-arbox-submit').click();
  await expect(page.getByTestId('smart-draft')).toBeVisible();
  await expect(page.getByTestId('smart-summary')).toContainText('משפחות');
  await expect(page.getByTestId('smart-draft')).toContainText('לקוחות Arbox');
  await page.goto('/admin/import');

  // Arbox's open leads go onto the leads list; asking again adds nobody twice.
  const leads = page.getByTestId('import-arbox-leads');
  await expect(leads).toContainText('3 לידים פתוחים');
  await page.getByTestId('import-arbox-leads-submit').click();
  await expect(leads).toContainText(/נוסף|נוספו/);
  await page.getByTestId('import-arbox-leads-submit').click();
  await expect(leads).toContainText('לא נוספו לידים חדשים');

  page.once('dialog', (d) => void d.accept());
  await status.getByRole('button', { name: 'לנתק' }).click();
  await expect(page.getByTestId('import-connect-arbox-status')).toHaveCount(0);
});

test('AC: the owner says which system she comes from and gets its export steps, here and from the setup screen', async ({
  page,
}) => {
  await page.goto('/dev/login?as=owner');
  await page.goto('/admin/onboarding');
  await page.getByTestId('onboarding-from').getByRole('link', { name: 'Boostapp' }).click();
  await expect(page).toHaveURL(/\/admin\/import\?from=boostapp/);
  const picker = page.getByTestId('import-source');
  await expect(picker.getByTestId('import-source-boostapp')).toHaveAttribute(
    'aria-current',
    'true',
  );
  const steps = page.getByTestId('import-source-steps');
  await expect(steps).toContainText('Boostapp');
  await expect(steps.getByTestId('import-source-go')).toHaveAttribute('href', '#smart-upload');

  // Arbox goes to its key where the deployment offers it (the E2E run does).
  await picker.getByTestId('import-source-arbox').click();
  await expect(steps.getByTestId('import-source-go')).toHaveAttribute(
    'href',
    '#import-connect-arbox',
  );
  // GHL goes to the GHL page.
  await picker.getByTestId('import-source-ghl').click();
  await expect(steps.getByTestId('import-source-go')).toHaveAttribute(
    'href',
    '/admin/integrations/ghl',
  );
  // A club is not offered Hoogos, and an unknown answer shows no steps.
  await page.goto('/dev/login?as=diveOwner');
  await page.goto('/dive/import?from=hoogos');
  await expect(page.getByTestId('import-source')).toBeVisible();
  await expect(page.getByTestId('import-source-hoogos')).toHaveCount(0);
  await expect(page.getByTestId('import-source-steps')).toHaveCount(0);
});
