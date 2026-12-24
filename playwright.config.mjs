import { defineConfig } from '@playwright/test';

// Set CHROMIUM_PATH to use a Chromium you already have; otherwise run `npx playwright install chromium`.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 2,
  reporter: [['list']],
  webServer: { command: 'node tests/serve.mjs 4173', url: 'http://127.0.0.1:4173/', reuseExistingServer: true },
  use: {
    baseURL: 'http://127.0.0.1:4173/',
    permissions: ['microphone'],
    acceptDownloads: true,
    viewport: { width: 412, height: 915 }, // a typical Android phone
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
    },
  },
});
