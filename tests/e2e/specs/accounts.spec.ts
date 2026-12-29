import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  expectNoViolations,
  heading,
  todayHeading,
  hostCode,
  owner,
  password,
  recoveryCodesFile,
  signIn,
  watchConsole,
} from '../owner.ts';

// These end sessions and change the password, so they run in order and after everything else.
test.describe.configure({ mode: 'serial' });

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const next = 'a recovered synthetic passphrase';
const latest = 'a reset synthetic passphrase';

async function unlock(page: Page, secret = owner.password): Promise<void> {
  await password(page).fill(secret);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

test('a locked screen stays locked through reload and Back', async ({ page }) => {
  const problems = watchConsole(page);
  await signIn(page);
  await nav(page).getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: 'Preferences' }).click();
  await page.getByRole('button', { name: 'Lock', exact: true }).click();

  await expect(heading(page)).toHaveText('Locked');
  await expect(nav(page)).toHaveCount(0);
  await expectNoViolations(page, 'lock');
  await page.goBack();
  await expect(heading(page)).toHaveText('Locked');
  await page.reload();
  await expect(heading(page)).toHaveText('Locked');

  await unlock(page, 'not the passphrase');
  await expect(page.getByText('That password is not correct.')).toBeVisible();
  await unlock(page);
  await expect(heading(page)).toHaveText('More');
  expect(problems).toEqual([]);
});

test('fifteen idle minutes lock every tab', async ({ context, page }) => {
  await page.clock.install();
  await signIn(page);
  await expect(heading(page)).toHaveText(todayHeading);
  const other = await context.newPage();
  await other.goto('/inbox');
  await expect(heading(other)).toHaveText('Inbox');

  await page.clock.fastForward('16:00');

  await expect(heading(page)).toHaveText('Locked');
  await expect(heading(other)).toHaveText('Locked');
});

test('another session can be ended from the security page', async ({ browser, page }) => {
  await signIn(page);
  await expect(heading(page)).toHaveText(todayHeading);
  const elsewhere = await browser.newPage();
  await signIn(elsewhere);
  await expect(heading(elsewhere)).toHaveText(todayHeading);

  await page.goto('/more/security');
  const sessions = page.getByRole('region', { name: 'Signed-in sessions' });
  await expect(sessions.getByText('This session')).toHaveCount(1);
  await expectNoViolations(page, 'security');
  await sessions.getByRole('button', { name: 'Sign out everywhere' }).click();

  await expect(heading(page)).toHaveText('Sign in');
  await elsewhere.reload();
  await expect(heading(elsewhere)).toHaveText('Sign in');
  await elsewhere.close();
});

test('a change from a stale window is refused and nothing is lost', async ({ context, page }) => {
  await signIn(page);
  await expect(heading(page)).toHaveText(todayHeading);
  await page.goto('/more/preferences');
  const stale = await context.newPage();
  await stale.goto('/more/preferences');
  await expect(stale.getByLabel('Currency')).toBeVisible();

  // An edit in progress, made before the other window saves.
  await stale.getByLabel('Currency').selectOption('JPY');
  await page.getByLabel('Currency').selectOption('EUR');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await expect(stale.getByText('changed in another window')).toBeVisible();
  await stale.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(stale.getByText('changed in another window')).toBeVisible();
  await expect(stale.getByLabel('Currency')).toHaveValue('JPY');
  await stale.getByRole('button', { name: 'Load latest' }).click();
  await expect(stale.getByLabel('Currency')).toHaveValue('EUR');
});

test('open windows follow changes made elsewhere', async ({ browser, context, page }) => {
  const problems = watchConsole(page);
  await signIn(page);
  await expect(heading(page)).toHaveText(todayHeading);
  await page.goto('/more/preferences');
  // A second tab of this browser, and a browser with a session of its own.
  const tab = await context.newPage();
  await tab.goto('/more/preferences');
  const elsewhere = await browser.newPage();
  await signIn(elsewhere);
  await expect(heading(elsewhere)).toHaveText(todayHeading);
  await elsewhere.goto('/more/preferences');

  await elsewhere.getByLabel('Currency').selectOption('GBP');
  await elsewhere.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel('Currency')).toHaveValue('GBP');
  await expect(tab.getByLabel('Currency')).toHaveValue('GBP');

  // Closing the tab that holds the connection hands it to another.
  await page.close();
  await elsewhere.getByLabel('Currency').selectOption('CHF');
  await elsewhere.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(tab.getByLabel('Currency')).toHaveValue('CHF');

  await tab.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(heading(tab)).toHaveText('Locked');
  const second = await context.newPage();
  await second.goto('/today');
  await expect(heading(second)).toHaveText('Locked');
  await unlock(tab);
  await expect(heading(second)).toHaveText(todayHeading);

  // Signing out everywhere reaches this browser without waiting for the next poll.
  await elsewhere.goto('/more/security');
  await elsewhere.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(heading(elsewhere)).toHaveText('Sign in');
  await expect(heading(tab)).toHaveText('Sign in');
  await expect(heading(second)).toHaveText('Sign in');
  expect(problems).toEqual([]);
  await elsewhere.close();
});

test('the sign-in screen fits a phone, mirrors, and passes checks in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/today?dir=rtl');
    await expect(heading(page)).toHaveText('Sign in');
    await expectNoViolations(page, `sign-in ${colorScheme}`);
  }

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const button = (await page.getByRole('button', { name: 'Sign in' }).boundingBox())!;
  expect(button.height).toBeGreaterThanOrEqual(48);
});

test('a recovery code, then a host reset code, each restore access', async ({ page }) => {
  const [code] = JSON.parse(readFileSync(recoveryCodesFile, 'utf8')) as string[];
  const recover = async (value: string, secret: string) => {
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.getByLabel('Recovery or reset code').fill(value);
    await page.getByLabel('New password', { exact: true }).fill(secret);
    await page.getByLabel('Confirm password').fill(secret);
    await page.getByRole('button', { name: 'Reset password' }).click();
  };
  const leave = async () => {
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(heading(page)).toHaveText('Sign in');
  };

  await page.goto('/today');
  await recover(code, next);
  await expect(heading(page)).toHaveText(todayHeading);
  await leave();

  await signIn(page);
  await expect(page.getByRole('alert')).toContainText('not correct');

  await recover(code, latest);
  await expect(page.getByRole('alert')).toContainText('already been used');
  await page.getByRole('button', { name: 'Back to sign in' }).click();

  await recover(hostCode('reset-code'), latest);
  await expect(heading(page)).toHaveText(todayHeading);
  await leave();
  await signIn(page, latest);
  await expect(heading(page)).toHaveText(todayHeading);
});
