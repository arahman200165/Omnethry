import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, owner, password, signedIn, watchConsole } from '../owner.ts';

const title = 'Synthetic doomed note';
const rows = (page: Page) => page.locator('ul.records > li');
const outcome = (page: Page) => page.locator('app-undo-bar').getByRole('status');

/** Where screenshots go when someone wants to look. Unset, none are taken. */
async function look(page: Page, name: string): Promise<void> {
  const folder = process.env['SCREENSHOTS'];
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('deletes a trashed note for good, once the password is given', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/library');
  // An earlier spec may leave the session locked.
  const unlock = page.getByRole('button', { name: 'Unlock' });
  await expect(unlock.or(page.getByRole('button', { name: 'Add or plan' }))).toBeVisible();
  if (await unlock.isVisible()) {
    await password(page).fill(owner.password);
    await unlock.click();
  }

  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Note text, in Markdown').fill('Synthetic doomed text.');
  await page.getByLabel('Note text, in Markdown').press('Control+Enter');
  await expect(page.locator('app-note-page .state')).toHaveText('Saved');
  const address = page.url();

  await page.goto('/library');
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('dialog', { name: title }).getByRole('button', { name: 'Move to trash' }).click();
  await expect(rows(page).filter({ hasText: title })).toHaveCount(0);

  await page.goto('/library/trash');
  await page.getByRole('checkbox', { name: `Select ${title}` }).check();
  await page.getByRole('button', { name: 'Delete permanently' }).click();
  const asked = page.getByRole('dialog', { name: 'Delete this item permanently?' });
  await expect(asked).toContainText('This cannot be undone.');
  await expectNoViolations(page, 'the question before deleting for good');
  await look(page, 'purge-question');
  await asked.getByRole('button', { name: 'Delete permanently' }).click();

  const approval = page.getByRole('dialog', { name: 'Approve this change' });
  await approval.getByLabel('Password').fill(owner.password);
  await approval.getByRole('button', { name: 'Continue' }).click();

  await expect(outcome(page)).toHaveText('Permanently deleted 1 item');
  await expect(rows(page).filter({ hasText: title })).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByText('Synthetic doomed text.')).toHaveCount(0);
  await look(page, 'purge-gone');
  // A request for a record that is gone is answered as for one that was never there.
  expect(problems.filter((problem) => !problem.includes('404'))).toEqual([]);
});

test('drops the draft of a note that was deleted from elsewhere, and says so', async ({ page, browser }) => {
  const drafted = 'Synthetic doomed draft';
  await page.goto('/library');
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Title', { exact: true }).fill(drafted);
  await page.getByLabel('Note text, in Markdown').press('Control+Enter');
  await expect(page.locator('app-note-page .state')).toHaveText('Saved');

  // Cut off from the computer, so that what is typed stays in this browser.
  await page.context().setOffline(true);
  await page.getByLabel('Note text, in Markdown').fill('Synthetic words never sent.');
  await expect(page.locator('app-note-page .state')).toHaveText('Not saved');

  const context = await browser.newContext({ storageState: signedIn });
  const other = await context.newPage();
  await other.goto('/library');
  await other.getByRole('button', { name: `Actions for ${drafted}` }).click();
  await other.getByRole('dialog', { name: drafted }).getByRole('button', { name: 'Move to trash' }).click();
  await expect(rows(other).filter({ hasText: drafted })).toHaveCount(0);
  await other.goto('/library/trash');
  await other.getByRole('checkbox', { name: `Select ${drafted}` }).check();
  await other.getByRole('button', { name: 'Delete permanently' }).click();
  await other.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  const approval = other.getByRole('dialog', { name: 'Approve this change' });
  await approval.getByLabel('Password').fill(owner.password);
  await approval.getByRole('button', { name: 'Continue' }).click();
  await expect(outcome(other)).toHaveText('Permanently deleted 1 item');
  await context.close();

  // Without a reload, which would lose the text anyway.
  await page.context().setOffline(false);
  await expect(page.getByText('A draft was removed because its record was permanently deleted.')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByLabel('Note text, in Markdown')).toHaveCount(0);
  await expect(page.getByText(drafted)).toHaveCount(0);
});
