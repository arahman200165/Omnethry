import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import {
  expectNoViolations,
  heading,
  todayHeading,
  hostCode,
  owner,
  password,
  recoveryCodesFile,
  signedIn,
  watchConsole,
} from '../owner.ts';

test('a fresh host is claimed, keeps its place, and finishes setup', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/');
  await expect(heading(page)).toHaveText('Claim this host');
  await expect(page).toHaveTitle('Set up Omnethry · Omnethry');
  await expectNoViolations(page, 'claim');

  // Nothing is filled in: each field says so, and the first one takes focus.
  await page.getByRole('button', { name: 'Claim host' }).click();
  await expect(page.getByRole('alert')).toHaveText('Check the highlighted fields.');
  await expect(page.getByLabel('Setup code')).toBeFocused();

  await page.getByLabel('Setup code').fill('AAAA-AAAA-AAAA');
  await page.getByLabel('Username').fill(owner.name);
  await password(page).fill(owner.password);
  await page.getByLabel('Confirm password').fill(owner.password);
  await page.getByRole('button', { name: 'Claim host' }).click();
  await expect(page.getByRole('alert')).toContainText('That code is not valid');

  await page.getByLabel('Setup code').fill(hostCode('setup-code'));
  await page.getByRole('button', { name: 'Claim host' }).click();
  await expect(heading(page)).toHaveText('Save your recovery codes');
  await expect(heading(page)).toBeFocused();

  // Closing the browser here loses nothing.
  await page.reload();
  await expect(heading(page)).toHaveText('Save your recovery codes');
  await page.getByRole('button', { name: 'Generate codes' }).click();
  const list = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
  await expect(list).toHaveCount(10);
  const codes = (await list.allTextContents()).map((code) => code.trim());
  writeFileSync(recoveryCodesFile, JSON.stringify(codes));
  await expectNoViolations(page, 'recovery codes');

  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(heading(page)).toHaveText('Choose your preferences');
  await page.getByLabel('Region format').selectOption('en-GB');
  await page.getByLabel('Time zone').selectOption('Europe/London');
  await page.getByLabel('Currency').selectOption('GBP');
  await expect(page.getByText('£1,234.50')).toBeVisible();
  await expectNoViolations(page, 'preferences step');
  await page.getByRole('button', { name: 'Finish setup' }).click();

  await expect(heading(page)).toHaveText(todayHeading);
  await expect(page.getByText('No backup yet.')).toBeVisible();
  await page.goto('/more/preferences');
  await expect(page.getByLabel('Time zone')).toHaveValue('Europe/London');
  await expect(page.getByLabel('Currency')).toHaveValue('GBP');
  expect(problems).toEqual([]);

  await page.context().storageState({ path: signedIn });
});
