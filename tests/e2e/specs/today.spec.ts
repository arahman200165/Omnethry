import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, owner, password, watchConsole } from '../owner.ts';

test.describe.configure({ mode: 'serial' });

const today = (page: Page) => page.locator('app-today-page');
const section = (page: Page, name: string | RegExp) => today(page).getByRole('region', { name });
const commitments = (page: Page) => section(page, 'Commitments').getByRole('listitem');
const outcome = (page: Page) => page.locator('app-undo-bar').getByRole('status');
const day = (page: Page) => today(page).getByLabel('Date', { exact: true });

/** Where screenshots go when someone wants to look. Unset, none are taken. */
async function look(page: Page, name: string): Promise<void> {
  const folder = process.env['SCREENSHOTS'];
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}

function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/** The owner's own date, which the page has once the host has answered. */
async function ownDate(page: Page): Promise<string> {
  await expect(day(page)).not.toHaveValue('');
  return day(page).inputValue();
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

async function newTask(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
}

/** Opens the actions of a record from its row and returns the menu. */
async function actions(page: Page, title: string) {
  await page
    .getByRole('button', { name: `Actions for ${title}` })
    .first()
    .click();
  const menu = page.getByRole('dialog', { name: title });
  await expect(menu).toBeVisible();
  return menu;
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('counts the hours set for each day as available time', async ({ page }) => {
  const problems = watchConsole(page);
  await unlocked(page, '/today');
  await today(page).getByRole('link', { name: 'Set working hours' }).first().click();

  const hours = page.locator('app-working-hours');
  for (const name of ['Saturday', 'Sunday']) await hours.getByRole('group', { name }).getByRole('checkbox').check();
  await hours.getByLabel('Buffer to keep free, in minutes').fill('30');
  await hours.getByRole('button', { name: 'Save hours' }).click();
  await expect(outcome(page)).toHaveText('Working hours saved');
  await expectNoViolations(page, 'preferences with working hours');
  await look(page, 'today-hours');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }).click();
  await expect(section(page, 'Planned')).toContainText('available');
  await expect(today(page).getByRole('link', { name: 'Set working hours' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('commits to three tasks and asks which makes way for a fourth', async ({ page }) => {
  const problems = watchConsole(page);
  await unlocked(page, '/library/tasks');
  const titles = ['Synthetic valve check', 'Synthetic filter swap', 'Synthetic pump test', 'Synthetic seal order'];
  for (const title of titles) await newTask(page, title);

  for (const title of titles.slice(0, 3)) {
    const menu = await actions(page, title);
    await menu.getByRole('button', { name: 'Commit to it today' }).click();
    await expect(menu).toHaveCount(0);
  }
  const menu = await actions(page, titles[3]!);
  await expectNoViolations(page, 'the action menu');
  await menu.getByRole('button', { name: 'Commit to it today' }).click();
  await expect(menu).toContainText('Which one makes way?');
  await menu.getByRole('button', { name: `Replace ${titles[0]}` }).click();
  await expect(menu).toHaveCount(0);

  await page.goto('/today');
  await expect(commitments(page)).toHaveCount(3);
  await expect(section(page, 'Commitments')).toContainText(titles[3]!);
  await expect(section(page, 'Commitments')).not.toContainText(titles[0]!);

  // A finished commitment keeps its place.
  await today(page)
    .getByRole('button', { name: `Complete ${titles[1]}` })
    .click();
  await expect(today(page).getByRole('button', { name: `Reopen ${titles[1]}` })).toBeVisible();
  await expect(commitments(page)).toHaveCount(3);
  await expect(section(page, 'Commitments')).toContainText(titles[1]!);
  await look(page, 'today-commitments');
  await expectNoViolations(page, 'today');
  expect(problems).toEqual([]);
});

test('shows a due reminder without asking for notifications, and lets it be snoozed', async ({ page }) => {
  const problems = watchConsole(page);
  await unlocked(page, '/today');
  const date = await ownDate(page);
  await page.goto('/library/tasks');
  await newTask(page, 'Synthetic permit renewal');

  // Due tomorrow, to be reminded when it is; then the date turns out to have been yesterday.
  let menu = await actions(page, 'Synthetic permit renewal');
  await menu.getByRole('button', { name: 'Set due date' }).click();
  await menu.getByLabel('Due').fill(addDays(date, 1));
  await menu.getByLabel('Time', { exact: true }).fill('12:00');
  await expect(menu.getByLabel('Time zone')).toBeVisible();
  await menu.getByRole('button', { name: 'Close' }).click();

  menu = await actions(page, 'Synthetic permit renewal');
  await menu.getByRole('button', { name: 'Add a reminder' }).click();
  await menu.getByLabel('Remind me').selectOption({ label: 'When it is due' });
  await menu.getByRole('button', { name: 'Add reminder' }).click();
  await expect(menu).toHaveCount(0);

  menu = await actions(page, 'Synthetic permit renewal');
  await menu.getByRole('button', { name: 'Set due date' }).click();
  await menu.getByLabel('Due').fill(addDays(date, -1));
  await menu.getByRole('button', { name: 'Close' }).click();

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toContainText('1 reminder waiting');
  await nav.getByRole('link', { name: /Today/ }).click();
  const queue = section(page, 'Reminders');
  await expect(queue).toContainText('Synthetic permit renewal');
  await expect(section(page, /Past due/)).toContainText('Synthetic permit renewal');
  expect(await page.evaluate(() => Notification.permission)).not.toBe('granted');
  await look(page, 'today-due');
  await expectNoViolations(page, 'today with a reminder waiting');

  await queue.getByRole('button', { name: 'Snooze' }).click();
  await queue.getByRole('button', { name: 'For an hour' }).click();
  await expect(section(page, 'Reminders')).toHaveCount(0);
  await expect(nav).not.toContainText('reminder waiting');
  await expect(section(page, 'Your day')).toBeVisible();
  expect(problems).toEqual([]);
});

test('adds a reminder for something new, and refuses a time already past', async ({ page }) => {
  await unlocked(page, '/today');
  const date = await ownDate(page);
  await page.getByRole('button', { name: 'Add or plan' }).click();
  await page.getByRole('dialog', { name: 'Add or plan' }).getByRole('button', { name: 'Reminder' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reminder' });
  await dialog.getByLabel('Remind me to').fill('Synthetic call back');
  await dialog.getByLabel('Date').fill(addDays(date, -1));
  await dialog.getByLabel('Time').fill('08:00');
  await dialog.getByRole('button', { name: 'Add reminder' }).click();
  await expect(outcome(page)).toHaveText('Choose a time still to come.');

  await dialog.getByLabel('Date').fill(addDays(date, 2));
  await dialog.getByRole('button', { name: 'Add reminder' }).click();
  await expect(dialog).toHaveCount(0);
  const detail = page.locator('app-record-detail');
  await expect(detail.getByRole('list', { name: 'Reminders' }).getByRole('listitem')).toHaveCount(1);
  await look(page, 'today-reminder');
});

test('shows a day that has passed without letting it change, and right to left', async ({ page }) => {
  await unlocked(page, '/today');
  const date = await ownDate(page);
  await today(page).getByRole('button', { name: 'Previous day' }).click();
  await expect(day(page)).toHaveValue(addDays(date, -1));
  await expect(today(page)).toContainText('Nothing was committed to that day.');
  await expect(today(page).getByRole('button', { name: /^(Pin|Unpin|Complete) / })).toHaveCount(0);

  await page.goto('/today?dir=rtl');
  await expect(commitments(page)).toHaveCount(3);
  await look(page, 'today-rtl');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/today');
  await expect(commitments(page)).toHaveCount(3);
  await look(page, 'today-narrow');
});
