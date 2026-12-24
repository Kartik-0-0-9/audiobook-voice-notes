// Tests for problems found in the second review, and for the improvements made then.
import { test, expect } from '@playwright/test';
import { openApp, addBook, MP3S, notes, recordNote, waitForEvent, now, engineState, chooseFile } from './helpers.mjs';

async function openChapter(page, name) {
  await page.getByRole('button', { name: `Play: ${name}` }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
}

test('a note recorded at 0:00 plays when the chapter starts', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 1 Introduction');
  await page.evaluate(() => { const e = window.__hashiya.engine; e.pause(); e.seek(0); });
  await recordNote(page, 1);
  expect((await notes(page))[0].time).toBe(0);
  const t0 = await now(page);
  await page.getByRole('button', { name: 'Next chapter' }).click();
  await page.getByRole('button', { name: 'Previous chapter' }).click();
  await page.evaluate(() => window.__hashiya.engine.play());
  await waitForEvent(page, 'noteplay', t0, 5000);
});

test('a note in the last moment of a chapter plays before the next chapter starts', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 1 Introduction');
  await page.evaluate(() => window.__hashiya.engine.seek(29.8));
  await recordNote(page, 1);
  await page.evaluate(() => { const e = window.__hashiya.engine; e.pause(); e.seek(27); });
  const t0 = await now(page);
  await page.evaluate(() => window.__hashiya.engine.play());
  await waitForEvent(page, 'noteplay', t0, 8000);
  expect((await engineState(page)).chapter).toBe('Chapter 1 Introduction');
  await waitForEvent(page, 'notedone', t0, 8000);
  await expect(page.locator('#np-chapter')).toContainText('Chapter 2 Plants');
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
});

test('a note being recorded when the app is closed is saved the next time it opens', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 2 Plants');
  await page.evaluate(() => window.__hashiya.engine.seek(9));
  const t0 = await now(page);
  await page.locator('#btn-record').click();
  await waitForEvent(page, 'recordstart', t0);
  await page.waitForTimeout(3500);
  // Simulate the phone killing the app: it closes with no chance to stop or save.
  await page.evaluate(() => { window.__hashiyaTest = { simulateKill: true }; });
  await page.close();
  const page2 = await page.context().newPage();
  await openApp(page2);
  await expect(page2.locator('#banner-text')).toHaveText(/A note was being recorded when the app closed or was interrupted\. It has been saved: Chapter 2 Plants, 9 seconds\./, { timeout: 15000 });
  const list = await notes(page2);
  expect(list).toHaveLength(1);
  expect(list[0].time).toBeCloseTo(9, 0);
  expect(list[0].duration).toBeGreaterThanOrEqual(2);
  await page2.getByRole('button', { name: 'Notes', exact: true }).first().click();
  const t1 = await now(page2);
  await page2.getByRole('button', { name: /^Play note: Chapter 2 Plants, 9 seconds/ }).click();
  await waitForEvent(page2, 'notedone', t1 - 1000, 10000);
  expect((await page2.evaluate(() => window.__hashiya.events.filter((e) => e.type === 'error')))).toHaveLength(0);
});

test('a phone call taking the microphone stops the recording and keeps what was said', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 1 Introduction');
  const t0 = await now(page);
  await page.locator('#btn-record').click();
  await waitForEvent(page, 'recordstart', t0);
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__hashiya.recorder.stream.getAudioTracks()[0].dispatchEvent(new Event('ended')));
  await waitForEvent(page, 'notesaved', t0);
  await expect(page.locator('#banner-text')).toHaveText(/Recording stopped because another app took the microphone, for example a phone call\. What you said until then was saved at Chapter 1 Introduction/);
  expect(await notes(page)).toHaveLength(1);
  await page.waitForTimeout(1500);
  expect((await engineState(page)).mode).toBe('paused'); // the book does not start talking over a call
  const drafts = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('hashiya'); r.onsuccess = () => { const g = r.result.transaction('drafts').objectStore('drafts').count(); g.onsuccess = () => res(g.result); }; }));
  expect(drafts).toBe(0);
});

test('restoring a backup says how many notes could not be restored', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const backup = {
    app: 'hashiya', format: 1,
    books: [{ id: 'b1', title: 'Maths', classLevel: '7', subject: 'mathematics', language: 'english' }],
    chapters: [{ id: 'c1', bookId: 'b1', title: 'Integers', order: 0, fileName: 'ch1.mp3' }],
    notes: [
      { id: 'n1', bookId: 'b1', chapterId: 'c1', time: 3, type: 'voice', audio: null },
      { id: 'n2', bookId: 'b1', chapterId: 'gone', time: 4, type: 'bookmark' },
      { id: 'n3', bookId: 'b1', chapterId: 'c1', time: 5, type: 'bookmark' },
    ],
  };
  await page.setInputFiles('#restore-input', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.locator('#banner-text')).toHaveText('Restore finished. Voice notes added: 0. Bookmarks added: 1. New books made: 1. 2 notes could not be restored because the backup file is missing part of them. Some chapters have no audio yet. Open the book and add the same audio files, and the notes will join them.');
  await expect(page.locator('#banner-text')).toBeFocused();
});

test('counts read naturally: "1 chapter", not "1 chapters"', async ({ page }) => {
  await openApp(page);
  await addBook(page, [MP3S[2]], { title: 'Poems' });
  await expect(page.locator('#book-details')).toHaveText('Class 8, Science, English medium. 1 chapter. 0 notes');
});

test('the notes list reads each note in words, once', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 2 Plants');
  await page.evaluate(() => window.__hashiya.engine.seek(65 / 3));
  await recordNote(page, 1.5);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const item = page.locator('#notes-list li').first();
  await expect(item.locator('.item-title')).toHaveText('0:21 Voice note at 21 seconds');
  await expect(item.locator('.item-title [aria-hidden="true"]')).toHaveText('0:21 ');
  await expect(item.locator('.item-meta')).toHaveText(/^(1|2) seconds? long, recorded on \d{1,2} \w+\.$/);
});

test('an older copy of the app\'s data (version 1) is upgraded without losing notes', async ({ page }) => {
  await page.goto('/help.html');
  await page.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('hashiya', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('books', { keyPath: 'id' });
      const ch = d.createObjectStore('chapters', { keyPath: 'id' }); ch.createIndex('bookId', 'bookId');
      d.createObjectStore('audio', { keyPath: 'id' });
      const n = d.createObjectStore('notes', { keyPath: 'id' }); n.createIndex('bookId', 'bookId'); n.createIndex('chapterId', 'chapterId');
      d.createObjectStore('noteAudio', { keyPath: 'id' });
      d.createObjectStore('progress', { keyPath: 'bookId' });
      d.createObjectStore('settings', { keyPath: 'key' });
    };
    r.onsuccess = () => {
      const tx = r.result.transaction(['books', 'chapters', 'notes'], 'readwrite');
      tx.objectStore('books').put({ id: 'b', title: 'Old book', classLevel: '6', subject: 'english', language: 'english' });
      tx.objectStore('chapters').put({ id: 'c', bookId: 'b', title: 'Old chapter', order: 0, fileName: 'x.mp3', audioId: null });
      tx.objectStore('notes').put({ id: 'n', bookId: 'b', chapterId: 'c', time: 5, type: 'bookmark' });
      tx.oncomplete = () => { r.result.close(); res(); };
      tx.onerror = rej;
    };
  }));
  await openApp(page);
  await expect(page.locator('#book-list')).toContainText('Old book');
  expect(await notes(page)).toHaveLength(1);
  const stores = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('hashiya'); r.onsuccess = () => res([r.result.version, [...r.result.objectStoreNames]]); }));
  expect(stores[0]).toBe(2);
  expect(stores[1]).toEqual(expect.arrayContaining(['drafts', 'draftChunks']));
});

test('a book with 40 chapters is added in the right order', async ({ page }) => {
  const { readFileSync } = await import('node:fs');
  const mp3 = readFileSync(MP3S[0]);
  const files = Array.from({ length: 40 }, (_, i) => ({ name: `Lesson ${40 - i}.mp3`, mimeType: 'audio/mpeg', buffer: mp3 }));
  await openApp(page);
  await addBook(page, files, { title: 'Big book' });
  const titles = await page.locator('#chapter-list > li .item-title').allTextContents();
  expect(titles).toHaveLength(40);
  expect(titles.slice(0, 3)).toEqual(['1. Lesson 1', '2. Lesson 2', '3. Lesson 3']);
  expect(titles.at(-1)).toBe('40. Lesson 40');
});

test('a two-hour chapter: seeking, times in words, and a note near the end at 3x speed', async ({ page }) => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'hashiya-'));
  const file = join(dir, 'Chapter 1 Long.mp3');
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '7200', '-b:a', '8k', file]);
  } catch {
    test.skip(true, 'ffmpeg is not installed, so the long test file cannot be made');
  }
  await openApp(page);
  await addBook(page, [file], { title: 'Long book' });
  await expect(page.locator('#chapter-list')).toContainText('2 hours');
  await page.getByRole('button', { name: 'Play: Chapter 1 Long' }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await page.evaluate(() => window.__hashiya.engine.seek(5400 + 20));
  await recordNote(page, 1);
  await page.evaluate(() => { const e = window.__hashiya.engine; e.pause(); e.seek(5400 + 14); });
  await page.selectOption('#speed', '3');
  const t0 = await now(page);
  await page.evaluate(() => window.__hashiya.engine.play());
  await waitForEvent(page, 'noteplay', t0, 8000);
  await page.keyboard.press('k'); // pause the note
  await page.locator('#h-player').focus();
  const slider = page.locator('#seek');
  await page.evaluate(() => window.__hashiya.engine.skipNote());
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await page.evaluate(() => window.__hashiya.engine.pause());
  await expect(slider).toHaveAttribute('aria-valuetext', /^1 hour 30 minutes \d+ seconds of 2 hours$/);
});
