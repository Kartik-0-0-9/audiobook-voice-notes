import { test, expect } from '@playwright/test';
import { openApp, addBook, MP3S, recordNote, expectNoA11yViolations, expectLargeTargets } from './helpers.mjs';

test('every screen passes an automated WCAG 2.2 AA scan and has large touch targets', async ({ page }) => {
  await openApp(page);
  await expectNoA11yViolations(page, 'empty library');
  await expectLargeTargets(page, 'empty library');
  await addBook(page, MP3S);
  await expectNoA11yViolations(page, 'book page');
  await page.getByRole('button', { name: 'Change chapter order' }).click();
  await expectNoA11yViolations(page, 'book page, arranging');
  await expectLargeTargets(page, 'book page, arranging');
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await expectNoA11yViolations(page, 'player');
  await expectLargeTargets(page, 'player');
  await recordNote(page, 1);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expectNoA11yViolations(page, 'notes');
  await expectLargeTargets(page, 'notes');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expectNoA11yViolations(page, 'settings');
  await expectLargeTargets(page, 'settings');
  await page.selectOption('#set-theme', 'dark');
  await expectNoA11yViolations(page, 'settings, dark colours');
  await page.goto('/help.html');
  await expectNoA11yViolations(page, 'setup guide');
});

test('Hindi interface: labels, page language and scan', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.selectOption('#set-language', 'hi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.locator('#set-language')).toBeFocused();
  await expect(page.locator('#mainnav')).toContainText('किताबें');
  await page.getByRole('button', { name: 'किताबें' }).click();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('मेरी किताबें');
  await addBook(page, MP3S);
  await expect(page.locator('#book-details')).toContainText('कक्षा 8');
  await page.getByRole('button', { name: 'चलाएँ: Chapter 1 Introduction' }).click();
  await expect(page.locator('#record-label')).toHaveText('नोट रिकॉर्ड करें');
  await expectNoA11yViolations(page, 'player in Hindi');
  await page.reload();
  await page.waitForFunction(() => window.__hashiya && window.__hashiya.ready);
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
});

test('changing screen moves focus to the new heading; nothing else steals focus', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Notes', level: 2 })).toBeFocused();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 2 })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('the whole app can be reached with the Tab key alone', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await page.locator('#btn-play').click();
  // Tab through the player and collect what receives focus.
  await page.locator('#h-player').focus();
  const seen = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    seen.push(await page.evaluate(() => document.activeElement.id || document.activeElement.textContent.trim().slice(0, 20)));
  }
  for (const id of ['seek', 'btn-prev', 'btn-back', 'btn-play', 'btn-fwd', 'btn-next', 'btn-record', 'btn-bookmark', 'btn-where', 'speed', 'sleep', 'auto-notes']) {
    expect(seen, `${id} is reachable by Tab`).toContain(id);
  }
  await page.locator('#btn-play').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await page.keyboard.press(' ');
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'paused');
});

test('the play button and record button say what they will do, in text', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.locator('#btn-record').click();
  await expect(page.getByRole('button', { name: 'Stop and save note' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel, do not save this note' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel, do not save this note' }).click();
  await expect(page.getByRole('button', { name: 'Record a note' })).toBeFocused();
  await expect(page.locator('#sr-status')).toHaveText('Recording cancelled. Nothing was saved.');
});
