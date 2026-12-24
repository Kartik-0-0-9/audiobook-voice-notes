import { test, expect } from '@playwright/test';
import { openApp, addBook, MP3S, fx, engineState, notes, waitForEvent, now } from './helpers.mjs';

test('explains a blocked microphone in words and records nothing', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.locator('#btn-record').click();
  await expect(page.locator('#banner-text')).toHaveText(/The microphone is blocked for this app, so the note was not recorded\. To allow it in Chrome/);
  await expect(page.locator('#record-label')).toHaveText('Record a note');
  expect(await notes(page)).toHaveLength(0);
  expect((await engineState(page)).mode).not.toBe('recording');
});

test('explains a missing microphone', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('none', 'NotFoundError'));
  });
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.locator('#btn-record').click();
  await expect(page.locator('#banner-text')).toHaveText(/No microphone was found/);
});

test('a file that will not play is left out, with its name read out', async ({ page }) => {
  await openApp(page);
  await addBook(page, [fx('broken.mp3'), ...MP3S]);
  await expect(page.locator('#banner-text')).toHaveText(/3 chapters were added\. 1 file could not be played by this browser, so it was left out: broken\./);
  await expect(page.locator('#chapter-list > li')).toHaveCount(3);
});

test('non-audio and RAR files are named and explained', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: /add audio files/i }).click();
  await page.setInputFiles('#file-input', [
    { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') },
    { name: 'Doorva-2_Class-7.rar', mimeType: 'application/x-rar', buffer: Buffer.from('Rar!') },
  ]);
  await expect(page.locator('#banner-text')).toHaveText(/2 files were left out\. notes\.pdf: not an audio file\. Doorva-2_Class-7\.rar: RAR files cannot be opened here/);
});

test('a chapter whose audio was removed explains how to add it back, and keeps notes', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.getByRole('button', { name: 'Add bookmark here' }).click();
  await page.waitForFunction(() => window.__hashiya.S.notes.length === 1);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.locator('#book-list button[data-book]').click();
  await page.locator('details.danger-zone summary').click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Remove audio, keep my notes' }).click();
  await expect(page.locator('#chapter-list')).toContainText('audio file missing');
  expect(await notes(page)).toHaveLength(1);
  await page.getByRole('button', { name: 'Play: Chapter 1 Introduction' }).click();
  await page.locator('#btn-play').click();
  await expect(page.locator('#banner-text')).toHaveText(/The chapter "Chapter 1 Introduction" has no audio file on this device\. Add the audio file to listen\./);
  await expect(page.locator('#banner-actions').getByRole('button', { name: 'Replace audio file' })).toBeVisible();
});

test('a note that cannot be saved because storage is full is kept, can be downloaded, and saved later', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await page.getByRole('button', { name: 'Play: Chapter 2 Plants' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  const t0 = await now(page);
  await page.locator('#btn-record').click();
  await waitForEvent(page, 'recordstart', t0);
  await page.waitForTimeout(1000);
  await page.evaluate(() => { window.__hashiyaTest = { failWrites: 1, failStore: 'noteAudio' }; });
  await page.locator('#btn-record').click();
  await expect(page.locator('#banner-text')).toHaveText(/could not be saved because the phone storage is full\. The recording is kept for now/);
  await expect(page.locator('#banner-text')).toBeFocused(); // the student lands on the message, next to its buttons
  await expect(page.locator('#pending-notes')).toContainText('1 recorded note is not saved yet.');
  const dl = page.waitForEvent('download');
  await page.locator('#banner-actions').getByRole('button', { name: 'Download the note as a file' }).click();
  expect((await dl).suggestedFilename()).toMatch(/^note-Chapter-2-Plants-0-0\d\.webm$/);
  await page.locator('#banner-actions').getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#pending-notes')).toBeEmpty();
  const stored = await page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('hashiya'); r.onsuccess = () => { const g = r.result.transaction('notes').objectStore('notes').getAll(); g.onsuccess = () => res(g.result.length); };
  }));
  expect(stored).toBe(1);
});

test('storage full while adding books says how many were added', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: /add audio files/i }).click();
  await page.setInputFiles('#file-input', MP3S);
  await page.fill('#book-title', 'Science');
  await page.evaluate(() => { window.__hashiyaTest = { failWrites: 0 }; });
  // the first write (the book) succeeds, the second (chapter 1) fails as if the disk were full
  await page.evaluate(() => {
    const orig = window.__hashiya; let n = 0;
    window.__hashiyaTest = { get failWrites() { n++; return n === 2 ? 1 : 0; }, set failWrites(v) {} };
  });
  await page.locator('#btn-import-go').click();
  await expect(page.locator('#banner-text')).toHaveText(/The phone storage is full\. 0 of 3 files were added\./);
});

test('a damaged or wrong backup file changes nothing and says why', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.setInputFiles('#restore-input', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"other"}') });
  await expect(page.locator('#banner-text')).toHaveText('This file is not an Audiobook Voice Notes backup.');
  await page.setInputFiles('#restore-input', { name: 'y.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  await expect(page.locator('#banner-text')).toHaveText(/This is not an Audiobook Voice Notes backup file/);
});
