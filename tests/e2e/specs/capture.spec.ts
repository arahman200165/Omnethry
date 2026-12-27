import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, watchConsole } from '../owner.ts';

// Each test leaves the Inbox as the next one expects it.
test.describe.configure({ mode: 'serial' });

const composer = (page: Page) => page.getByRole('dialog', { name: 'New capture' });
const rows = (page: Page) => page.locator('ul.records > li');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const detail = (page: Page) => page.locator('app-record-detail');
const outcome = (page: Page) => page.locator('app-undo-bar').getByRole('status');
const undo = (page: Page) => page.locator('app-undo-bar').getByRole('button', { name: 'Undo' });
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

async function capture(page: Page, text: string): Promise<void> {
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await composer(page).getByLabel('Text or link').fill(text);
  await page.keyboard.press('Control+Enter');
  await expect(composer(page)).toHaveCount(0);
  await expect(outcome(page)).toHaveText('Saved to your Inbox');
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('captures from anywhere, keeps line breaks and triages with undo', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/today');
  await page.keyboard.press('Alt+Shift+N');
  await composer(page).getByLabel('Text or link').fill('Synthetic first line\nsecond line');
  await page.keyboard.press('Control+Enter');
  await expect(composer(page)).toHaveCount(0);

  await nav(page).getByRole('link', { name: 'Inbox' }).click();
  await row(page, 'Synthetic first line').getByRole('link').click();
  await expect(page).toHaveURL(/item=[0-9a-f-]{36}$/);
  await expect(detail(page).locator('.original')).toHaveText('Synthetic first line\nsecond line', {
    useInnerText: true,
  });
  await expectNoViolations(page, 'inbox with a capture shown');

  await detail(page).getByRole('button', { name: 'File', exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(outcome(page)).toHaveText('Filed');
  await undo(page).click();
  await expect(row(page, 'Synthetic first line')).toBeVisible();
  expect(problems).toEqual([]);
});

test('keeps the text while the host cannot be reached and stores it once', async ({ page }) => {
  await page.goto('/inbox');
  await page.route('**/api/v1/commands', async (route) => {
    // The host applies it, but the answer is lost on the way back.
    await route.fetch();
    await route.abort();
  });
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await composer(page).getByLabel('Text or link').fill('https://example.test/synthetic');
  await composer(page).getByRole('button', { name: 'Save' }).click();
  await expect(composer(page).getByRole('alert')).toHaveText(/Cannot reach the host|Something went wrong/);
  await expectNoViolations(page, 'a capture that was not confirmed');

  // Closing loses nothing.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await expect(composer(page).getByLabel('Text or link')).toHaveValue('https://example.test/synthetic');

  await page.unroute('**/api/v1/commands');
  await composer(page).getByRole('button', { name: 'Save' }).click();
  await expect(composer(page)).toHaveCount(0);
  await expect(row(page, 'example.test')).toHaveCount(1);
  await row(page, 'example.test').getByRole('link').click();
  await expect(detail(page).getByRole('link', { name: 'Open link' })).toHaveAttribute('rel', 'noopener noreferrer');
});

test('defers to a later day and brings it back', async ({ page }) => {
  await page.goto('/inbox');
  await row(page, 'example.test').getByRole('link').click();
  await detail(page).getByRole('button', { name: 'Defer', exact: true }).click();
  await detail(page).getByRole('button', { name: 'Tomorrow' }).click();
  await expect(row(page, 'example.test')).toHaveCount(0);

  await page.getByRole('link', { name: 'Deferred' }).click();
  await row(page, 'example.test').getByRole('link').click();
  await detail(page).getByRole('button', { name: 'Bring back now' }).click();
  await expect(page.getByText('Nothing is deferred.')).toBeVisible();
});

test('converts to a task with a title, and finds it in the library', async ({ page }) => {
  await page.goto('/inbox');
  await row(page, 'Synthetic first line').getByRole('link').click();
  await detail(page).getByRole('button', { name: 'Make task' }).click();
  await detail(page).getByLabel('Title').fill('Synthetic task');
  await detail(page).getByRole('button', { name: 'Save title' }).click();
  await expect(outcome(page)).toHaveText('Title saved');

  await nav(page).getByRole('link', { name: 'Library' }).click();
  await expect(row(page, 'Synthetic task')).toContainText('Task');
  await row(page, 'Synthetic task').getByRole('link').click();
  await detail(page).getByRole('button', { name: 'Move to trash' }).click();
  await expect(row(page, 'Synthetic task')).toHaveCount(0);

  await page.getByRole('link', { name: 'Trash' }).click();
  await row(page, 'Synthetic task').getByRole('link').click();
  await detail(page).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('The trash is empty.')).toBeVisible();
});

test('previews a bulk change and leaves alone what changed elsewhere', async ({ page, context }) => {
  await page.goto('/inbox');
  await capture(page, 'Synthetic bulk one');
  await capture(page, 'Synthetic bulk two');
  await expect(row(page, 'Synthetic bulk two')).toBeVisible();

  await page.getByRole('checkbox', { name: 'Select all shown' }).check();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /^Archive \d+ items\?$/ });
  await expect(preview).toContainText('Synthetic bulk one');
  await expectNoViolations(page, 'bulk preview');

  // Another window files one while the preview is open.
  const other = await context.newPage();
  await other.setViewportSize({ width: 1440, height: 900 });
  await other.goto('/inbox');
  await row(other, 'Synthetic bulk one').getByRole('link').click();
  await detail(other).getByRole('button', { name: 'File', exact: true }).click();
  await expect(row(other, 'Synthetic bulk one')).toHaveCount(0);
  // Live updates reach the first window without a reload.
  await expect(row(page, 'Synthetic bulk one')).toHaveCount(0);

  await preview.getByRole('button', { name: 'Apply' }).click();
  await expect(outcome(page)).toContainText('changed elsewhere and was left alone');
  await expect(rows(page)).toHaveCount(0);

  await undo(page).click();
  await expect(row(page, 'Synthetic bulk two')).toBeVisible();
  await expect(row(page, 'Synthetic bulk one')).toHaveCount(0);
});

test('says when the list is out of date, and recovers', async ({ page, context }) => {
  await page.goto('/inbox');
  await expect(row(page, 'Synthetic bulk two')).toBeVisible();
  await page.route('**/api/v1/inbox?*', (route) => route.abort());

  const other = await context.newPage();
  await other.goto('/inbox');
  await capture(other, 'Synthetic from elsewhere');

  await expect(page.getByText(/^Out of date\. Last updated/)).toBeVisible();
  await expect(row(page, 'Synthetic bulk two')).toBeVisible();
  await page.unroute('**/api/v1/inbox?*');
  await page.getByRole('button', { name: 'Retry' }).first().click();
  await expect(row(page, 'Synthetic from elsewhere')).toBeVisible();
});

test('works with the keyboard in a narrow window, with the record as a drawer', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/inbox');
  const link = row(page, 'Synthetic from elsewhere').getByRole('link');
  await link.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Details' });
  await expect(drawer.locator('app-record-detail .original')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expectNoViolations(page, 'the drawer');

  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(page).not.toHaveURL(/item=/);
  await expect(link).toBeFocused();

  // Filing from the drawer goes back to the list, where Undo can be reached.
  await link.click();
  await drawer.getByRole('button', { name: 'File', exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await undo(page).click();
  await expect(row(page, 'Synthetic from elsewhere')).toBeVisible();
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`no detectable accessibility violations in the composer in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/inbox');
    await expect(rows(page).first()).toBeVisible();
    await expectNoViolations(page, 'the list');
    await page.getByRole('button', { name: 'Capture', exact: true }).click();
    await expectNoViolations(page, 'the composer');
  });
}

test('keeps an unsent capture across a lock, and shows nothing while locked', async ({ page }) => {
  await page.goto('/inbox');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await composer(page).getByLabel('Text or link').fill('Synthetic unsent');
  await composer(page).getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText('Synthetic unsent')).toHaveCount(0);

  await page.getByLabel('Password', { exact: true }).fill('synthetic passphrase 1');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await expect(composer(page).getByLabel('Text or link')).toHaveValue('Synthetic unsent');
  await composer(page).getByRole('button', { name: 'Discard' }).click();
});
