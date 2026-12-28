import { defineConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { hostEnvironment } from './environment.ts';
import { signedIn } from './owner.ts';

const origin = 'http://127.0.0.1:5180';

mkdirSync(new URL('.state', import.meta.url), { recursive: true });

/**
 * Runs against the real host serving the built web client, on a database created for the run. Build
 * the web client and start the development database first.
 */
export default defineConfig({
  testDir: './specs',
  forbidOnly: !!process.env['CI'],
  // There is one owner and one host, so tests take turns.
  workers: 1,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: origin,
    // CI downloads the pinned Chromium; a developer machine uses its installed Edge.
    channel: process.env['CI'] ? undefined : 'msedge',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'first-run', testMatch: 'first-run.setup.ts' },
    { name: 'shell', testMatch: 'shell.spec.ts', dependencies: ['first-run'], use: { storageState: signedIn } },
    { name: 'capture', testMatch: 'capture.spec.ts', dependencies: ['shell'], use: { storageState: signedIn } },
    { name: 'notes', testMatch: 'notes.spec.ts', dependencies: ['capture'], use: { storageState: signedIn } },
    { name: 'search', testMatch: 'search.spec.ts', dependencies: ['notes'], use: { storageState: signedIn } },
    {
      name: 'attachments',
      testMatch: 'attachments.spec.ts',
      dependencies: ['search'],
      use: { storageState: signedIn },
    },
    { name: 'tasks', testMatch: 'tasks.spec.ts', dependencies: ['attachments'], use: { storageState: signedIn } },
    { name: 'today', testMatch: 'today.spec.ts', dependencies: ['tasks'], use: { storageState: signedIn } },
    {
      name: 'protected',
      testMatch: 'protected.spec.ts',
      dependencies: ['today'],
      use: { storageState: signedIn },
    },
    { name: 'purge', testMatch: 'purge.spec.ts', dependencies: ['protected'], use: { storageState: signedIn } },
    { name: 'accounts', testMatch: 'accounts.spec.ts', dependencies: ['purge'] },
  ],
  webServer: {
    command: 'node prepare-database.ts && dotnet run --project ../../src/Host',
    url: `${origin}/health/ready`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: hostEnvironment,
  },
});
