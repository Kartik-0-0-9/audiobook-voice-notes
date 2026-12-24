import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);

test('the service worker caches every app file, and every cached file exists', async () => {
  const sw = await readFile(new URL('sw.js', root), 'utf8');
  const files = [...sw.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]).filter((f) => f !== './');
  for (const f of files) await access(new URL(f, root));
  const js = (await readdir(new URL('js/', root))).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`);
  for (const f of [...js, 'index.html', 'help.html', 'css/app.css', 'manifest.webmanifest']) assert.ok(files.includes(f), `${f} is cached for offline use`);
});

test('English and Hindi have the same interface text keys', async () => {
  const { STRINGS } = await import('../../js/i18n.js');
  const en = Object.keys(STRINGS.en).filter((k) => !k.endsWith('_one')).sort();
  const hi = Object.keys(STRINGS.hi).sort();
  assert.deepEqual(hi.filter((k) => !en.includes(k)), []);
  assert.deepEqual(en.filter((k) => !hi.includes(k)), [], 'every English message has a Hindi version');
});

test('every text key used by the page and the app exists', async () => {
  const { STRINGS } = await import('../../js/i18n.js');
  const html = await readFile(new URL('index.html', root), 'utf8');
  const app = await readFile(new URL('js/app.js', root), 'utf8');
  const keys = new Set([...html.matchAll(/data-i18n(?:-aria)?="([^"]+)"/g)].map((m) => m[1]));
  for (const m of app.matchAll(/\bt\('([A-Za-z_]+)'/g)) keys.add(m[1]);
  for (const m of app.matchAll(/(err[A-Z][A-Za-z]+)'/g)) keys.add(m[1]);
  for (const m of app.matchAll(/\['(key[A-Za-z]+)', '([A-Za-z]+)'\]/g)) { keys.add(m[1]); keys.add(m[2]); }
  const missing = [...keys].filter((k) => !(k in STRINGS.en));
  assert.deepEqual(missing, []);
});
