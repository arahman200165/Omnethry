import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, watchConsole } from '../owner.ts';

// Later tests read the notes earlier ones wrote.
test.describe.configure({ mode: 'serial' });

const title = (page: Page) => page.getByLabel('Title', { exact: true });
const body = (page: Page) => page.getByLabel('Note text, in Markdown');
const state = (page: Page) => page.locator('app-note-page .state');
const rows = (page: Page) => page.locator('ul.records > li');
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const detail = (page: Page) => page.locator('app-record-detail');

const commands = '**/api/v1/commands';

async function newNote(page: Page, name: string, text: string): Promise<string> {
  await page.goto('/library');
  await page.getByRole('button', { name: 'New note' }).click();
  await expect(page).toHaveURL(/\/notes\/[0-9a-f-]{36}$/);
  await title(page).fill(name);
  await body(page).fill(text);
  await body(page).press('Control+Enter');
  await expect(state(page)).toHaveText('Saved');
  return page.url();
}

async function preview(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Preview' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('saves while typing and keeps links working through a rename', async ({ page }) => {
  const problems = watchConsole(page);
  const target = await newNote(page, 'Synthetic target', 'The linked note.');
  await newNote(page, 'Synthetic source', 'See ');

  // Typing two brackets asks what to link to.
  await body(page).press('End');
  await body(page).pressSequentially('[[');
  const picker = page.getByRole('dialog', { name: 'Link to a record' });
  await picker.getByLabel('Title').fill('Synthetic target');
  await picker.getByRole('button', { name: /Synthetic target/ }).click();
  await expect(body(page)).toHaveValue(/^See \[Synthetic target\]\(omn:[0-9a-f-]{36} "Synthetic target"\)$/);
  // No save was asked for.
  await expect(state(page)).toHaveText('Saved');
  const source = page.url();
  await preview(page);
  await expect(page.locator('app-markdown').getByRole('link', { name: 'Synthetic target' })).toBeVisible();
  await expectNoViolations(page, 'a note in preview');

  await page.goto(target);
  await expect(page.locator('app-record-links')).toContainText('Synthetic source');
  await title(page).fill('Synthetic renamed');
  await expect(state(page)).toHaveText('Saved');

  await page.goto(source);
  await preview(page);
  await page.locator('app-markdown').getByRole('link', { name: 'Synthetic renamed' }).click();
  await expect(page).toHaveURL(target);
  await expect(body(page)).toHaveValue('The linked note.');
  await expectNoViolations(page, 'a note being written');
  expect(problems).toEqual([]);
});

test('makes a note from the picker when nothing matches', async ({ page }) => {
  await newNote(page, 'Synthetic maker', 'Start ');
  await page.getByRole('button', { name: 'Link to a record' }).click();
  const picker = page.getByRole('dialog', { name: 'Link to a record' });
  await picker.getByLabel('Title').fill('Synthetic made');
  await picker.getByRole('button', { name: 'Create note “Synthetic made”' }).click();
  await expect(body(page)).toHaveValue(/\[Synthetic made\]\(omn:/);
  await expect(state(page)).toHaveText('Saved');
  await expect(page.locator('app-record-links')).toContainText('Synthetic made');
});

test('loses nothing when two tabs edit one note', async ({ page, context }) => {
  const address = await newNote(page, 'Synthetic shared', 'one\ntwo');
  const other = await context.newPage();
  await other.setViewportSize({ width: 1440, height: 900 });
  await other.goto(address);
  await expect(body(other)).toHaveValue('one\ntwo');

  // The second tab's words have not reached the host when the first tab saves.
  await other.route(commands, (route) => route.abort());
  await body(other).fill('one\ntwo from the second tab');
  await expect(state(other)).toHaveText('Not saved');
  await body(page).fill('one from the first tab\ntwo');
  await expect(state(page)).toHaveText('Saved');

  await expect(state(other)).toHaveText(/changed elsewhere/);
  await other.unroute(commands);
  await expect(other.getByRole('region', { name: 'Saved version' })).toContainText('one from the first tab');
  await expect(other.getByRole('region', { name: 'Your version' })).toContainText('two from the second tab');
  await expectNoViolations(other, 'a collision');

  await other.getByRole('button', { name: 'Keep mine' }).click();
  await expect(state(other)).toHaveText('Saved');
  await expect(body(other)).toHaveValue('one\ntwo from the second tab');
  // The first tab has nothing unsaved, so it simply shows the new text.
  await expect(body(page)).toHaveValue('one\ntwo from the second tab');

  // And the version that was replaced can be read and brought back.
  await other.getByRole('button', { name: 'Show history' }).click();
  await other
    .getByRole('button', { name: /^Compare the version/ })
    .first()
    .click();
  await expect(other.locator('app-note-history app-compare')).toContainText('one from the first tab');
  await expectNoViolations(other, 'history');
  await other.getByRole('button', { name: 'Restore this version' }).click();
  await expect(body(other)).toHaveValue('one from the first tab\ntwo');
  await other.close();
});

test('keeps text through an outage and sends it only when asked', async ({ page }) => {
  const address = await newNote(page, 'Synthetic outage', 'before');
  await page.route(commands, (route) => route.abort());
  await body(page).fill('written during the outage');
  await expect(state(page)).toHaveText('Not saved');
  await expectNoViolations(page, 'a note that was not saved');

  // Leaving and coming back loses nothing, and the library says it is unsaved.
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('region', { name: 'Unsaved notes' }).getByRole('link', { name: 'Synthetic outage' }).click();
  await expect(body(page)).toHaveValue('written during the outage');

  await page.unroute(commands);
  await body(page).press('End');
  await body(page).pressSequentially(', and after it');
  // Nothing is sent by itself.
  await page.waitForTimeout(3000);
  await expect(state(page)).toHaveText('Not saved');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(state(page)).toHaveText('Saved');
  await page.goto(address);
  await expect(body(page)).toHaveValue('written during the outage, and after it');
});

test('keeps drafts through a reload when the owner turns that on', async ({ page }) => {
  await page.goto('/more/security');
  await page.getByRole('checkbox', { name: 'Keep drafts on this computer' }).check();
  const address = await newNote(page, 'Synthetic draft', 'saved text');
  await page.route(commands, (route) => route.abort());
  await body(page).fill('only in this browser');
  await expect(state(page)).toHaveText('Not saved');
  // Written shortly after typing stops.
  await page.waitForTimeout(1500);

  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect(body(page)).toHaveValue('only in this browser');
  const stored = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open('omnethry-drafts');
        open.onsuccess = () => {
          const all = open.result.transaction('drafts').objectStore('drafts').getAll();
          all.onsuccess = () =>
            resolve((all.result as { data: ArrayBuffer }[]).map((item) => new TextDecoder().decode(item.data)).join());
        };
      }),
  );
  expect(stored).not.toContain('only in this browser');

  await page.unroute(commands);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(state(page)).toHaveText('Saved');
  await page.goto(address);
  await expect(body(page)).toHaveValue('only in this browser');
});

test('never carries one note’s text into another', async ({ page }) => {
  const second = await newNote(page, 'Synthetic second', 'the second note');
  await newNote(page, 'Synthetic first', 'first ');
  await page.getByRole('button', { name: 'Link to a record' }).click();
  const picker = page.getByRole('dialog', { name: 'Link to a record' });
  await picker.getByLabel('Title').fill('Synthetic second');
  await picker.getByRole('button', { name: /Synthetic second/ }).click();
  await expect(state(page)).toHaveText('Saved');
  await preview(page);
  await page.locator('app-markdown').getByRole('link', { name: 'Synthetic second' }).click();
  await expect(page).toHaveURL(second);

  // The second note holds unsaved text, so it is still in memory when it is returned to.
  await page.route(commands, (route) => route.abort());
  await body(page).fill('unsaved in the second');
  await expect(state(page)).toHaveText('Not saved');
  await page.goBack();
  await expect(title(page)).toHaveValue('Synthetic first');
  await page.goForward();
  await expect(title(page)).toHaveValue('Synthetic second');
  await expect(body(page)).toHaveValue('unsaved in the second');
  await page.unroute(commands);
});

test('discards a draft opened out of reach without emptying the note', async ({ page }) => {
  await page.goto('/more/security');
  await page.getByRole('checkbox', { name: 'Keep drafts on this computer' }).check();
  const address = await newNote(page, 'Synthetic kept', 'the saved text');
  const record = `**/api/v1/records/${address.split('/').at(-1)}`;
  await page.route(commands, (route) => route.abort());
  await body(page).fill('never saved');
  await expect(state(page)).toHaveText('Not saved');
  await page.waitForTimeout(1500);

  await page.route(record, (route) => route.abort());
  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect(body(page)).toHaveValue('never saved');
  await page.unroute(record);
  await page.unroute(commands);

  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard changes' }).click();
  await expect(body(page)).toHaveValue('the saved text');
});

test('says when a linked record is in the trash, and blocks saving there', async ({ page }) => {
  await page.goto('/library');
  await row(page, 'Synthetic renamed').getByRole('link').click();
  await detail(page).getByRole('button', { name: 'Move to trash' }).click();
  await expect(row(page, 'Synthetic renamed')).toHaveCount(0);

  await row(page, 'Synthetic source').getByRole('link').click();
  await expect(detail(page).locator('app-record-links')).toContainText('Synthetic renamed (in trash)');
  await detail(page).getByRole('link', { name: 'Open note' }).click();
  await preview(page);
  await expect(page.locator('app-markdown')).toContainText('(in trash)');

  await page
    .locator('app-record-links')
    .getByRole('link', { name: /Synthetic renamed/ })
    .click();
  await expect(page.getByText('This note is in the trash. Restore it to save your text.')).toBeVisible();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(body(page)).toHaveValue('The linked note.');
});

test('tags records, looks through a lens and refuses a loop', async ({ page }) => {
  await page.goto('/library');
  await row(page, 'Synthetic source').getByRole('checkbox').check();
  await row(page, 'Synthetic maker').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Add tag' }).click();
  await page.getByRole('dialog').getByLabel('Tag', { exact: true }).fill('work/synthetic');
  await page.getByRole('dialog').getByRole('button', { name: 'Preview' }).click();
  await page
    .getByRole('dialog', { name: /Add “work\/synthetic” to 2 items\?/ })
    .getByRole('button', { name: 'Apply' })
    .click();
  await expect(page.locator('app-undo-bar').getByRole('status')).toHaveText('2 items changed.');

  await page.getByLabel('Lens', { exact: true }).selectOption('work');
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText('Showing Work only')).toBeVisible();
  await expectNoViolations(page, 'the library through a lens');

  // A note made through a lens gets its tag, so it does not vanish.
  await newNote(page, 'Synthetic lensed', 'x');
  await expect(page.locator('app-record-tags')).toContainText('work');
  await page.getByLabel('Lens', { exact: true }).selectOption('');

  await page.goto('/library');
  await row(page, 'Synthetic source').getByRole('link').click();
  const links = detail(page).locator('app-record-links');
  await links.getByLabel('Relation').selectOption('part-of');
  await links.getByRole('button', { name: 'Add link' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Synthetic maker/ })
    .click();
  await expect(links).toContainText('Part of');
  await row(page, 'Synthetic maker').getByRole('link').click();
  await expect(links).toContainText('Has part');
  await links.getByLabel('Relation').selectOption('part-of');
  await links.getByRole('button', { name: 'Add link' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Synthetic source/ })
    .click();
  await expect(links.getByRole('alert')).toContainText('That would make a loop');

  await page.goto('/more/tags');
  await page.getByRole('button', { name: 'Rename or move work/synthetic' }).click();
  await page.getByLabel('New name').fill('work/renamed');
  await page.getByLabel('New name').press('Enter');
  await expect(page.getByText('work/renamed')).toBeVisible();
  await expectNoViolations(page, 'tags and lenses');
});

test('keeps a title being typed when the record changes elsewhere', async ({ page, context }) => {
  await page.goto('/library');
  await row(page, 'Synthetic lensed').getByRole('link').click();
  await detail(page).getByLabel('Title').fill('Typed here');

  const other = await context.newPage();
  await other.setViewportSize({ width: 1440, height: 900 });
  await other.goto(page.url());
  await detail(other).getByLabel('Title').fill('Renamed elsewhere');
  await detail(other).getByRole('button', { name: 'Save title' }).click();
  await expect(row(page, 'Renamed elsewhere')).toBeVisible();

  await expect(detail(page).getByLabel('Title')).toHaveValue('Typed here');
  await detail(page).getByRole('button', { name: 'Save title' }).click();
  await expect(detail(page).getByRole('alert')).toContainText('changed elsewhere');
  await detail(page).getByRole('button', { name: 'Save title' }).click();
  await expect(row(page, 'Typed here')).toBeVisible();
  await other.close();
});

test('fits a narrow right-to-left window', async ({ page }) => {
  await page.goto('/library?dir=rtl');
  await row(page, 'Synthetic source').getByRole('link').click();
  await detail(page).getByRole('link', { name: 'Open note' }).click();
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(body(page)).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expectNoViolations(page, 'a narrow note');
});
