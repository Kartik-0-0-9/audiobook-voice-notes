import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';

test('installable: manifest, icons and service worker are in place', async ({ page }) => {
  await openApp(page);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const i of manifest.icons) expect((await page.request.get(`/${i.src}`)).ok()).toBe(true);
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
});

test('works fully offline after the first visit', async ({ page, context }) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__hashiya && window.__hashiya.ready);
  await expect(page.getByRole('heading', { name: 'Library', level: 2 })).toBeAttached();
  await page.goto('/help.html');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Audiobook Voice Notes setup guide');
  await context.setOffline(false);
});
