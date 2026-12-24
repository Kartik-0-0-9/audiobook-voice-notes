import { test, expect } from '@playwright/test';
import { openApp, addBook, MP3S, engineState, notes, recordNote, waitForEvent, now, events, chooseFile } from './helpers.mjs';

async function openChapter(page, name) {
  await page.getByRole('button', { name: `Play: ${name}` }).click();
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
}

test('records a voice note with its book, chapter and exact time, then carries on', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 2 Plants');
  await page.evaluate(() => window.__hashiya.engine.seek(5));
  await recordNote(page);
  const [n] = await notes(page);
  expect(n.type).toBe('voice');
  expect(n.chapterId).toBe(await page.evaluate(() => window.__hashiya.engine.chapter.id));
  expect(n.bookId).toBe(await page.evaluate(() => window.__hashiya.engine.book.id));
  expect(n.time).toBeGreaterThan(4.9);
  expect(n.time).toBeLessThan(6);
  expect(n.duration).toBeGreaterThan(0.8);
  const stored = await page.evaluate(async (id) => new Promise((res) => {
    const r = indexedDB.open('hashiya'); r.onsuccess = () => { const g = r.result.transaction('noteAudio').objectStore('noteAudio').get(id); g.onsuccess = () => res(g.result.blob.size); };
  }), n.audioId);
  expect(stored).toBeGreaterThan(500);
  await page.waitForFunction(() => window.__hashiya.events.some((e) => e.type === 'announce' && e.detail === 'Note saved at Chapter 2 Plants, 5 seconds.'));
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing', null, { timeout: 5000 }); // the book carries on
});

test('plays the note with a beep when the student reaches that time, then resumes', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 1 Introduction');
  await page.evaluate(() => window.__hashiya.engine.seek(4));
  await recordNote(page, 1);
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__hashiya.engine.seek(2));
  const t0 = await now(page);
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  await waitForEvent(page, 'noteplay', t0, 8000);
  await expect(page.locator('#note-panel')).toBeVisible();
  await expect(page.locator('#play-label')).toHaveText('Pause note');
  await waitForEvent(page, 'notedone', t0, 8000);
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');
  expect((await engineState(page)).time).toBeGreaterThan(4);
});

test('a note can be skipped, and automatic playback can be turned off', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 1 Introduction');
  await page.evaluate(() => window.__hashiya.engine.seek(3));
  await recordNote(page, 2.5);
  await page.waitForTimeout(1500);
  let t0 = await now(page);
  await page.evaluate(() => window.__hashiya.engine.seek(1.5));
  await waitForEvent(page, 'noteplay', t0, 8000);
  await page.getByRole('button', { name: 'Skip note' }).click();
  await waitForEvent(page, 'notedone', t0, 3000);
  await page.waitForFunction(() => window.__hashiya.engine.mode === 'playing');

  await page.locator('#auto-notes').uncheck();
  t0 = await now(page);
  await page.evaluate(() => window.__hashiya.engine.seek(1.5));
  await page.waitForTimeout(3500);
  expect((await events(page, 'noteplay')).filter((e) => e.at > t0)).toHaveLength(0);
  expect((await engineState(page)).time).toBeGreaterThan(3.5);
});

test('bookmarks are saved without a recording and listed in book order', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 2 Plants');
  await page.evaluate(() => window.__hashiya.engine.seek(8));
  await recordNote(page, 1);
  await page.getByRole('button', { name: 'Previous chapter' }).click();
  await page.evaluate(() => window.__hashiya.engine.seek(20));
  await page.getByRole('button', { name: 'Add bookmark here' }).click();
  await page.waitForFunction(() => window.__hashiya.S.notes.length === 2);
  const list = await notes(page);
  expect(list.map((n) => n.type).sort()).toEqual(['bookmark', 'voice']);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.locator('#notes-list h3')).toHaveText(['1. Chapter 1 Introduction', '2. Chapter 2 Plants']);
  await expect(page.locator('#notes-list li .item-title').first()).toContainText('Bookmark');
  await page.getByRole('button', { name: /^Go to place in book: Chapter 2 Plants, 8 seconds/ }).click();
  await expect(page.locator('#view-player')).toBeVisible();
  await expect(page.locator('#btn-play')).toBeFocused();
  const s = await engineState(page);
  expect(s.chapter).toBe('Chapter 2 Plants');
  expect(s.time).toBeCloseTo(5, 0);
});

test('delete with undo, recently deleted, and re-record with undo', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 1 Introduction');
  await page.evaluate(() => window.__hashiya.engine.seek(6));
  await recordNote(page, 1);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const where = 'Chapter 1 Introduction, 6 seconds';

  await page.getByRole('button', { name: `Delete: ${where}` }).click();
  await expect(page.locator('#undo-btn')).toBeFocused();
  await expect(page.locator('#undo-text')).toHaveText(`Note deleted: ${where}.`);
  await expect(page.locator('#notes-list li')).toHaveCount(0);
  await page.locator('#undo-btn').click();
  await expect(page.locator('#notes-list li')).toHaveCount(1);
  await expect(page.getByRole('button', { name: `Play note: ${where}` })).toBeFocused();

  await page.getByRole('button', { name: `Delete: ${where}` }).click();
  await page.locator('#undo-close').click();
  await expect(page.locator('#deleted-section')).toBeVisible();
  await page.getByRole('button', { name: `Bring back: ${where}` }).click();
  await expect(page.locator('#notes-list li')).toHaveCount(1);
  await expect(page.locator('#deleted-section')).toBeHidden();

  const before = (await notes(page))[0].audioId;
  const t0 = await now(page);
  await page.getByRole('button', { name: `Re-record: ${where}` }).click();
  await waitForEvent(page, 'recordstart', t0);
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Stop and save new recording' }).click();
  await waitForEvent(page, 'recordstop', t0);
  await waitForEvent(page, 'notesaved', t0);
  await expect(page.locator('#undo-text')).toHaveText(`Note re-recorded at ${where}.`);
  const after = (await notes(page))[0];
  expect(after.time).toBeCloseTo(6, 0); // same place
  await page.locator('#undo-btn').click();
  await page.waitForFunction((id) => window.__hashiya.S.notes[0].audioId === id, before);
});

test('backup to one file, restore on a new device, and re-adding the audio reconnects the notes', async ({ page, browser }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 2 Plants');
  await page.evaluate(() => window.__hashiya.engine.seek(7));
  await recordNote(page, 1);
  await page.getByRole('button', { name: 'Add bookmark here' }).click();
  await page.waitForFunction(() => window.__hashiya.S.notes.length === 2);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save backup file' }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^audiobook-voice-notes-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await file.path();

  const ctx2 = await browser.newContext({ permissions: ['microphone'] });
  const p2 = await ctx2.newPage();
  await openApp(p2);
  await p2.getByRole('button', { name: 'Settings', exact: true }).click();
  await chooseFile(p2, 'Restore from backup file', path);
  await expect(p2.locator('#banner-text')).toHaveText(/Restore finished\. Voice notes added: 1\. Bookmarks added: 1\. New books made: 1\./);
  await p2.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(p2.locator('#book-list')).toContainText('3 without audio');
  // Restoring the same file again adds nothing twice.
  await p2.getByRole('button', { name: 'Settings', exact: true }).click();
  await chooseFile(p2, 'Restore from backup file', path);
  await expect(p2.locator('#banner-text')).toHaveText(/Voice notes added: 0\. Bookmarks added: 0\..*2 notes were already/);
  // Add the same audio files to the restored book: chapters get their audio back.
  await p2.getByRole('button', { name: 'Library', exact: true }).click();
  // From the library's own Add button: the app recognises the files and picks the restored book.
  await p2.locator('#btn-add-files').click();
  await p2.setInputFiles('#file-input', MP3S);
  await expect(p2.locator('#target-existing')).toBeChecked();
  await expect(p2.locator('#import-summary')).toContainText('These files match the book "Science", which is missing its audio.');
  await p2.locator('#btn-import-go').click();
  await expect(p2.locator('#chapter-list > li')).toHaveCount(3);
  await expect(p2.locator('#chapter-list')).not.toContainText('audio file missing');
  await p2.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(p2.locator('#notes-list li')).toHaveCount(2);
  await p2.getByRole('button', { name: /^Play note: Chapter 2 Plants, 7 seconds/ }).click();
  const t0 = await now(p2);
  await waitForEvent(p2, 'notedone', t0 - 5000, 8000);
  await ctx2.close();
});

test('keyboard shortcuts work without a mouse', async ({ page }) => {
  await openApp(page);
  await addBook(page, MP3S);
  await openChapter(page, 'Chapter 1 Introduction');
  await page.keyboard.press('k');
  expect((await engineState(page)).mode).toBe('paused');
  const t = (await engineState(page)).time;
  await page.keyboard.press('l');
  expect((await engineState(page)).time).toBeCloseTo(t + 10, 0);
  await page.keyboard.press(']');
  await page.waitForFunction(() => window.__hashiya.engine.el.playbackRate === 1.25);
  const t0 = await now(page);
  await page.keyboard.press('r');
  await waitForEvent(page, 'recordstart', t0);
  await page.waitForTimeout(1000);
  await page.keyboard.press('r');
  await waitForEvent(page, 'recordstop', t0);
  await page.waitForFunction(() => window.__hashiya.S.notes.length === 1);
  await page.keyboard.press('w');
  await page.waitForTimeout(200);
  const msgs = (await events(page, 'announce')).map((e) => e.detail);
  expect(msgs.at(-1)).toMatch(/^Science\. Chapter 1 Introduction, Chapter 1 of 3\. At \d+ seconds of 30 seconds\. Speed 1\.25 times\./);
});
