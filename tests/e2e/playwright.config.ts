import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:5180';

/**
 * Runs against the real host serving the built web client, so build the web
 * client and start the development database first.
 */
export default defineConfig({
  testDir: './specs',
  forbidOnly: !!process.env['CI'],
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: origin,
    // CI downloads the pinned Chromium; a developer machine uses its installed Edge.
    channel: process.env['CI'] ? undefined : 'msedge',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'dotnet run --project ../../src/Host',
    url: `${origin}/health/ready`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      ASPNETCORE_ENVIRONMENT: 'Development',
      // Relative to the host project.
      Web__RootPath: '../../clients/web/dist/web/browser',
    },
  },
});
