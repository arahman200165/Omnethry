import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations, owner, password, watchConsole } from '../owner.ts';

// Later tests use what earlier ones made.
test.describe.configure({ mode: 'serial' });

const detail = (page: Page) => page.locator('app-record-detail');
const outcome = (page: Page) => page.locator('app-undo-bar').getByRole('status');
const undo = (page: Page) => page.locator('app-undo-bar').getByRole('button', { name: 'Undo' });
const rows = (page: Page) => page.locator('app-tasks-page ul.tasks > li');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const column = (page: Page, name: string) => page.locator('app-task-board').getByRole('region', { name });
const card = (page: Page, name: string, title: string) => column(page, name).locator('li').filter({ hasText: title });
const members = (page: Page) => page.locator('app-project-page ul.members > li');
const state = (page: Page) => detail(page).locator('app-task-panel .status .badge');
const projectStatus = (page: Page) => page.locator('app-project-page').getByRole('combobox', { name: 'Status' });

/** Where screenshots go when someone wants to look. Unset, none are taken. */
async function look(page: Page, name: string): Promise<void> {
  const folder = process.env['SCREENSHOTS'];
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}

async function newTask(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
}

async function newProject(page: Page, title: string): Promise<void> {
  await page.goto('/library/projects');
  await page.getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('Outcome').fill('Synthetic outcome');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/library\/projects\/[0-9a-f-]{36}$/);
  await expect(page.locator('app-project-page h2')).toHaveText(title);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('takes a task through every state, with corrections recorded', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/library/tasks');
  // An earlier spec may leave the session locked.
  const unlock = page.getByRole('button', { name: 'Unlock' });
  await expect(unlock.or(page.getByRole('button', { name: 'New task' }))).toBeVisible();
  if (await unlock.isVisible()) {
    await password(page).fill(owner.password);
    await unlock.click();
  }
  await newTask(page, 'Synthetic gasket order');
  await expect(state(page)).toHaveText('Open');

  await detail(page).getByLabel('Priority').selectOption('2');
  await expect(outcome(page)).toHaveText('Saved');
  await detail(page).getByRole('button', { name: '1 h', exact: true }).click();
  await detail(page).getByLabel('Planned date').fill('2027-02-03');
  await expect(row(page, 'Synthetic gasket order')).toContainText('P2');
  await expect(row(page, 'Synthetic gasket order')).toContainText('1 h');

  // Waiting needs a reason, and leaving it clears the reason.
  await detail(page).getByRole('button', { name: 'Waiting for something' }).click();
  const why = page.getByRole('dialog', { name: 'Waiting for something' });
  await why.getByRole('button', { name: 'Save' }).click();
  await expect(why.getByRole('alert')).toHaveText('This is required.');
  await expectNoViolations(page, 'the waiting reason');
  await why.getByLabel('What are you waiting for?').fill('A synthetic quotation');
  await why.getByRole('button', { name: 'Save' }).click();
  await expect(state(page)).toHaveText('Waiting');
  await expect(row(page, 'Synthetic gasket order')).toContainText('Waiting for: A synthetic quotation');
  await look(page, 'tasks-waiting');
  await detail(page).getByRole('button', { name: 'Start' }).click();
  await expect(state(page)).toHaveText('Doing');
  await expect(row(page, 'Synthetic gasket order')).not.toContainText('quotation');

  await undo(page).click();
  await expect(state(page)).toHaveText('Waiting');
  await expect(detail(page).locator('app-task-panel .status')).toContainText('A synthetic quotation');

  // Completing with something unchecked asks first.
  const item = detail(page).getByPlaceholder('Add an item');
  await item.fill('Measure the frame');
  await item.press('Enter');
  await expect(detail(page).getByText('0 of 1 checked')).toBeVisible();
  await detail(page).getByRole('button', { name: 'Complete', exact: true }).click();
  const unfinished = page.getByRole('dialog', { name: 'Complete with unchecked items?' });
  await unfinished.getByRole('button', { name: 'Cancel' }).click();
  await expect(state(page)).toHaveText('Waiting');
  await detail(page).getByRole('button', { name: 'Complete', exact: true }).click();
  await unfinished.getByRole('button', { name: 'Complete anyway' }).click();
  await expect(state(page)).toHaveText('Done');
  await expect(row(page, 'Synthetic gasket order')).toHaveCount(0);

  // A finished task changes only by being reopened.
  await expect(detail(page).getByRole('button', { name: 'Start' })).toHaveCount(0);
  await detail(page).getByRole('button', { name: 'Reopen' }).click();
  await expect(state(page)).toHaveText('Open');
  await detail(page).getByRole('button', { name: 'Cancel task' }).click();
  await expect(state(page)).toHaveText('Cancelled');
  await undo(page).click();
  await expect(state(page)).toHaveText('Open');
  await expect(row(page, 'Synthetic gasket order')).toBeVisible();

  await detail(page).getByRole('checkbox', { name: 'Done: Measure the frame' }).check();
  await expect(detail(page).getByText('1 of 1 checked')).toBeVisible();
  await expect(detail(page).locator('app-record-history')).toBeVisible();
  await look(page, 'task-detail');
  await expectNoViolations(page, 'a task with its details');
  expect(problems).toEqual([]);
});

test('keeps a description, and adds a linked action', async ({ page }) => {
  await page.goto('/library/tasks');
  await row(page, 'Synthetic gasket order').getByRole('link').click();
  await detail(page).getByRole('link', { name: 'Open description' }).click();
  await page.getByLabel('Description, in Markdown').fill('Ring the **synthetic** glazier.');
  await page.getByLabel('Description, in Markdown').press('Control+Enter');
  await expect(page.locator('app-note-page .state')).toHaveText('Saved');
  await look(page, 'task-description');
  await expectNoViolations(page, 'a description');
  await page.getByRole('link', { name: 'Back' }).click();

  await expect(page).toHaveURL(/\/library\/tasks/);
  await row(page, 'Synthetic gasket order').getByRole('link').click();
  await expect(detail(page).locator('app-markdown strong')).toHaveText('synthetic');
  await detail(page).getByRole('button', { name: 'Add a linked action' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a linked action' });
  await dialog.getByLabel('Title').fill('Synthetic follow up');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(detail(page).getByLabel('Title', { exact: true })).toHaveValue('Synthetic follow up');
  await expect(detail(page).locator('app-record-links')).toContainText('Synthetic gasket order');
});

test('moves tasks on the board by dragging and by the keyboard', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/library/tasks');
  await page.getByRole('button', { name: 'Board' }).click();
  await expect(card(page, 'Open', 'Synthetic follow up')).toBeVisible();
  await look(page, 'board');
  await expectNoViolations(page, 'the board');

  await card(page, 'Open', 'Synthetic follow up').getByRole('combobox').selectOption('doing');
  await expect(card(page, 'Doing', 'Synthetic follow up')).toBeVisible();

  const from = (await card(page, 'Doing', 'Synthetic follow up').boundingBox())!;
  const to = (await column(page, 'Done').locator('ul').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 20 });
  await page.mouse.up();
  await expect(card(page, 'Done', 'Synthetic follow up')).toBeVisible();
  await expect(outcome(page)).toHaveText('Now Done');

  // Dragging a finished task back is a correction.
  await card(page, 'Done', 'Synthetic follow up').getByRole('combobox').selectOption('open');
  await expect(card(page, 'Open', 'Synthetic follow up')).toBeVisible();
  await page.getByRole('button', { name: 'List' }).click();
  await expect(row(page, 'Synthetic follow up')).toBeVisible();
  expect(problems).toEqual([]);
});

test('gathers work into a project, keeps its order and ends it deliberately', async ({ page }) => {
  const problems = watchConsole(page);
  await newProject(page, 'Synthetic later');
  await newProject(page, 'Synthetic window');
  await newTask(page, 'Synthetic measure');
  await expect(members(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Add something that exists' }).click();
  const picker = page.getByRole('dialog', { name: /record/i });
  await picker.getByRole('textbox').fill('gasket order');
  await picker.getByRole('button', { name: /Synthetic gasket order/ }).click();
  await expect(members(page)).toHaveCount(2);
  await expect(members(page).first()).toContainText('Synthetic measure');

  await page.getByRole('button', { name: 'Move Synthetic gasket order up' }).click();
  await expect(members(page).first()).toContainText('Synthetic gasket order');
  await look(page, 'project');
  await expectNoViolations(page, 'a project');

  await projectStatus(page).selectOption('onHold');
  await expect(outcome(page)).toHaveText('Saved');
  await page.goto('/library/tasks');
  await expect(row(page, 'Synthetic follow up')).toBeVisible();
  await expect(row(page, 'Synthetic measure')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Show projects on hold' }).check();
  await expect(row(page, 'Synthetic measure')).toContainText('Synthetic window');

  await page.goto('/library/projects');
  await look(page, 'projects');
  await page
    .getByRole('main')
    .getByRole('link', { name: /Synthetic window/ })
    .click();
  await projectStatus(page).selectOption('completed');
  const ending = page.getByRole('dialog', { name: 'What should happen to its open tasks?' });
  await expectNoViolations(page, 'ending a project');
  await look(page, 'project-ending');
  await ending.getByRole('button', { name: 'Cancel' }).click();
  await expect(projectStatus(page)).toHaveValue('onHold');

  await projectStatus(page).selectOption('completed');
  await ending.getByRole('radio', { name: 'Move them to another project' }).check();
  await ending.getByLabel('Move to').selectOption({ label: 'Synthetic later' });
  await ending.getByRole('button', { name: 'Continue' }).click();
  await expect(projectStatus(page)).toHaveValue('completed');
  await expect(members(page)).toHaveCount(0);

  await page.goto('/library/projects');
  await expect(page.getByRole('main').getByRole('link', { name: /Synthetic window/ })).toHaveCount(0);
  await page
    .getByRole('main')
    .getByRole('link', { name: /Synthetic later/ })
    .click();
  await expect(members(page)).toHaveCount(2);

  // Putting a project away asks the same.
  await page.getByRole('link', { name: 'Details' }).click();
  await detail(page).getByRole('button', { name: 'Archive', exact: true }).click();
  await ending.getByRole('radio', { name: 'Keep them, without a project' }).check();
  await ending.getByRole('button', { name: 'Continue' }).click();
  await expect(detail(page).getByText('Archived', { exact: true })).toBeVisible();
  expect(problems.filter((problem) => !problem.includes('409'))).toEqual([]);
});

test('changes several tasks at once, and takes it back', async ({ page }) => {
  await newProject(page, 'Synthetic bulk');
  await page.goto('/library/tasks');
  await expect(row(page, 'Synthetic measure')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Select all shown' }).check();
  await page.getByRole('button', { name: 'Priority', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /^Change the priority of \d+ tasks\?$/ });
  await expect(preview).toContainText('Synthetic measure');
  await preview.getByLabel('Priority').selectOption('1');
  await expectNoViolations(page, 'a bulk preview');
  await preview.getByRole('button', { name: 'Apply' }).click();
  await expect(outcome(page)).toContainText('changed');
  await expect(row(page, 'Synthetic measure')).toContainText('P1');
  await undo(page).click();
  await expect(row(page, 'Synthetic measure')).not.toContainText('P1');

  await page.getByRole('checkbox', { name: 'Select Synthetic measure' }).check();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const move = page.getByRole('dialog', { name: /^Move 1 item/ });
  await move.getByLabel('Project').selectOption({ label: 'Synthetic bulk' });
  await move.getByRole('button', { name: 'Apply' }).click();
  await expect(row(page, 'Synthetic measure')).toContainText('Synthetic bulk');
  await undo(page).click();
  await expect(row(page, 'Synthetic measure')).not.toContainText('Synthetic bulk');
});

test('captures into a project with a due date, and search finds it by them', async ({ page }) => {
  await page.goto('/inbox');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  const composer = page.getByRole('dialog', { name: 'New capture' });
  await composer.getByLabel('Text or link').fill('Synthetic putty');
  await composer.getByLabel('Project (optional)').selectOption({ label: 'Synthetic bulk' });
  await composer.getByLabel('Due date (optional)').fill('2027-03-04');
  await look(page, 'composer');
  await expectNoViolations(page, 'the composer with a project');
  await composer.getByRole('button', { name: 'Save' }).click();
  await expect(outcome(page)).toHaveText('Saved to your Inbox');

  await page.locator('ul.records > li').filter({ hasText: 'Synthetic putty' }).getByRole('link').click();
  await expect(detail(page).getByLabel('Due date')).toHaveValue('2027-03-04');
  await expect(detail(page).getByLabel('Project')).toContainText('Synthetic bulk');
  await detail(page).getByRole('button', { name: 'Make task' }).click();
  await expect(state(page)).toHaveText('Open');
  await expect(detail(page).getByLabel('Due date')).toHaveValue('2027-03-04');

  await page.goto('/library/search');
  await page.getByText('Filters and layout').click();
  await page.getByLabel('Add a filter').selectOption('project');
  await page.getByRole('checkbox', { name: 'Synthetic bulk' }).check();
  await page.getByLabel('Sort by').selectOption('due');
  await page.getByRole('checkbox', { name: 'Due date' }).check();
  const results = page.locator('app-search-page ul.results > li');
  await expect(results).toHaveCount(1);
  await expect(results.first()).toContainText('Synthetic putty');
  await expect(results.first()).toContainText('Due');
  await page.getByLabel('Group by').selectOption('project');
  await expect(page.getByRole('heading', { name: 'Synthetic bulk' })).toBeVisible();
  await look(page, 'search-project');
  await expectNoViolations(page, 'search by project');
});

test('reads from right to left and fits a narrow window', async ({ page }) => {
  await page.goto('/library/tasks?dir=rtl');
  await expect(row(page, 'Synthetic measure')).toBeVisible();
  await look(page, 'tasks-rtl');
  await row(page, 'Synthetic measure').getByRole('link').click();
  await expect(state(page)).toBeVisible();
  await look(page, 'task-detail-rtl');
  await page.getByRole('button', { name: 'Board' }).click();
  await expect(card(page, 'Open', 'Synthetic measure')).toBeVisible();
  await look(page, 'board-rtl');

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/library/tasks');
  await expect(row(page, 'Synthetic measure')).toBeVisible();
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await look(page, 'tasks-narrow');
  await row(page, 'Synthetic measure').getByRole('link').click();
  await expect(page.getByRole('dialog', { name: 'Details' }).locator('app-task-panel')).toBeVisible();
  await look(page, 'task-drawer');
  await expectNoViolations(page, 'a task in the drawer');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Board' }).click();
  await expect(card(page, 'Open', 'Synthetic measure')).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test('offers every move between states, and each can be taken back', async ({ page }) => {
  await page.goto('/library/tasks');
  await newTask(page, 'Synthetic states');
  const status = detail(page).locator('app-task-panel .status');
  const actions = detail(page).getByRole('group', { name: 'Status' });
  const why = page.getByRole('dialog', { name: 'Waiting for something' });

  async function make(button: string, reason: string): Promise<void> {
    await actions.getByRole('button', { name: button, exact: true }).click();
    if (button !== 'Waiting for something' && button !== 'Change reason') return;
    await why.getByLabel('What are you waiting for?').fill(reason);
    await why.getByRole('button', { name: 'Save' }).click();
  }

  // How each state is reached from a new task, what it offers, and where each offer leads.
  const states = [
    {
      name: 'Open',
      reach: [],
      offers: ['Complete', 'Start', 'Waiting for something', 'Cancel task'],
      leads: ['Done', 'Doing', 'Waiting', 'Cancelled'],
    },
    {
      name: 'Doing',
      reach: ['Start'],
      offers: ['Complete', 'Back to open', 'Waiting for something', 'Cancel task'],
      leads: ['Done', 'Open', 'Waiting', 'Cancelled'],
    },
    {
      name: 'Waiting',
      reach: ['Waiting for something'],
      offers: ['Complete', 'Start', 'Back to open', 'Change reason', 'Cancel task'],
      leads: ['Done', 'Doing', 'Open', 'Waiting', 'Cancelled'],
    },
    { name: 'Done', reach: ['Complete'], offers: ['Reopen'], leads: ['Open'] },
    { name: 'Cancelled', reach: ['Cancel task'], offers: ['Reopen'], leads: ['Open'] },
  ];

  /** The state shown, with its reason while it waits and no reason otherwise. */
  async function expectState(name: string, reason: string): Promise<void> {
    await expect(state(page)).toHaveText(name);
    if (name === 'Waiting') await expect(status).toContainText(reason);
    else await expect(status).not.toContainText('synthetic reply');
  }

  for (const from of states) {
    // Back to a plain open task first.
    const current = await state(page).innerText();
    if (current === 'Done' || current === 'Cancelled') await make('Reopen', '');
    else if (current !== 'Open') await make('Back to open', '');
    await expect(state(page)).toHaveText('Open');

    for (const step of from.reach) await make(step, 'An earlier synthetic reply');
    await expectState(from.name, 'An earlier synthetic reply');
    await expect(actions.getByRole('button')).toHaveText(from.offers);

    for (const [index, button] of from.offers.entries()) {
      await make(button, 'A later synthetic reply');
      await expectState(from.leads[index]!, 'A later synthetic reply');
      await undo(page).click();
      await expect(outcome(page)).toHaveText('Undone');
      await expectState(from.name, 'An earlier synthetic reply');
    }
  }
});
