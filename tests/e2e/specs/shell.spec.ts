import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { todayHeading } from '../owner.ts';

const views = [
  '/today',
  '/inbox',
  '/inbox/deferred',
  '/library',
  '/library/archived',
  '/library/trash',
  '/more',
  '/more/preferences',
  '/more/security',
  '/more/devices',
  '/more/review',
  '/more/system',
];

const hostStatus = (page: Page) => page.locator('app-host-indicator').getByRole('status');
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

test('walks the skeleton from browser to database', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));

  await page.goto('/');

  await expect(page).toHaveURL(/\/today$/);
  await expect(hostStatus(page)).toHaveText('Host ready');
  for (const name of ['Inbox', 'Library', 'More', 'Today']) {
    await nav(page).getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name === 'Today' ? todayHeading : name);
  }
  expect(problems).toEqual([]);
});

test('deep links survive a reload and the theme is remembered', async ({ page }) => {
  await page.goto('/more');
  await page.getByRole('radio', { name: 'Light' }).check();
  await page.goto('/more/system');
  await page.reload();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('System');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('shows an unreachable host and recovers on retry', async ({ page }) => {
  await page.route('**/health/ready', (route) => route.abort());
  await page.goto('/today');
  await expect(hostStatus(page)).toHaveText('Host unreachable');

  await page.unroute('**/health/ready');
  await page.getByRole('button', { name: 'Retry' }).click();

  await expect(hostStatus(page)).toHaveText('Host ready');
});

test('inspector is a pane when wide and a dismissible drawer when narrower', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/inbox');
  await expect(page.getByRole('complementary')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show details' })).toHaveCount(0);

  await page.setViewportSize({ width: 1024, height: 768 });
  const opener = page.getByRole('button', { name: 'Show details' });
  await opener.click();
  await expect(page.getByRole('dialog', { name: 'Details' })).toBeVisible();

  await page.keyboard.press('Escape');

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('keyboard reaches the content before the navigation', async ({ page }) => {
  await page.goto('/today');
  await expect(hostStatus(page)).toHaveText('Host ready');

  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('main')).toBeFocused();
});

test('reflows at 320 pixels with the navigation at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const view of views) {
    await page.goto(view);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, view).toBeLessThanOrEqual(0);
  }

  const bar = (await nav(page).boundingBox())!;
  expect(bar.y + bar.height).toBeGreaterThan(600);
  const link = (await nav(page).getByRole('link', { name: 'Today' }).boundingBox())!;
  expect(link.height).toBeGreaterThanOrEqual(48);
});

test('mirrors the layout for right-to-left', async ({ page }) => {
  await page.goto('/today?dir=rtl');
  await nav(page).getByRole('link', { name: 'Library' }).click();

  const rail = (await nav(page).boundingBox())!;
  const main = (await page.getByRole('main').boundingBox())!;
  expect(rail.x).toBeGreaterThan(main.x);
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`no detectable accessibility violations in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    for (const view of views) {
      await page.goto(view);
      await expect(hostStatus(page)).toHaveText('Host ready');
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((violation) => `${view}: ${violation.id}`)).toEqual([]);
    }
  });
}
