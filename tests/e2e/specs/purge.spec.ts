import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, owner, password, watchConsole } from '../owner.ts';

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
