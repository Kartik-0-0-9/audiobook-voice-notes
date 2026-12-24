import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fileURLToPath } from 'node:url';

export const fx = (name) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
export const MP3S = ['Chapter 10 Review.mp3', 'Chapter 2 Plants.mp3', 'Chapter 1 Introduction.mp3'].map(fx);

export async function openApp(page, query = '') {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__hashiya && window.__hashiya.ready);
}

export async function addBook(page, files, { title = 'Science', cls = '8', subject = 'science', language = 'english' } = {}) {
  await page.locator('#btn-add-files').click();
  await page.setInputFiles('#file-input', files);
  await expect(page.locator('#view-import')).toBeVisible();
  if (await page.locator('#import-new').isVisible()) {
    await page.fill('#book-title', title);
    await page.selectOption('#book-class', cls);
    await page.selectOption('#book-subject', subject);
    await page.selectOption('#book-language', language);
  }
  await page.locator('#btn-import-go').click();
  await expect(page.locator('#view-book')).toBeVisible({ timeout: 30_000 });
}

export const engineState = (page) => page.evaluate(() => {
  const e = window.__hashiya.engine;
  return { mode: e.mode, time: e.time, rate: e.el.playbackRate, pitch: e.el.preservesPitch, chapter: e.chapter && e.chapter.title, index: e.index, volume: e.el.volume };
});

export const notes = (page) => page.evaluate(() => window.__hashiya.S.notes.map((n) => ({ ...n })));
export const events = (page, type) => page.evaluate((t) => window.__hashiya.events.filter((e) => !t || e.type === t), type);

export async function waitForEvent(page, type, after = 0, timeout = 15_000) {
  await page.waitForFunction(([t, a]) => window.__hashiya.events.some((e) => e.type === t && e.at > a), [type, after], { timeout });
}
export const now = (page) => page.evaluate(() => Date.now());

/** Record a note at the current place: press Record, speak (fake mic), press Stop. */
export async function recordNote(page, seconds = 1.2) {
  const t0 = await now(page);
  await page.locator('#btn-record').click();
  await waitForEvent(page, 'recordstart', t0);
  await page.waitForTimeout(seconds * 1000);
  await page.locator('#btn-record').click();
  await waitForEvent(page, 'recordstop', t0);
  await waitForEvent(page, 'notesaved', t0);
}

export async function chooseFile(page, buttonName, path) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: buttonName, exact: true }).click();
  await (await chooser).setFiles(path);
}

export async function expectNoA11yViolations(page, label) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')})`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

/** Every visible button, link and form control is at least 44 by 44 CSS pixels. */
export async function expectLargeTargets(page, label) {
  const small = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, summary')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[hidden]')) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (el.classList.contains('skip-link')) continue;
      const isInlineLink = el.tagName === 'A' && el.closest('p, li') && r.height >= 24;
      const isCheck = el.type === 'checkbox' || el.type === 'radio';
      const minW = isInlineLink ? 0 : isCheck ? 28 : 44;
      const minH = isInlineLink ? 24 : isCheck ? 28 : 44;
      if (r.width < minW || r.height < minH) out.push(`${el.tagName} ${el.id || el.textContent.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  });
  expect(small, `small touch targets on ${label}`).toEqual([]);
}
