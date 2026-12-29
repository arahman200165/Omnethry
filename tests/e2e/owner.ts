import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { hostEnvironment } from './environment.ts';

export const owner = { name: 'synthetic-owner', password: 'synthetic passphrase 1' };
export const signedIn = '.state/signed-in.json';
export const recoveryCodesFile = '.state/recovery-codes.json';

/** Runs a console command of the host that is already running, and returns the code it prints. */
export function hostCode(command: 'setup-code' | 'reset-code'): string {
  const output = execFileSync('dotnet', ['run', '--no-build', '--project', '../../src/Host', '--', command], {
    env: { ...process.env, ...hostEnvironment },
    encoding: 'utf8',
  });
  const code = /(?:Setup|Reset) code: (\S+)/.exec(output)?.[1];
  if (!code) throw new Error(`${command} printed no code.`);
  return code;
}

export const heading = (page: Page) => page.getByRole('heading', { level: 1 });
/** Today is headed by the day it shows, such as "Tuesday 29 Dec", not by its name. */
export const todayHeading = /^\p{L}+,? (\d{1,2} \p{L}+|\p{L}+ \d{1,2})$/u;
export const password = (page: Page) => page.getByLabel('Password', { exact: true });

export async function signIn(page: Page, secret = owner.password): Promise<void> {
  await page.goto('/today');
  await page.getByLabel('Username').fill(owner.name);
  await password(page).fill(secret);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function expectNoViolations(page: Page, where: string): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${where}: ${violation.id}`)).toEqual([]);
}

/** Script errors and content the policy blocked both reach the console. */
export function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    // A refused request is expected where a test provokes one.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource'))
      problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}
