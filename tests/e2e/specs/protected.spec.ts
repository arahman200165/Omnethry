import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, owner, password, watchConsole } from '../owner.ts';

test.describe.configure({ mode: 'serial' });

const secret = 'Synthetic vault note';
const rows = (page: Page) => page.locator('ul.records > li');
const detail = (page: Page) => page.locator('app-record-detail');
const outcome = (page: Page) => page.locator('app-undo-bar').getByRole('status');
const show = (page: Page) => page.getByRole('button', { name: 'Show restricted' });
const hide = (page: Page) => page.getByRole('button', { name: 'Hide restricted' });

/** Where screenshots go when someone wants to look. Unset, none are taken. */
async function look(page: Page, name: string): Promise<void> {
  const folder = process.env['SCREENSHOTS'];
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}

async function unlocked(page: Page, path: string): Promise<void> {
  await page.goto(path);
  // An earlier spec may leave the session locked.
  const unlock = page.getByRole('button', { name: 'Unlock' });
  await expect(unlock.or(page.getByRole('button', { name: 'Add or plan' }))).toBeVisible();
  if (await unlock.isVisible()) {
    await password(page).fill(owner.password);
    await unlock.click();
  }
}

async function confirm(page: Page, name: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name });
  await dialog.getByLabel('Password').fill(owner.password);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog).toHaveCount(0);
}

/** Sets how protected the record of a row is, from its menu. */
async function setSensitivity(page: Page, title: string, level: string): Promise<void> {
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  const menu = page.getByRole('dialog', { name: title });
  await menu.getByRole('button', { name: 'Sensitivity' }).click();
  await menu.getByRole('radio', { name: new RegExp(`^${level}`) }).check();
  await expectNoViolations(page, 'the sensitivity choice');
  await look(page, `protected-choice-${level.toLowerCase()}`);
  await menu.getByRole('button', { name: 'Save' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('hides a restricted record until the password shows it', async ({ page }) => {
  const problems = watchConsole(page);
  await unlocked(page, '/library');
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Title', { exact: true }).fill(secret);
  await page.getByLabel('Note text, in Markdown').fill('Synthetic hidden text.');
  await page.getByLabel('Note text, in Markdown').press('Control+Enter');
  await expect(page.locator('app-note-page .state')).toHaveText('Saved');
  const address = page.url();

  await page.goto('/library');
  await setSensitivity(page, secret, 'Restricted');
  await expect(outcome(page)).toHaveText('Now restricted. Choose Show restricted to see it.');
  await expect(rows(page).filter({ hasText: secret })).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByLabel('Note text, in Markdown')).toHaveCount(0);
  await expect(page.getByText('Synthetic hidden text.')).toHaveCount(0);
  await look(page, 'protected-closed-note');

  await page.goto('/library');
  await show(page).click();
  await expectNoViolations(page, 'the dialog that shows restricted records');
  await look(page, 'protected-open-dialog');
  await confirm(page, 'Show restricted records');
  await expect(rows(page).filter({ hasText: secret })).toContainText('Restricted');
  await rows(page).filter({ hasText: secret }).getByRole('link').click();
  await expect(detail(page).getByLabel('Title')).toHaveValue(secret);
  await look(page, 'protected-open-list');

  await hide(page).click();
  await expect(rows(page).filter({ hasText: secret })).toHaveCount(0);
  await expect(detail(page).getByLabel('Title')).toHaveCount(0);
  // A request for a record that is not shown is answered as for one that is not there.
  expect(problems.filter((problem) => !problem.includes('404'))).toEqual([]);
});

test('asks for the password again to lower a restricted record', async ({ page }) => {
  await unlocked(page, '/library');
  await show(page).click();
  await confirm(page, 'Show restricted records');

  await setSensitivity(page, secret, 'Private');
  await confirm(page, 'Approve this change');
  await expect(outcome(page)).toHaveText('Sensitivity changed');
  await hide(page).click();
  await expect(rows(page).filter({ hasText: secret })).toContainText('Private');
});

test('takes a restricted capture without showing anything', async ({ page }) => {
  await unlocked(page, '/inbox');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New capture' });
  await dialog.getByRole('textbox').first().fill('Synthetic sealed thought');
  await dialog.getByRole('checkbox', { name: 'Restricted' }).check();
  await look(page, 'protected-capture');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(outcome(page)).toHaveText('Saved to your Inbox');
  await expect(page.getByText('Synthetic sealed thought')).toHaveCount(0);

  await show(page).click();
  await confirm(page, 'Show restricted records');
  await expect(rows(page).filter({ hasText: 'Synthetic sealed thought' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/inbox');
  await look(page, 'protected-narrow');
  await page.goto('/inbox?dir=rtl');
  await look(page, 'protected-narrow-rtl');
});
