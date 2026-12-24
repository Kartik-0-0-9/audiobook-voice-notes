import { test, expect } from '@playwright/test';
import { openApp, addBook, MP3S, fx, engineState, waitForEvent, now } from './helpers.mjs';

test('adds MP3 files in chapter order and groups the book by class', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  const items = page.locator('#chapter-list > li .item-title');
  await expect(items).toHaveText(['1. Chapter 1 Introduction', '2. Chapter 2 Plants', '3. Chapter 10 Review']);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Class 8' })).toBeVisible();
  await expect(page.locator('#book-list')).toContainText('Science');
  await expect(page.locator('#book-list')).toContainText('3 chapters');
});

test('player controls: play, pause, skip, speed without pitch change, chapters', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await expect(page.locator('#view-player')).toBeVisible();
  await expect(page.locator('#btn-play')).toBeFocused();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing' && window.__hashiya.engine.time > 0.3);
  await expect(page.locator('#play-label')).toHaveText('Pause');

  await page.locator('#btn-play').click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'paused');
  const t1 = (await engineState(page)).time;
  await page.getByRole('button', { name: 'Forward 10 seconds' }).click();
  expect((await engineState(page)).time).toBeCloseTo(t1 + 10, 0);
  await page.getByRole('button', { name: 'Back 10 seconds' }).click();
  expect((await engineState(page)).time).toBeCloseTo(t1, 0);

  await page.selectOption('#speed', '3');
  let s = await engineState(page);
  expect(s.rate).toBe(3);
  expect(s.pitch).toBe(true);
  await page.selectOption('#speed', '0.5');
  expect((await engineState(page)).rate).toBe(0.5);

  await page.getByRole('button', { name: 'Next chapter' }).click();
  await expect(page.locator('#np-chapter')).toContainText('Chapter 2 Plants');
  await expect(page.locator('#np-chapter')).toContainText('Chapter 2 of 3');
  await page.getByRole('button', { name: 'Previous chapter' }).click();
  await expect(page.locator('#np-chapter')).toContainText('Chapter 1 Introduction');
  s = await engineState(page);
  expect(s.rate).toBe(0.5); // speed is kept across chapters
});

test('moves to the next chapter by itself at the end of a chapter', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 10 Review' }).click();
  await page.getByRole('button', { name: 'Previous chapter' }).click();
  await page.selectOption('#speed', '3');
  await page.evaluate(() => window.__hashiya.engine.seek(28.5));
  await page.evaluate(() => window.__hashiya.engine.play());
  await expect(page.locator('#np-chapter')).toContainText('Chapter 10 Review', { timeout: 10_000 });
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
});

test('remembers the place and offers to continue after the app is reopened', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 2 Plants' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await page.locator('#btn-play').click();
  await page.evaluate(() => window.__hashiya.engine.seek(12.4));
  await page.reload();
  await page.waitForFunction(() => window.__hashiya && window.__hashiya.ready);
  const cont = page.locator('#btn-continue');
  await expect(cont).toHaveText(/Continue listening: Science, Chapter 2 Plants, at 12 seconds/);
  await cont.click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  expect((await engineState(page)).time).toBeGreaterThan(12);
  expect((await engineState(page)).chapter).toBe('Chapter 2 Plants');
});

test('sleep timer: stops at the end of the chapter, and after a set time with a fade', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await page.locator('#btn-play').click();
  await page.selectOption('#speed', '3');
  await page.selectOption('#sleep', '-1');
  await expect(page.locator('#sleep-status')).toHaveText('Playback will stop at the end of this chapter.');
  await page.evaluate(() => window.__hashiya.engine.seek(27));
  const t0 = await now(page);
  await page.locator('#btn-play').click();
  await waitForEvent(page, 'sleepstopped', t0);
  const s = await engineState(page);
  expect(s.chapter).toBe('Chapter 1 Introduction');
  expect(s.mode).toBe('paused');
  await expect(page.locator('#sleep')).toHaveValue('0');

  await page.evaluate(() => window.__hashiya.engine.seek(0));
  await page.locator('#btn-play').click();
  await page.evaluate(() => window.__hashiya.engine.setSleepSeconds(3));
  await page.waitForTimeout(1500);
  expect((await engineState(page)).volume).toBeLessThan(1); // fading out
  const t1 = await now(page);
  await waitForEvent(page, 'sleepstopped', t1 - 2000);
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'paused');
  expect((await engineState(page)).volume).toBe(1);
});

test('lock screen and headphone controls are connected (Media Session)', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  const ms = await page.evaluate(() => ({ title: navigator.mediaSession.metadata.title, artist: navigator.mediaSession.metadata.artist, state: navigator.mediaSession.playbackState }));
  expect(ms).toEqual({ title: 'Chapter 1 Introduction', artist: 'Science', state: 'playing' });
});

test('chapters can be moved and renamed', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Change chapter order' }).click();
  await expect(page.getByRole('button', { name: 'Finish changing chapters' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Move down: Chapter 1 Introduction' }).click();
  await expect(page.locator('#chapter-list > li .item-title').first()).toHaveText('1. Chapter 2 Plants');
  await expect(page.getByRole('button', { name: 'Move down: Chapter 1 Introduction' })).toBeFocused();
  await page.getByRole('button', { name: 'Rename: Chapter 10 Review' }).click();
  await expect(page.getByLabel('New name')).toBeFocused();
  await page.getByLabel('New name').fill('Revision');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#chapter-list > li .item-title').last()).toHaveText('3. Revision');
});

test('a DAISY zip from NCERT is added with its own chapter names and order', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: /add audio files/i }).click();
  await page.setInputFiles('#file-input', fx('Science_Class_8_DAISY.zip'));
  await expect(page.locator('#view-import')).toBeVisible();
  await expect(page.locator('#book-title')).toHaveValue('Science');
  await expect(page.locator('#book-class')).toHaveValue('8');
  await expect(page.locator('#book-subject')).toHaveValue('science');
  await expect(page.locator('#import-list li')).toHaveText(['Science & Technology', '1. Crop Production and Management', '2. Microorganisms: Friend and Foe']);
  await page.locator('#btn-import-go').click();
  await expect(page.locator('#view-book')).toBeVisible();
  await expect(page.locator('#chapter-list > li')).toHaveCount(3);
  await page.getByRole('button', { name: 'Play: 1. Crop Production and Management' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing' && window.__hashiya.engine.time > 0.2);
});
