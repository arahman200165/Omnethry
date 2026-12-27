import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, watchConsole } from '../owner.ts';

// Later tests search what earlier ones wrote.
test.describe.configure({ mode: 'serial' });

const box = (page: Page) => page.getByRole('searchbox', { name: 'Search your records' });
const results = (page: Page) => page.locator('app-search-page ul.results > li');
const detail = (page: Page) => page.locator('app-record-detail');
const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const paletteBox = (page: Page) => palette(page).getByRole('combobox');

/** Where screenshots go when someone wants to look. Unset, none are taken. */
async function look(page: Page, name: string): Promise<void> {
  const folder = process.env['SCREENSHOTS'];
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}

async function newNote(page: Page, title: string, text: string): Promise<void> {
  await page.goto('/notes/new');
  await expect(page).toHaveURL(/\/notes\/[0-9a-f-]{36}$/);
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Note text, in Markdown').fill(text);
  await page.getByLabel('Note text, in Markdown').press('Control+Enter');
  await expect(page.locator('app-note-page .state')).toHaveText('Saved');
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('finds records by their words, keeping what was typed out of the address', async ({ page }) => {
  const problems = watchConsole(page);
  await newNote(page, 'Quillfeather ledger', 'A synthetic note about the marmalade inventory.');
  await newNote(page, 'Pantry list', 'Count the quillfeathers and the jars.');

  await page.goto('/library');
  await page.getByRole('link', { name: 'Search', exact: true }).click();
  await box(page).fill('quillfeather');
  await expect(results(page)).toHaveCount(2);
  // The title match ranks first and says what matched.
  await expect(results(page).first()).toContainText('Quillfeather ledger');
  await expect(results(page).first().locator('mark').first()).toHaveText('Quillfeather');
  expect(page.url()).not.toContain('quillfeather');
  await look(page, 'search');
  await expectNoViolations(page, 'search results');

  await results(page).first().getByRole('link').click();
  await expect(page).toHaveURL(/\/library\/search\?item=[0-9a-f-]{36}$/);
  await expect(detail(page).getByLabel('Title', { exact: true })).toHaveValue('Quillfeather ledger');
  await look(page, 'search-record');

  await box(page).fill('title:ledger');
  await expect(page.getByText('Use the filters for fields')).toBeVisible();
  await box(page).fill('nothingmatchesthis');
  await expect(page.getByText('Nothing matches.')).toBeVisible();
  await look(page, 'search-none');
  expect(problems.filter((problem) => !problem.includes('400'))).toEqual([]);
});

test('keeps a filtered search as a saved view with a pinned record', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/library/search');
  await box(page).fill('quillfeather');
  await page.getByText('Filters and layout').click();
  await page.getByLabel('Add a filter').selectOption('kind');
  await page.getByRole('group', { name: 'Kind' }).getByLabel('Note').check();
  await page.getByLabel('Group by').selectOption('kind');
  await expect(results(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Pin Pantry list' }).click();
  await look(page, 'view-building');
  await expectNoViolations(page, 'filters and layout');

  await page.getByRole('button', { name: 'Save as view' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Synthetic quills');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/library\/views\/[0-9a-f-]{36}/);
  await expect(page.getByRole('heading', { name: 'Synthetic quills' })).toBeVisible();
  const address = page.url();

  await page.reload();
  await expect(box(page)).toHaveValue('quillfeather');
  await expect(page.getByRole('heading', { name: 'Pinned' })).toBeVisible();
  await look(page, 'view-saved');
  await expectNoViolations(page, 'a saved view');

  await page.goto('/library/search');
  await page.getByRole('link', { name: 'Synthetic quills' }).click();
  await expect(page).toHaveURL(address);
  await page.getByRole('button', { name: 'Delete view' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete view' }).click();
  await expect(page.getByRole('link', { name: 'Synthetic quills' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('does things and finds records from the palette and the keys', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/today');
  await expect(page.locator('app-host-indicator')).toContainText('Host ready');
  await page.keyboard.press('Control+k');
  await expect(paletteBox(page)).toBeFocused();
  await paletteBox(page).fill('quillfeather');
  await expect(palette(page).getByRole('option', { name: /Quillfeather ledger/ })).toBeVisible();
  await look(page, 'palette');
  await expectNoViolations(page, 'the palette');
  await paletteBox(page).press('Enter');
  await expect(page).toHaveURL(/\/today\?item=/);
  await expect(detail(page).getByLabel('Title', { exact: true })).toHaveValue('Quillfeather ledger');

  // With a record open, the palette offers what can be done with it.
  await page.keyboard.press('Control+k');
  await paletteBox(page).fill('archive');
  await palette(page)
    .getByRole('option', { name: /^Archive/ })
    .click();
  await expect(detail(page)).toContainText('Archived');

  await page.keyboard.press('Control+k');
  await paletteBox(page).fill('pantry');
  await palette(page).getByRole('option', { name: 'See all results' }).click();
  await expect(page).toHaveURL(/\/library\/search/);
  await expect(box(page)).toHaveValue('pantry');

  await page.keyboard.press('Alt+Shift+T');
  await expect(page).toHaveURL(/\/today/);
  await page.keyboard.press('Control+/');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await look(page, 'help');
  await expectNoViolations(page, 'the shortcut list');
  await page.keyboard.press('Escape');
  expect(problems).toEqual([]);
});

test('lets the owner choose the keys', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/more/shortcuts');
  await page.getByRole('button', { name: 'Change keys for Go to Activity' }).click();
  const recorder = page.getByLabel('Press the new keys for Go to Activity');
  await expect(recorder).toBeFocused();
  await recorder.press('Control+k');
  await expect(page.getByText('is already used for Command palette')).toBeVisible();
  await recorder.press('Alt+Shift+Y');
  await expect(page.getByRole('listitem').filter({ hasText: 'Go to Activity' })).toContainText('Alt+Shift+Y');
  await look(page, 'shortcuts');
  await expectNoViolations(page, 'keyboard shortcuts');

  await page.reload();
  await expect(page.getByRole('listitem').filter({ hasText: 'Go to Activity' })).toContainText('Alt+Shift+Y');
  await page.keyboard.press('Alt+Shift+Y');
  await expect(page).toHaveURL(/\/more\/activity$/);
  await page.goto('/more/shortcuts');
  await page.getByRole('button', { name: 'Restore defaults' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Go to Activity' })).toContainText('No keys');
  expect(problems).toEqual([]);
});

test('shows what happened, and the state of the index', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/more/activity');
  await expect(page.locator('app-history-list')).toContainText('Archived');
  await look(page, 'activity');
  await expectNoViolations(page, 'activity');

  await page.getByLabel('What happened').selectOption('removed');
  await expect(page.locator('app-history-list li')).not.toContainText(['Created a note']);
  await page.getByLabel('From').fill('2000-01-01');
  await page.getByLabel('To').fill('2000-01-02');
  await expect(page.getByText('Nothing matches.')).toBeVisible();

  await page.goto('/library/search');
  await box(page).fill('pantry');
  await results(page).first().getByRole('link').click();
  await detail(page).or(page.locator('app-record-history')).first().waitFor();
  await page.locator('app-record-history summary').click();
  await expect(page.locator('app-record-history')).toContainText('Created a note');
  await look(page, 'record-history');
  await expectNoViolations(page, 'a record with its history');

  await page.goto('/more/system');
  await expect(page.getByRole('region', { name: 'Search index' })).toContainText('Built ');
  await page.getByRole('button', { name: 'Rebuild index' }).click();
  await expect(page.getByRole('button', { name: 'Rebuild index' })).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Search index' })).toContainText('Built ');
  await look(page, 'system');
  await expectNoViolations(page, 'the search index');
  expect(problems).toEqual([]);
});

test('works right to left and in a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/library/search?dir=rtl');
  await box(page).fill('pantry');
  await expect(results(page)).toHaveCount(1);
  await look(page, 'search-narrow-rtl');
  await expectNoViolations(page, 'search, narrow and right to left');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
