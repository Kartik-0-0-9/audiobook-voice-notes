import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { listZipEntries, extractZipEntry, extractZipText, ZipError } from '../../js/zip.js';
import { planDaisyChapters, parseNcc, parseNcx, parseSmilAudio, resolvePath } from '../../js/daisy.js';

const fixture = async (name) => new Blob([await readFile(new URL(`../fixtures/${name}`, import.meta.url))]);

async function plan(name) {
  const blob = await fixture(name);
  const entries = (await listZipEntries(blob)).filter((e) => !e.isDir);
  const byName = new Map(entries.map((e) => [e.name, e]));
  return { blob, byName, ...(await planDaisyChapters(entries.map((e) => e.name), (p) => extractZipText(blob, byName.get(p)))) };
}

test('zip entries are listed and extracted, stored and deflated', async () => {
  const blob = await fixture('Science_Class_8_DAISY.zip');
  const entries = await listZipEntries(blob);
  const mp3s = entries.filter((e) => e.name.endsWith('.mp3'));
  assert.equal(mp3s.length, 3);
  assert.ok(mp3s.some((e) => e.method === 0) && mp3s.some((e) => e.method === 8));
  for (const e of mp3s) {
    const out = await extractZipEntry(blob, e, 'audio/mpeg');
    assert.equal(out.size, e.size, `${e.name} extracts to its full size`);
    assert.equal(out.type, 'audio/mpeg');
    const head = new Uint8Array(await out.slice(0, 3).arrayBuffer());
    assert.ok((head[0] === 0x49 && head[1] === 0x44) || head[0] === 0xff, 'looks like MP3 data');
  }
});

test('a file that is not a zip gives a clear error code', async () => {
  const blob = await fixture('broken.mp3');
  await assert.rejects(() => listZipEntries(blob), (e) => e instanceof ZipError && e.code === 'notZip');
});

test('DAISY 2.02: ncc.html decides chapter order and titles', async () => {
  const p = await plan('Science_Class_8_DAISY.zip');
  assert.equal(p.source, 'ncc');
  assert.deepEqual(p.chapters.map((c) => c.title), ['Science & Technology', '1. Crop Production and Management', '2. Microorganisms: Friend and Foe']);
  assert.deepEqual(p.chapters.map((c) => c.path.split('/').pop()), ['aud003.mp3', 'aud001.mp3', 'aud002.mp3']);
});

test('DAISY 3: the .ncx and SMIL files decide order; one section can span files', async () => {
  const p = await plan('Vasant_1_Class_6.zip');
  assert.equal(p.source, 'ncx');
  assert.deepEqual(p.chapters.map((c) => c.title), ['पाठ 1: हम पंछी उन्मुक्त गगन के', 'पाठ 1: हम पंछी उन्मुक्त गगन के (2)', 'पाठ 2: दादी माँ']);
  assert.deepEqual(p.chapters.map((c) => c.path), ['audio/b.mp3', 'audio/c.mp3', 'audio/a.mp3']);
});

test('a zip of plain MP3 files falls back to chapter-number order', async () => {
  const p = await plan('plain_numbered.zip');
  assert.equal(p.source, 'files');
  assert.deepEqual(p.chapters.map((c) => c.title), ['Lesson 2', 'Lesson 10']);
});

test('parsers handle entities, nesting and relative paths', () => {
  assert.deepEqual(parseNcc('<h1><a href="a.smil#x">A &amp; B</a></h1><h3 class="x"><a href=\'b.smil\'>C</a></h3>').map((x) => x.title), ['A & B', 'C']);
  assert.equal(parseNcx('<navPoint><navLabel><text>T</text></navLabel><content src="x.smil"/></navPoint>')[0].href, 'x.smil');
  assert.deepEqual(parseSmilAudio('<audio src="a.mp3"/><audio src="a.mp3"/><audio src="b.mp3" />'), ['a.mp3', 'b.mp3']);
  assert.equal(resolvePath('book/text/p1.smil', '../audio/b.mp3#t=1'), 'book/audio/b.mp3');
  assert.equal(resolvePath('ncc.html', 'Chapter%201.smil'), 'Chapter 1.smil');
});
