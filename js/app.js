// Audiobook Voice Notes: main app. Builds the screens, connects buttons to the engine and storage.
import * as db from './db.js';
import { t, setLang, getLang, subjectName, languageName, classLabel } from './i18n.js';
import {
  SPEEDS, SLEEP_OPTIONS, SUBJECTS, LANGUAGES, SKIP_SECONDS, MAX_NOTE_SECONDS,
  clampSpeed, nextSpeed, cleanTitle, sortFilesForChapters, guessBookDetails, guessClass,
  groupBooksByClass, sortNotesInBookOrder, moveItem, nextNoteAfter, placeBeforeNote,
  formatClock, formatSpoken, formatBytes, newId, bytesToBase64, base64ToBytes,
  validateBackup, planRestore, BACKUP_APP, BACKUP_FORMAT, naturalCompare,
} from './logic.js';
import { listZipEntries, extractZipEntry, extractZipText, ZipError } from './zip.js';
import { planDaisyChapters, AUDIO_EXT } from './daisy.js';
import { Engine } from './player.js';
import { NoteRecorder, RecorderError, recordingSupported } from './recorder.js';
import { sounds, playSound } from './sounds.js';

export const APP_VERSION = '1.1.1';
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000;

const S = {
  books: [],
  chapters: [],
  notes: [],
  progress: new Map(),
  settings: {
    lang: 'en', theme: 'system', size: 'normal', speed: 1,
    autoNotes: true, beepBeforeNotes: true, resumeAfterNote: true, announce: true,
  },
  view: 'library',
  openBookId: null, // book shown on the book page
  arranging: false,
  importItems: [],
  importSkipped: [],
  recording: null, // {kind:'new'|'rerecord', noteId?, button, wasPlaying, chapterId, bookId, time}
  pending: [], // notes that could not be saved yet
  undo: null,
  replaceChapterId: null,
  notesFilter: 'current',
  autoplayToken: 0,
};
window.__hashiya = { S, version: APP_VERSION, events: [] };
function logEvent(type, detail) { window.__hashiya.events.push({ type, detail, at: Date.now() }); }

// ---------- Small helpers ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

const bookById = (id) => S.books.find((b) => b.id === id) || null;
const chapterById = (id) => S.chapters.find((c) => c.id === id) || null;
const chaptersOf = (bookId) => S.chapters.filter((c) => c.bookId === bookId).sort((a, b) => a.order - b.order);
const liveNotesOf = (bookId) => S.notes.filter((n) => n.bookId === bookId && !n.deletedAt);
const lang = () => getLang();
const STOP = () => (lang() === 'hi' ? '। ' : '. ');

function bookLine(book) {
  const parts = [];
  if (book.classLevel) parts.push(classLabel(book.classLevel));
  if (book.subject) parts.push(subjectName(book.subject));
  if (book.language) parts.push(languageName(book.language));
  return parts.join(', ');
}

function chapterPosition(chapter) {
  if (!chapter) return '';
  const list = chaptersOf(chapter.bookId);
  return t('chapterNofM', { n: list.findIndex((c) => c.id === chapter.id) + 1, m: list.length });
}

function whereText(note) {
  const ch = chapterById(note.chapterId);
  return t('noteWhere', { chapter: ch ? ch.title : t('unknownChapter'), time: formatSpoken(note.time, lang()) });
}

// ---------- Speech-friendly messages ----------

let statusTimer = null;
function announce(text, { force = false } = {}) {
  const vis = $('status-visible');
  vis.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { vis.textContent = ''; }, 5000);
  if (!S.settings.announce && !force) return;
  const live = $('sr-status');
  live.textContent = '';
  setTimeout(() => { live.textContent = text; }, 80);
  clearTimeout(announce.clear);
  announce.clear = setTimeout(() => { if (live.textContent === text) live.textContent = ''; }, 8000);
  logEvent('announce', text);
}

/** Show a problem in words. actions = [{label, run}] */
function showError(text, actions = [], { sound = true, info = false } = {}) {
  const banner = $('banner');
  banner.hidden = false;
  banner.classList.toggle('info', info);
  const p = $('banner-text');
  p.textContent = '';
  const box = $('banner-actions');
  box.replaceChildren(...actions.map((a) => h('button', { type: 'button', class: 'btn', onclick: () => { a.run(); } }, a.label)));
  // With buttons to press, focus moves to the message, so the student hears it and
  // finds the buttons right after it. Without buttons, it is read out where they are.
  if (actions.length) { p.removeAttribute('role'); p.setAttribute('tabindex', '-1'); } else { p.setAttribute('role', 'alert'); p.removeAttribute('tabindex'); }
  // The error sound plays first, then the words, so the two do not overlap.
  if (sound && engine.mode !== 'playing' && engine.mode !== 'note') playSound(engine.fx, 'error');
  setTimeout(() => { p.textContent = text; if (actions.length) p.focus(); }, sound ? 500 : 60);
  logEvent(info ? 'info' : 'error', text);
}
function hideBanner() { $('banner').hidden = true; $('banner-text').textContent = ''; }

// ---------- Settings, language, theme ----------

function applySettings() {
  const root = document.documentElement;
  setLang(S.settings.lang);
  root.lang = S.settings.lang;
  root.dataset.theme = S.settings.theme;
  root.dataset.size = S.settings.size;
  try { localStorage.setItem('hashiya-theme', S.settings.theme); } catch { /* ignore */ }
  document.title = `${t('appName')}: ${t('appTagline')}`;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  fillStaticSelects();
}

async function saveSetting(key, value) {
  S.settings[key] = value;
  try { await db.setSetting(key, value); } catch (e) { handleStorageError(e); }
}

function fillSelect(sel, options, value) {
  sel.replaceChildren(...options.map(([v, label]) => h('option', { value: v }, label)));
  if (value != null) sel.value = String(value);
}

function classOptions() { return [['', t('classNotSet')], ...Array.from({ length: 12 }, (_, i) => [String(i + 1), classLabel(String(i + 1))])]; }
function subjectOptions() { return SUBJECTS.map((s) => [s, subjectName(s)]); }
function languageOptions() { return LANGUAGES.map((l) => [l, languageName(l)]); }

function fillStaticSelects() {
  fillSelect($('speed'), SPEEDS.map((s) => [String(s), s === 1 ? t('speedNormal') : t('speedX', { n: s.toLocaleString(lang() === 'hi' ? 'hi-IN' : 'en-IN') })]), String(clampSpeed(S.settings.speed)));
  if (![...$('speed').options].some((o) => o.value === String(clampSpeed(S.settings.speed)))) $('speed').value = '1';
  const sleepVal = $('sleep').value || '0';
  fillSelect($('sleep'), SLEEP_OPTIONS.map((m) => [String(m), m === 0 ? t('sleepOff') : m === -1 ? t('sleepEndChapter') : t('sleepMinutes', { n: m })]), sleepVal);
  fillSelect($('set-theme'), [['system', t('themeSystem')], ['light', t('themeLight')], ['dark', t('themeDark')]], S.settings.theme);
  fillSelect($('set-size'), [['normal', t('sizeNormal')], ['large', t('sizeLarge')], ['xlarge', t('sizeXLarge')]], S.settings.size);
  $('set-language').value = S.settings.lang;
  for (const pre of ['book', 'edit']) {
    const keep = (id) => $(id).value;
    const c = keep(`${pre}-class`); const s = keep(`${pre}-subject`); const l = keep(`${pre}-language`);
    fillSelect($(`${pre}-class`), classOptions(), c || '');
    fillSelect($(`${pre}-subject`), subjectOptions(), s || 'other');
    fillSelect($(`${pre}-language`), languageOptions(), l || 'english');
  }
}

// ---------- Engine ----------

const engine = new Engine($('book-audio'), $('note-audio'), {
  loadChapterBlob: async (ch) => {
    if (!ch || !ch.audioId) return null;
    const row = await db.get('audio', ch.audioId);
    return row ? row.blob : null;
  },
  loadNoteBlob: async (note) => {
    if (!note || !note.audioId) return null;
    const pending = S.pending.find((p) => p.note.audioId === note.audioId);
    if (pending) return pending.blob;
    const row = await db.get('noteAudio', note.audioId);
    return row ? row.blob : null;
  },
  saveProgress: (bookId, chapterId, time) => {
    const p = { bookId, chapterId, time, updatedAt: Date.now() };
    S.progress.set(bookId, p);
    db.put('progress', p).catch(() => {});
    db.setSetting('lastBookId', bookId).catch(() => {});
  },
  settings: () => S.settings,
  albumText: (book) => (book ? bookLine(book) : ''),
});
window.__hashiya.engine = engine;

engine.addEventListener('state', () => { updatePlayerControls(); logEvent('state', engine.mode); });
engine.addEventListener('time', () => updateTimeDisplay());
engine.addEventListener('chapter', () => { renderPlayer(); });
engine.addEventListener('noteplay', (e) => {
  const n = e.detail.note;
  logEvent('noteplay', n.id);
  $('note-panel').hidden = false;
  $('note-panel-text').textContent = t('notePlaying', { where: formatSpoken(n.time, lang()) });
  updatePlayerControls();
});
engine.addEventListener('notedone', () => { $('note-panel').hidden = true; logEvent('notedone'); updatePlayerControls(); });
engine.addEventListener('bookmarkpassed', (e) => logEvent('bookmarkpassed', e.detail.notes.map((n) => n.id)));
engine.addEventListener('bookend', () => announce(t('endOfBook')));
engine.addEventListener('bookstart', () => announce(t('startOfBook')));
engine.addEventListener('sleep', () => updateSleepStatus());
engine.addEventListener('sleepstopped', () => { $('sleep').value = '0'; updateSleepStatus(); logEvent('sleepstopped'); });
engine.addEventListener('error', (e) => {
  const { code, chapter, note } = e.detail;
  if (code === 'cannotPlay') showError(t('errCannotPlay', { name: chapter ? chapter.title : '' }), chapter ? [{ label: t('replaceAudio'), run: () => startReplace(chapter.id) }] : []);
  else if (code === 'missingAudio') showError(t('errMissingAudio', { name: chapter ? chapter.title : '' }), chapter ? [{ label: t('replaceAudio'), run: () => startReplace(chapter.id) }] : []);
  else if (code === 'noteCannotPlay') showError(t('errNoteCannotPlay', { where: note ? whereText(note) : '' }));
  else if (code === 'tapToPlay') showError(t('errTapToPlay'), [], { sound: false });
});

// ---------- Loading data ----------

async function loadAll() {
  const [books, chapters, notes, progress] = await Promise.all([db.getAll('books'), db.getAll('chapters'), db.getAll('notes'), db.getAll('progress')]);
  S.books = books;
  S.chapters = chapters;
  S.notes = notes;
  S.progress = new Map(progress.map((p) => [p.bookId, p]));
}

async function loadSettings() {
  const defLang = (navigator.language || '').toLowerCase().startsWith('hi') ? 'hi' : 'en';
  for (const k of Object.keys(S.settings)) {
    S.settings[k] = await db.getSetting(k, k === 'lang' ? defLang : S.settings[k]);
  }
}

async function purgeOldDeleted() {
  const old = S.notes.filter((n) => n.deletedAt && Date.now() - n.deletedAt > 30 * DAY);
  if (!old.length) return;
  const ops = [];
  for (const n of old) { ops.push({ store: 'notes', del: n.id }); if (n.audioId) ops.push({ store: 'noteAudio', del: n.audioId }); }
  try { await db.writeAll(ops); S.notes = S.notes.filter((n) => !old.includes(n)); } catch { /* try next time */ }
}

// ---------- Views ----------

const VIEWS = ['library', 'import', 'book', 'player', 'notes', 'settings'];
const NAV_FOR = { library: 'library', import: 'library', book: 'library', player: 'player', notes: 'notes', settings: 'settings' };

function show(view, { focus = true, focusEl = null } = {}) {
  S.view = view;
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
  document.querySelectorAll('#mainnav [data-nav]').forEach((b) => {
    if (b.dataset.nav === NAV_FOR[view]) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (view === 'library') renderLibrary();
  if (view === 'book') renderBook();
  if (view === 'player') renderPlayer();
  if (view === 'notes') renderNotes();
  if (view === 'settings') renderSettings();
  if (focus) {
    const target = focusEl || $(`view-${view}`).querySelector('h2');
    if (target) target.focus();
  }
}

// ---------- Library ----------

function renderLibrary() {
  const box = $('continue-box');
  box.replaceChildren();
  const lastId = S.lastBookId;
  const last = lastId && bookById(lastId);
  const prog = last && S.progress.get(last.id);
  const ch = prog && chapterById(prog.chapterId);
  if (last && ch) {
    box.append(h('p', {}, h('button', {
      type: 'button', class: 'btn big primary', id: 'btn-continue',
      onclick: () => openBookInPlayer(last.id, { chapterId: ch.id, time: prog.time, autoplay: true }),
    }, h('span', { class: 'ico', 'aria-hidden': 'true' }, '▶'), ' ', t('continueListening', { book: last.title, chapter: ch.title, time: formatSpoken(prog.time, lang()) }))));
  }
  const list = $('book-list');
  list.replaceChildren();
  if (!S.books.length) {
    list.append(h('p', { class: 'card' }, t('libraryEmpty')));
    return;
  }
  for (const group of groupBooksByClass(S.books)) {
    const hid = `grp-${group.classLevel || 'none'}`;
    const sec = h('section', { class: 'book-group', 'aria-labelledby': hid },
      h('h3', { id: hid }, group.classLevel ? classLabel(group.classLevel) : t('classNotSet')));
    const ul = h('ul', { class: 'item-list' });
    for (const b of group.books) {
      const chs = chaptersOf(b.id);
      const nNotes = liveNotesOf(b.id).length;
      const missing = chs.filter((c) => !c.audioId).length;
      const meta = [subjectName(b.subject), languageName(b.language), t('nChapters', { n: chs.length }), t('nNotes', { n: nNotes })];
      if (missing) meta.push(t('nMissingAudio', { n: missing }));
      ul.append(h('li', {}, h('button', {
        type: 'button', class: 'btn book-btn', 'data-book': b.id,
        onclick: () => { S.openBookId = b.id; S.arranging = false; show('book'); },
      }, h('span', {}, h('strong', {}, b.title), h('span', { class: 'visually-hidden' }, STOP()), h('br'), h('span', { class: 'item-meta' }, meta.join(', '))))));
    }
    sec.append(ul);
    list.append(sec);
  }
}

// ---------- Import ----------

function isAudioFile(f) {
  return (f.type && f.type.startsWith('audio/')) || AUDIO_EXT.test(f.name) || f.type === 'video/webm';
}
function isZip(f) { return /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed'; }

const MIME_BY_EXT = { mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm' };
const mimeFor = (name) => MIME_BY_EXT[(String(name).split('.').pop() || '').toLowerCase()] || '';

async function prepareImport(fileList, targetBookId = null) {
  const files = [...fileList];
  if (!files.length) return;
  announce(t('readingFiles'));
  const items = [];
  const skipped = [];
  let guess = {};
  for (const f of files.filter(isZip)) {
    try {
      const entries = (await listZipEntries(f)).filter((e) => !e.isDir);
      const byName = new Map(entries.map((e) => [e.name, e]));
      const plan = await planDaisyChapters(entries.map((e) => e.name), (p) => extractZipText(f, byName.get(p)));
      if (!plan.chapters.length) { skipped.push({ name: f.name, why: 'noAudioInZip' }); continue; }
      if (!guess.title) guess = guessBookDetails(f.name);
      for (const c of plan.chapters) {
        const entry = byName.get(c.path);
        items.push({ name: c.path.split('/').pop(), title: c.title, size: entry.size, getBlob: () => extractZipEntry(f, entry, mimeFor(c.path)) });
      }
    } catch (e) {
      const code = e instanceof ZipError ? e.code : 'damaged';
      skipped.push({ name: f.name, why: code === 'noDecompress' ? 'zipNoDecompress' : 'zipDamaged' });
    }
  }
  const audioFiles = sortFilesForChapters(files.filter((f) => !isZip(f) && isAudioFile(f)));
  for (const f of files) if (!isZip(f) && !isAudioFile(f)) skipped.push({ name: f.name, why: /\.rar$/i.test(f.name) ? 'rar' : 'notAudio' });
  for (const f of audioFiles) items.push({ name: f.name, title: cleanTitle(f.name), size: f.size, getBlob: async () => f });
  if (!guess.title && audioFiles.length) {
    guess = guessBookDetails(audioFiles[0].name);
    const cls = guessClass(audioFiles.map((f) => f.name).join(' '));
    if (cls) guess.classLevel = cls;
    if (audioFiles.length > 1) delete guess.title; // a chapter name is not a book name
  }
  if (!items.length) {
    showError(skippedText(skipped) || t('errNoAudio'));
    return;
  }
  S.importItems = items;
  S.importSkipped = skipped;
  S.importMatched = null;
  if (!targetBookId) {
    // Files that belong to a book whose audio was removed (or that came from a backup)
    // go back into that book, so its notes work again.
    const names = new Set(items.map((it) => it.name));
    let best = null; let bestCount = 0;
    for (const b of S.books) {
      const count = chaptersOf(b.id).filter((c) => !c.audioId && c.fileName && names.has(c.fileName)).length;
      if (count > bestCount) { best = b; bestCount = count; }
    }
    if (best) { targetBookId = best.id; S.importMatched = best.id; }
  }
  renderImport(guess, targetBookId);
  show('import');
}

function skippedText(skipped) {
  if (!skipped.length) return '';
  const why = (s) => t(`skip_${s.why}`);
  return t('skippedFiles', { n: skipped.length, list: skipped.map((s) => `${s.name}: ${why(s)}`).join(STOP()) });
}

function renderImport(guess = {}, targetBookId = null) {
  const items = S.importItems;
  const total = items.reduce((a, b) => a + (b.size || 0), 0);
  let summary = t('importSummary', { n: items.length, size: formatBytes(total, lang()) });
  if (S.importSkipped.length) summary += ` ${skippedText(S.importSkipped)}`;
  if (S.importMatched && bookById(S.importMatched)) summary += ` ${t('importMatched', { book: bookById(S.importMatched).title })}`;
  $('import-summary').textContent = summary;
  $('import-list').replaceChildren(...items.map((it) => h('li', {}, it.title)));
  const hasBooks = S.books.length > 0;
  $('target-existing-wrap').hidden = !hasBooks;
  fillSelect($('import-book'), [...S.books].sort((a, b) => naturalCompare(a.title, b.title)).map((b) => [b.id, `${b.title} (${bookLine(b)})`]), targetBookId || (S.books[0] && S.books[0].id));
  const useExisting = !!targetBookId && hasBooks;
  $('target-existing').checked = useExisting;
  $('target-new').checked = !useExisting;
  updateImportTarget();
  $('book-title').value = guess.title || '';
  fillSelect($('book-class'), classOptions(), guess.classLevel || '');
  fillSelect($('book-subject'), subjectOptions(), guess.subject || 'other');
  fillSelect($('book-language'), languageOptions(), guess.language || (S.settings.lang === 'hi' ? 'hindi' : 'english'));
  $('import-progress-wrap').hidden = true;
  $('btn-import-go').disabled = false;
  $('btn-import-go').textContent = t('importGoN', { n: items.length });
}

function updateImportTarget() {
  const existing = $('target-existing').checked;
  $('import-existing').hidden = !existing;
  $('import-new').hidden = existing;
}

function probeDuration(blob) {
  return new Promise((resolve) => {
    const a = document.createElement('audio');
    const url = URL.createObjectURL(blob);
    let done = false;
    const finish = (val) => { if (done) return; done = true; URL.revokeObjectURL(url); a.removeAttribute('src'); resolve(val); };
    a.preload = 'metadata';
    a.addEventListener('loadedmetadata', () => finish(Number.isFinite(a.duration) ? a.duration : 0));
    a.addEventListener('error', () => finish(null));
    setTimeout(() => finish(0), 15000);
    a.src = url;
  });
}

async function runImport(ev) {
  ev.preventDefault();
  const items = S.importItems;
  if (!items.length) return;
  let book;
  if ($('target-existing').checked) {
    book = bookById($('import-book').value);
  } else {
    const title = $('book-title').value.trim();
    if (!title) {
      showError(t('errNeedTitle'), [], { sound: false });
      $('book-title').focus();
      return;
    }
    book = { id: newId('book'), title, classLevel: $('book-class').value, subject: $('book-subject').value, language: $('book-language').value, createdAt: Date.now() };
    try { await db.put('books', book); } catch (e) { handleStorageError(e); return; }
    S.books.push(book);
  }
  if (!book) return;
  hideBanner();
  db.requestPersist();
  $('btn-import-go').disabled = true;
  const prog = $('import-progress');
  $('import-progress-wrap').hidden = false;
  prog.max = items.length;
  prog.value = 0;
  announce(t('importStarted', { n: items.length }));
  const existing = chaptersOf(book.id);
  let order = existing.length ? Math.max(...existing.map((c) => c.order)) + 1 : 0;
  let added = 0; const failed = []; let stoppedFull = false;
  for (const it of items) {
    let blob;
    try { blob = await it.getBlob(); } catch { failed.push(it.title); prog.value++; continue; }
    const duration = await probeDuration(blob);
    if (duration === null) { failed.push(it.title); prog.value++; continue; }
    const audioId = newId('audio');
    // A chapter that lost its audio (after "remove audio" or a restore) gets it back.
    const orphan = chaptersOf(book.id).find((c) => !c.audioId && c.fileName && c.fileName === it.name);
    const chapter = orphan
      ? { ...orphan, audioId, size: blob.size, mimeType: blob.type, duration }
      : { id: newId('ch'), bookId: book.id, title: it.title, order: order++, fileName: it.name, size: blob.size, mimeType: blob.type, duration, audioId };
    try {
      await db.writeAll([{ store: 'audio', put: { id: audioId, blob } }, { store: 'chapters', put: chapter }]);
      if (orphan) S.chapters = S.chapters.map((c) => (c.id === orphan.id ? chapter : c)); else S.chapters.push(chapter);
      added++;
    } catch (e) {
      if (e.code === 'full') { stoppedFull = true; break; }
      failed.push(it.title);
    }
    prog.value++;
  }
  S.importItems = [];
  S.openBookId = book.id;
  S.arranging = false;
  if (engine.book && engine.book.id === book.id) engine.updateChapters(chaptersOf(book.id));
  show('book');
  if (stoppedFull) {
    showError(t('errImportFull', { added, total: items.length }), [{ label: t('goToSettings'), run: () => show('settings') }]);
  } else if (failed.length) {
    showError(t('errImportSomeFailed', { added, n: failed.length, list: failed.join(', ') }));
  } else {
    announce(t('importDone', { n: added, book: book.title }));
  }
}

// ---------- Book page ----------

function renderBook() {
  const book = bookById(S.openBookId);
  if (!book) { show('library'); return; }
  const chs = chaptersOf(book.id);
  $('h-book').textContent = book.title;
  $('book-details').textContent = [bookLine(book), t('nChapters', { n: chs.length }), t('nNotes', { n: liveNotesOf(book.id).length })].filter(Boolean).join(STOP());
  const prog = S.progress.get(book.id);
  const pch = prog && chapterById(prog.chapterId);
  $('btn-book-play').textContent = pch ? t('continueFrom', { chapter: pch.title, time: formatSpoken(prog.time, lang()) }) : t('playFromStart');
  $('btn-book-play').disabled = !chs.length;
  $('btn-book-arrange').setAttribute('aria-pressed', String(S.arranging));
  $('btn-book-arrange').textContent = S.arranging ? t('arrangeDone') : t('arrangeChapters');
  const ol = $('chapter-list');
  ol.replaceChildren();
  if (!chs.length) ol.append(h('li', {}, t('noChapters')));
  chs.forEach((c, i) => {
    const nNotes = liveNotesOf(book.id).filter((n) => n.chapterId === c.id).length;
    const meta = [];
    if (c.duration) meta.push(formatSpoken(c.duration, lang()));
    meta.push(t('nNotes', { n: nNotes }));
    if (!c.audioId) meta.push(t('audioMissing'));
    const acts = [h('button', { type: 'button', class: 'btn', 'aria-label': `${t('play')}: ${c.title}`, 'data-act': 'play', onclick: () => openBookInPlayer(book.id, { chapterId: c.id, time: 0, autoplay: true }) }, t('play'))];
    if (!c.audioId) acts.push(h('button', { type: 'button', class: 'btn', 'aria-label': `${t('replaceAudio')}: ${c.title}`, onclick: () => startReplace(c.id) }, t('addAudio')));
    if (S.arranging) {
      acts.push(
        h('button', { type: 'button', class: 'btn', 'aria-label': `${t('moveUp')}: ${c.title}`, 'aria-disabled': i === 0 ? 'true' : null, 'data-act': 'up', onclick: () => moveChapter(book.id, i, -1) }, t('moveUp')),
        h('button', { type: 'button', class: 'btn', 'aria-label': `${t('moveDown')}: ${c.title}`, 'aria-disabled': i === chs.length - 1 ? 'true' : null, 'data-act': 'down', onclick: () => moveChapter(book.id, i, 1) }, t('moveDown')),
        h('button', { type: 'button', class: 'btn', 'aria-label': `${t('rename')}: ${c.title}`, onclick: () => renameChapter(c.id) }, t('rename')),
      );
      if (c.audioId) acts.push(h('button', { type: 'button', class: 'btn', 'aria-label': `${t('replaceAudio')}: ${c.title}`, onclick: () => startReplace(c.id) }, t('replaceAudio')));
      acts.push(h('button', { type: 'button', class: 'btn danger', 'aria-label': `${t('deleteChapter')}: ${c.title}`, onclick: () => deleteChapter(c.id) }, t('deleteChapter')));
    }
    ol.append(h('li', { 'data-chapter': c.id },
      h('p', { class: 'item-title' }, `${i + 1}. ${c.title}`),
      h('p', { class: 'item-meta' }, meta.join(', ')),
      h('div', { class: 'actions' }, acts)));
  });
}

async function moveChapter(bookId, index, delta) {
  const list = chaptersOf(bookId);
  const moved = moveItem(list, index, delta);
  if (!moved) { announce(delta < 0 ? t('alreadyFirst') : t('alreadyLast')); return; }
  try {
    await db.writeAll(moved.map((c) => ({ store: 'chapters', put: c })));
  } catch (e) { handleStorageError(e); return; }
  S.chapters = S.chapters.filter((c) => c.bookId !== bookId).concat(moved);
  if (engine.book && engine.book.id === bookId) engine.updateChapters(chaptersOf(bookId));
  const ch = moved[index + delta];
  renderBook();
  announce(t('movedTo', { name: ch.title, n: index + delta + 1 }));
  const btn = document.querySelector(`[data-chapter="${ch.id}"] [data-act="${delta < 0 ? 'up' : 'down'}"]`);
  const fallback = document.querySelector(`[data-chapter="${ch.id}"] [data-act="${delta < 0 ? 'down' : 'up'}"]`);
  (btn && btn.getAttribute('aria-disabled') !== 'true' ? btn : fallback || btn)?.focus();
}

async function renameChapter(id) {
  const ch = chapterById(id);
  if (!ch) return;
  const li = document.querySelector(`[data-chapter="${id}"]`);
  const inputId = `rename-${id}`;
  const form = h('form', { class: 'card', novalidate: true },
    h('div', { class: 'field' }, h('label', { for: inputId }, t('newName')), h('input', { type: 'text', id: inputId, value: ch.title, autocomplete: 'off' })),
    h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('save')), h('button', { type: 'button', class: 'btn secondary', onclick: () => { renderBook(); focusChapter(id); } }, t('cancel'))));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $(inputId).value.trim();
    if (!title) { $(inputId).focus(); return; }
    const updated = { ...ch, title };
    try { await db.put('chapters', updated); } catch (err) { handleStorageError(err); return; }
    S.chapters = S.chapters.map((c) => (c.id === id ? updated : c));
    if (engine.book && engine.book.id === ch.bookId) engine.updateChapters(chaptersOf(ch.bookId));
    renderBook();
    announce(t('renamed', { name: title }));
    focusChapter(id);
  });
  li.append(form);
  $(inputId).focus();
  $(inputId).select();
}

function focusChapter(id) {
  const b = document.querySelector(`[data-chapter="${id}"] button`);
  if (b) b.focus();
}

async function deleteChapter(id) {
  const ch = chapterById(id);
  if (!ch) return;
  const notes = S.notes.filter((n) => n.chapterId === id);
  if (!window.confirm(t('confirmDeleteChapter', { name: ch.title, n: notes.filter((n) => !n.deletedAt).length }))) return;
  const ops = [{ store: 'chapters', del: id }];
  if (ch.audioId) ops.push({ store: 'audio', del: ch.audioId });
  for (const n of notes) { ops.push({ store: 'notes', del: n.id }); if (n.audioId) ops.push({ store: 'noteAudio', del: n.audioId }); }
  const rest = chaptersOf(ch.bookId).filter((c) => c.id !== id).map((c, i) => ({ ...c, order: i }));
  rest.forEach((c) => ops.push({ store: 'chapters', put: c }));
  try { await db.writeAll(ops); } catch (e) { handleStorageError(e); return; }
  const wasOpen = engine.chapter && engine.chapter.id === id;
  S.chapters = S.chapters.filter((c) => c.bookId !== ch.bookId).concat(rest);
  S.notes = S.notes.filter((n) => n.chapterId !== id);
  if (engine.book && engine.book.id === ch.bookId) {
    if (wasOpen) { engine.pause(); if (rest.length) await engine.openBook(bookById(ch.bookId), rest, liveNotesOf(ch.bookId)); }
    else engine.updateChapters(rest);
    engine.setNotes(liveNotesOf(ch.bookId));
  }
  renderBook();
  announce(t('chapterDeleted', { name: ch.title }));
  $('h-chapters').setAttribute('tabindex', '-1');
  $('h-chapters').focus();
}

function startReplace(chapterId) {
  S.replaceChapterId = chapterId;
  $('replace-input').value = '';
  $('replace-input').click();
}

async function replaceAudio(file) {
  const ch = chapterById(S.replaceChapterId);
  if (!ch || !file) return;
  const duration = await probeDuration(file);
  if (duration === null) { showError(t('errCannotPlay', { name: file.name })); return; }
  const audioId = newId('audio');
  const updated = { ...ch, audioId, fileName: file.name, size: file.size, mimeType: file.type, duration };
  const ops = [{ store: 'audio', put: { id: audioId, blob: file } }, { store: 'chapters', put: updated }];
  if (ch.audioId) ops.push({ store: 'audio', del: ch.audioId });
  try { await db.writeAll(ops); } catch (e) { handleStorageError(e); return; }
  S.chapters = S.chapters.map((c) => (c.id === ch.id ? updated : c));
  hideBanner();
  if (engine.chapter && engine.chapter.id === ch.id) {
    engine.updateChapters(chaptersOf(ch.bookId));
    await engine.loadChapter(engine.index, engine.time, false);
  }
  if (S.view === 'book') renderBook();
  if (S.view === 'player') renderPlayer();
  announce(t('audioReplaced', { name: ch.title }));
}

async function removeBookAudio() {
  const book = bookById(S.openBookId);
  if (!book) return;
  if (!window.confirm(t('confirmRemoveAudio', { name: book.title }))) return;
  const chs = chaptersOf(book.id);
  const ops = [];
  const updated = chs.map((c) => { if (c.audioId) ops.push({ store: 'audio', del: c.audioId }); return { ...c, audioId: null, size: 0 }; });
  updated.forEach((c) => ops.push({ store: 'chapters', put: c }));
  try { await db.writeAll(ops); } catch (e) { handleStorageError(e); return; }
  S.chapters = S.chapters.filter((c) => c.bookId !== book.id).concat(updated);
  if (engine.book && engine.book.id === book.id) { engine.pause(); engine.updateChapters(updated); await engine.loadChapter(engine.index, 0, false); hideBanner(); }
  renderBook();
  announce(t('audioRemoved', { name: book.title }));
}

async function deleteBook() {
  const book = bookById(S.openBookId);
  if (!book) return;
  const notes = S.notes.filter((n) => n.bookId === book.id);
  if (!window.confirm(t('confirmDeleteBook', { name: book.title, n: notes.filter((n) => !n.deletedAt).length }))) return;
  const ops = [{ store: 'books', del: book.id }, { store: 'progress', del: book.id }];
  for (const c of chaptersOf(book.id)) { ops.push({ store: 'chapters', del: c.id }); if (c.audioId) ops.push({ store: 'audio', del: c.audioId }); }
  for (const n of notes) { ops.push({ store: 'notes', del: n.id }); if (n.audioId) ops.push({ store: 'noteAudio', del: n.audioId }); }
  try { await db.writeAll(ops); } catch (e) { handleStorageError(e); return; }
  if (engine.book && engine.book.id === book.id) { engine.pause(); engine.book = null; engine.chapters = []; engine.index = -1; engine.el.removeAttribute('src'); engine.mode = 'idle'; }
  S.books = S.books.filter((b) => b.id !== book.id);
  S.chapters = S.chapters.filter((c) => c.bookId !== book.id);
  S.notes = S.notes.filter((n) => n.bookId !== book.id);
  S.progress.delete(book.id);
  show('library');
  announce(t('bookDeleted', { name: book.title }));
}

function toggleBookEdit(open) {
  const book = bookById(S.openBookId);
  const form = $('book-edit-form');
  form.hidden = !open;
  $('btn-book-edit').setAttribute('aria-expanded', String(open));
  if (open && book) {
    $('edit-title').value = book.title;
    fillSelect($('edit-class'), classOptions(), book.classLevel || '');
    fillSelect($('edit-subject'), subjectOptions(), book.subject || 'other');
    fillSelect($('edit-language'), languageOptions(), book.language || 'english');
    $('edit-title').focus();
  }
}

async function saveBookEdit(e) {
  e.preventDefault();
  const book = bookById(S.openBookId);
  const title = $('edit-title').value.trim();
  if (!book) return;
  if (!title) { showError(t('errNeedTitle'), [], { sound: false }); $('edit-title').focus(); return; }
  const updated = { ...book, title, classLevel: $('edit-class').value, subject: $('edit-subject').value, language: $('edit-language').value };
  try { await db.put('books', updated); } catch (err) { handleStorageError(err); return; }
  S.books = S.books.map((b) => (b.id === book.id ? updated : b));
  if (engine.book && engine.book.id === book.id) engine.book = updated;
  toggleBookEdit(false);
  renderBook();
  announce(t('saved'));
  $('h-book').focus();
}

// ---------- Player ----------

async function openBookInPlayer(bookId, { chapterId = null, time = 0, autoplay = false } = {}) {
  const book = bookById(bookId);
  if (!book) return;
  const chs = chaptersOf(bookId);
  if (!chs.length) { showError(t('errNoChapters')); return; }
  hideBanner();
  S.lastBookId = bookId;
  db.setSetting('lastBookId', bookId).catch(() => {});
  show('player', { focus: false });
  await engine.openBook(book, chs, liveNotesOf(bookId), { chapterId, time, autoplay: false });
  renderPlayer();
  $('btn-play').focus();
  if (autoplay) {
    // A short pause lets the screen reader say the button name before the book starts.
    const tok = ++S.autoplayToken;
    await sleep(700);
    if (tok === S.autoplayToken && engine.mode === 'paused' && !S.recording) await engine.play();
  }
}

function renderPlayer() {
  const has = !!engine.chapter;
  $('player-empty').hidden = has;
  $('player-main').hidden = !has;
  if (!has) return;
  $('np-book').textContent = `${engine.book.title} (${bookLine(engine.book)})`;
  $('np-chapter').textContent = `${engine.chapter.title}${STOP()}${chapterPosition(engine.chapter)}`;
  $('auto-notes').checked = !!S.settings.autoNotes;
  $('speed').value = String(clampSpeed(S.settings.speed));
  updatePlayerControls();
  updateTimeDisplay(true);
  updateSleepStatus();
  renderPending();
}

function updatePlayerControls() {
  const mode = engine.mode;
  const inNote = mode === 'note';
  const playing = mode === 'playing' || (inNote && !engine.notePaused);
  const label = inNote ? (engine.notePaused ? t('resumeNote') : t('pauseNote')) : (playing ? t('pause') : t('play'));
  $('play-label').textContent = label;
  $('play-ico').textContent = playing ? '⏸' : '▶';
  $('note-panel').hidden = !inNote;
  const rec = !!S.recording;
  const recHere = rec && S.recording.kind === 'new';
  const btn = $('btn-record');
  btn.classList.toggle('recording', recHere);
  $('record-label').textContent = recHere ? t('stopAndSave') : t('recordNote');
  $('btn-cancel-record').hidden = !recHere;
  for (const id of ['btn-prev', 'btn-back', 'btn-fwd', 'btn-next', 'btn-play', 'btn-bookmark']) {
    const b = $(id);
    if (rec) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
  }
  if (!recHere) $('rec-timer').textContent = '';
}

let lastSeekUpdate = 0;
function updateTimeDisplay(force = false) {
  if (!engine.chapter) return;
  const d = engine.duration;
  const tm = engine.time;
  $('np-time').textContent = formatClock(tm);
  $('np-duration').textContent = formatClock(d);
  const seek = $('seek');
  if (document.activeElement !== seek && (force || Date.now() - lastSeekUpdate > 900)) {
    lastSeekUpdate = Date.now();
    seek.max = String(Math.max(0, Math.floor(d)));
    seek.value = String(Math.floor(tm));
    seek.setAttribute('aria-valuetext', t('timeOf', { time: formatSpoken(tm, lang()), total: formatSpoken(d, lang()) }));
  }
}

function updateSleepStatus() {
  const el = $('sleep-status');
  if (engine.sleepEndOfChapter) el.textContent = t('sleepAtEnd');
  else if (engine.sleepEndAt) el.textContent = t('sleepLeft', { time: formatClock(engine.sleepRemainingMs() / 1000) });
  else el.textContent = '';
}
setInterval(() => { if (engine.sleepEndAt && S.view === 'player') updateSleepStatus(); }, 1000);

function whereAmI() {
  if (!engine.chapter) { announce(t('playerEmpty'), { force: true }); return; }
  const chNotes = liveNotesOf(engine.book.id).filter((n) => n.chapterId === engine.chapter.id);
  const next = nextNoteAfter(chNotes, engine.time);
  let msg = t('whereText', {
    book: engine.book.title, chapter: engine.chapter.title, pos: chapterPosition(engine.chapter),
    time: formatSpoken(engine.time, lang()), total: formatSpoken(engine.duration, lang()),
    speed: clampSpeed(S.settings.speed),
  });
  msg += ' ' + (next ? t('nextNoteAt', { time: formatSpoken(next.time, lang()) }) : t('noMoreNotesHere'));
  announce(msg, { force: true });
}

function guard(fn) {
  return (...args) => {
    S.autoplayToken++; // the student acted, so a pending automatic start is cancelled
    if (S.recording) { announce(t('finishRecordingFirst'), { force: true }); return; }
    return fn(...args);
  };
}

// ---------- Recording ----------

const recorder = new NoteRecorder();
window.__hashiya.recorder = recorder;

/** While a note is recorded, hold a lock so another open copy of the app knows not to "recover" it. */
function holdRecordingLock(draftId) {
  if (!navigator.locks) return () => {};
  let release;
  const held = new Promise((r) => { release = r; });
  navigator.locks.request(`hashiya-rec-${draftId}`, () => held).catch(() => {});
  return release;
}
async function recordingLocksHeld() {
  try { return navigator.locks ? new Set(((await navigator.locks.query()).held || []).map((l) => l.name)) : null; } catch { return null; }
}
let recTimer = null;

async function startRecording({ kind = 'new', noteId = null, button = null } = {}) {
  if (S.recording) return;
  if (kind === 'new' && !engine.chapter) { showError(t('errNoBook'), [{ label: t('goToLibrary'), run: () => show('library') }]); return; }
  if (!recordingSupported()) { showError(t(window.isSecureContext ? 'errRecordUnsupported' : 'errMicInsecure')); return; }
  const est = await db.storageEstimate();
  if (est && est.quota && est.quota - est.usage < 2 * 1024 * 1024) {
    showError(t('errStorageLow'), [{ label: t('goToSettings'), run: () => show('settings') }]);
    return;
  }
  let ctx;
  if (kind === 'new') ctx = engine.beginRecording();
  else {
    const n = S.notes.find((x) => x.id === noteId);
    if (!n) return;
    engine.stopNotes(false);
    const wasPlaying = engine.mode === 'playing';
    if (wasPlaying) engine.pause();
    ctx = { wasPlaying: false, chapterId: n.chapterId, time: n.time };
  }
  const bookId = kind === 'new' ? engine.book.id : S.notes.find((x) => x.id === noteId).bookId;
  S.recording = { kind, noteId, button, ...ctx, bookId, starting: true };
  updatePlayerControls();
  if (S.view === 'notes') renderNotes(noteId);
  try {
    await recorder.open();
  } catch (e) {
    S.recording = null;
    if (kind === 'new') engine.endRecording(false);
    updatePlayerControls();
    if (S.view === 'notes') renderNotes(noteId);
    reportRecorderError(e);
    return;
  }
  if (!S.recording) { recorder.cancel(); return; } // cancelled during the permission prompt
  // A pause lets the screen reader finish saying the button's new name before the
  // beep, so its voice is not recorded. Then the rising beep means: speak now.
  await sleep(900);
  await playSound(engine.fx, 'recordStart');
  if (!S.recording) { recorder.cancel(); return; }
  const draftId = newId('draft');
  S.recording.draftId = draftId;
  S.recording.draftWrites = new Set();
  S.recording.releaseLock = holdRecordingLock(draftId);
  // Every second of audio goes to disk as it is made, so the note survives the app
  // closing, a phone call or the phone switching off.
  recorder.onchunk = (blob, seq) => {
    const w = db.put('draftChunks', { id: `${draftId}:${String(seq).padStart(5, '0')}`, draftId, seq, blob, at: Date.now() }).catch(() => {});
    const rec = S.recording;
    if (rec && rec.draftWrites) { rec.draftWrites.add(w); w.finally(() => rec.draftWrites.delete(w)); }
  };
  recorder.oninterrupt = () => { if (S.recording && !S.recording.starting) stopRecording({ interrupted: true }); };
  try { recorder.start(); } catch (e) {
    S.recording = null; if (kind === 'new') engine.endRecording(false); updatePlayerControls(); reportRecorderError(e); return;
  }
  db.put('drafts', { id: draftId, kind, noteId, bookId: S.recording.bookId, chapterId: S.recording.chapterId, time: S.recording.time, mimeType: recorder.mimeType, startedAt: Date.now() }).catch(() => {});
  S.recording.starting = false;
  logEvent('recordstart', { kind, noteId });
  clearInterval(recTimer);
  recTimer = setInterval(() => {
    const secs = recorder.elapsedSeconds();
    const txt = t('recordingFor', { time: formatClock(secs) });
    if (S.recording && S.recording.kind === 'new') $('rec-timer').textContent = txt;
    const lbl = document.querySelector('[data-rerecord-timer]');
    if (lbl) lbl.textContent = txt;
    if (secs >= MAX_NOTE_SECONDS) stopRecording({ auto: true });
  }, 500);
}

function reportRecorderError(e) {
  const code = e instanceof RecorderError ? e.code : 'failed';
  const map = { blocked: 'errMicBlocked', noMic: 'errMicMissing', busy: 'errMicBusy', insecure: 'errMicInsecure', unsupported: 'errRecordUnsupported', failed: 'errRecordFailed' };
  showError(t(map[code] || 'errRecordFailed'));
}

async function stopRecording({ auto = false, interrupted = false } = {}) {
  const r = S.recording;
  if (!r || r.stopping) return;
  if (r.starting) { cancelRecording(); return; }
  r.stopping = true;
  clearInterval(recTimer);
  const { blob, mimeType, duration } = await recorder.stop();
  S.recording = null;
  await Promise.allSettled([...(r.draftWrites || [])]);
  if (r.releaseLock) r.releaseLock();
  logEvent('recordstop', { size: blob.size, duration });
  if (!blob.size) {
    clearDraft(r.draftId);
    if (r.kind === 'new') engine.endRecording(false);
    updatePlayerControls();
    if (S.view === 'notes') renderNotes();
    showError(t('errNoteEmpty'));
    return;
  }
  const audioId = newId('na');
  let note;
  let previous = null;
  if (r.kind === 'new') {
    note = { id: newId('note'), bookId: r.bookId, chapterId: r.chapterId, time: r.time, type: 'voice', audioId, mimeType, duration, createdAt: Date.now() };
  } else {
    previous = S.notes.find((x) => x.id === r.noteId);
    note = { ...previous, type: 'voice', audioId, mimeType, duration, updatedAt: Date.now() };
  }
  const saved = await saveNote(note, blob, r.draftId);
  if (saved) {
    logEvent('notesaved', note.id);
    await playSound(engine.fx, 'saved');
    const where = whereText(note);
    if (interrupted) {
      showError(t('noteSavedInterrupted', { where }), [], { sound: false, info: true });
    } else if (r.kind === 'new') {
      announce(auto ? t('noteSavedAuto', { where }) : t('noteSaved', { where }));
    } else {
      // Keep the old recording until the student is sure, so re-record can be undone.
      setUndo(t('noteReRecorded', { where }), async () => {
        const ok = await writeOrReport([{ store: 'notes', put: previous }]);
        if (!ok) return;
        replaceNote(previous);
        db.del('noteAudio', audioId).catch(() => {});
        announce(t('reRecordUndone'));
      }, () => { if (previous.audioId && previous.audioId !== audioId) db.del('noteAudio', previous.audioId).catch(() => {}); });
    }
  }
  if (r.kind === 'new') {
    engine.endRecording(false);
    if (r.wasPlaying && S.settings.resumeAfterNote && saved && !interrupted) {
      await sleep(1200); // let "Note saved" be heard first
      if (!S.recording && engine.mode === 'paused') engine.play();
    }
  }
  updatePlayerControls();
  if (S.view === 'notes') renderNotes(r.noteId);
  if (S.view === 'book') renderBook();
}

function cancelRecording() {
  const r = S.recording;
  if (!r) return;
  clearInterval(recTimer);
  recorder.cancel();
  S.recording = null;
  if (r.releaseLock) r.releaseLock();
  if (r.draftId) Promise.allSettled([...(r.draftWrites || [])]).then(() => clearDraft(r.draftId));
  if (r.kind === 'new') engine.endRecording(false);
  updatePlayerControls();
  if (S.view === 'notes') renderNotes(r.noteId);
  announce(t('recordingCancelled'), { force: true });
  logEvent('recordcancel');
}

/** Remove a recording journal and its pieces. */
async function clearDraft(draftId) {
  if (!draftId) return;
  try {
    const chunks = await db.getAllBy('draftChunks', 'draftId', draftId);
    await db.writeAll([{ store: 'drafts', del: draftId }, ...chunks.map((c) => ({ store: 'draftChunks', del: c.id }))]);
  } catch { /* tried again at the next start */ }
}

/**
 * At start-up: turn any recording that was cut off (app closed, phone call, battery,
 * crash) into a saved note, so no note is ever lost without a word.
 */
async function recoverDrafts() {
  let drafts; let chunks;
  try { [drafts, chunks] = await Promise.all([db.getAll('drafts'), db.getAll('draftChunks')]); } catch { return; }
  const live = new Set(drafts.map((d) => d.id));
  const strays = chunks.filter((c) => !live.has(c.draftId) && Date.now() - (c.at || 0) > 60000);
  if (strays.length) db.writeAll(strays.map((c) => ({ store: 'draftChunks', del: c.id }))).catch(() => {});
  const recovered = []; const lost = [];
  const held = await recordingLocksHeld();
  for (const d of drafts) {
    const mine = chunks.filter((c) => c.draftId === d.id).sort((a, b) => a.seq - b.seq);
    const newest = Math.max(d.startedAt || 0, ...mine.map((c) => c.at || 0));
    // Skip a note still being recorded in another open copy of the app.
    if (held ? held.has(`hashiya-rec-${d.id}`) : Date.now() - newest < 8000) continue;
    const ch = chapterById(d.chapterId);
    if (!mine.length || !ch) { clearDraft(d.id); continue; }
    const blob = new Blob(mine.map((c) => c.blob), { type: d.mimeType || 'audio/webm' });
    const note = { id: newId('note'), bookId: ch.bookId, chapterId: ch.id, time: d.time || 0, type: 'voice', audioId: newId('na'), mimeType: d.mimeType || 'audio/webm', duration: mine.length, createdAt: d.startedAt || Date.now(), recovered: true };
    try {
      await db.writeAll([{ store: 'noteAudio', put: { id: note.audioId, blob, mimeType: note.mimeType } }, { store: 'notes', put: note }, { store: 'drafts', del: d.id }]);
      clearDraft(d.id);
      S.notes.push(note);
      recovered.push(note);
    } catch { lost.push(d); }
  }
  if (recovered.length) {
    logEvent('recovered', recovered.map((n) => n.id));
    showError(t('notesRecovered', { n: recovered.length, list: recovered.map(whereText).join(STOP()) }), [{ label: t('navNotes'), run: () => { hideBanner(); show('notes'); } }], { sound: false, info: true });
  }
}

/** Save a note and its audio. If saving fails the recording is kept and the student is told. */
async function saveNote(note, blob, draftId = null) {
  const ops = [{ store: 'noteAudio', put: { id: note.audioId, blob, mimeType: note.mimeType } }, { store: 'notes', put: note }];
  // The note and the end of its journal are written together: all or nothing.
  if (draftId) ops.push({ store: 'drafts', del: draftId });
  try {
    await db.writeAll(ops);
    replaceNote(note);
    if (draftId) clearDraft(draftId);
    return true;
  } catch (e) {
    S.pending.push({ note, blob, error: e.code, draftId });
    replaceNote(note);
    renderPending();
    const key = e.code === 'full' ? 'errNoteNotSavedFull' : 'errNoteNotSaved';
    showError(t(key, { where: whereText(note) }), [
      { label: t('tryAgain'), run: () => retryPending() },
      { label: t('downloadNote'), run: () => downloadPending(note.id) },
    ]);
    return false;
  }
}

function replaceNote(note) {
  const i = S.notes.findIndex((n) => n.id === note.id);
  if (i >= 0) S.notes[i] = note; else S.notes.push(note);
  if (engine.book && engine.book.id === note.bookId) engine.setNotes(liveNotesOf(note.bookId));
}

async function retryPending() {
  const list = [...S.pending];
  let ok = 0;
  for (const p of list) {
    try {
      const ops = [{ store: 'noteAudio', put: { id: p.note.audioId, blob: p.blob, mimeType: p.note.mimeType } }, { store: 'notes', put: p.note }];
      if (p.draftId) ops.push({ store: 'drafts', del: p.draftId });
      await db.writeAll(ops);
      if (p.draftId) clearDraft(p.draftId);
      S.pending = S.pending.filter((x) => x !== p);
      ok++;
    } catch { /* still failing */ }
  }
  renderPending();
  if (S.pending.length) showError(t('errStillNotSaved', { n: S.pending.length }), [{ label: t('tryAgain'), run: () => retryPending() }, { label: t('downloadNote'), run: () => downloadPending() }]);
  else { hideBanner(); announce(t('pendingSaved', { n: ok }), { force: true }); }
}

function downloadPending(noteId = null) {
  const list = noteId ? S.pending.filter((p) => p.note.id === noteId) : S.pending;
  for (const p of list) {
    const ext = /mp4|aac/.test(p.note.mimeType) ? 'm4a' : /ogg/.test(p.note.mimeType) ? 'ogg' : 'webm';
    const ch = chapterById(p.note.chapterId);
    const name = `note-${(ch ? ch.title : 'chapter').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40)}-${formatClock(p.note.time).replace(/:/g, '-')}.${ext}`;
    downloadBlob(p.blob, name);
  }
  announce(t('noteDownloaded'), { force: true });
}

function renderPending() {
  const box = $('pending-notes');
  box.replaceChildren();
  if (!S.pending.length) return;
  box.append(h('div', { class: 'card' },
    h('p', {}, t('pendingText', { n: S.pending.length })),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn primary', onclick: retryPending }, t('tryAgain')),
      h('button', { type: 'button', class: 'btn', onclick: () => downloadPending() }, t('downloadNote')))));
}

async function addBookmark() {
  if (!engine.chapter) { showError(t('errNoBook')); return; }
  const note = { id: newId('note'), bookId: engine.book.id, chapterId: engine.chapter.id, time: engine.time, type: 'bookmark', audioId: null, duration: 0, createdAt: Date.now() };
  const ok = await writeOrReport([{ store: 'notes', put: note }]);
  if (!ok) return;
  replaceNote(note);
  engine.handled.add(note.id);
  playSound(engine.fx, 'tick');
  logEvent('bookmarkadded', note.id);
  announce(t('bookmarkAdded', { where: whereText(note) }), { force: true });
}

async function writeOrReport(ops) {
  try { await db.writeAll(ops); return true; } catch (e) { handleStorageError(e); return false; }
}

function handleStorageError(e) {
  const code = e && e.code;
  if (code === 'full') showError(t('errStorageFull'), [{ label: t('goToSettings'), run: () => show('settings') }]);
  else if (code === 'unavailable') showError(t('errStorageUnavailable'));
  else showError(t('errSaveFailed'));
}

// ---------- Notes page ----------

function renderNotes(focusNoteId = null) {
  const sel = $('notes-filter');
  const prev = S.notesFilter;
  const opts = [['all', t('allBooks')]];
  if (engine.book) opts.unshift(['current', t('currentBook', { name: engine.book.title })]);
  for (const b of [...S.books].sort((a, c) => naturalCompare(a.title, c.title))) opts.push([`book:${b.id}`, b.title]);
  fillSelect(sel, opts, null);
  sel.value = opts.some(([v]) => v === prev) ? prev : opts[0][0];
  S.notesFilter = sel.value;
  let bookIds;
  if (sel.value === 'all') bookIds = [...S.books].sort((a, b) => naturalCompare(a.title, b.title)).map((b) => b.id);
  else if (sel.value === 'current') bookIds = engine.book ? [engine.book.id] : [];
  else bookIds = [sel.value.slice(5)];

  const wrap = $('notes-list');
  wrap.replaceChildren();
  let count = 0;
  for (const bookId of bookIds) {
    const book = bookById(bookId);
    if (!book) continue;
    const chs = chaptersOf(bookId);
    const notes = sortNotesInBookOrder(liveNotesOf(bookId), chs);
    if (!notes.length) continue;
    count += notes.length;
    const bsec = h('div', { class: 'book-notes' });
    if (bookIds.length > 1) bsec.append(h('h3', {}, book.title));
    let currentCh = null; let ul = null;
    for (const n of notes) {
      if (n.chapterId !== currentCh) {
        currentCh = n.chapterId;
        const ch = chapterById(n.chapterId);
        bsec.append(h(bookIds.length > 1 ? 'h4' : 'h3', {}, ch ? `${chs.indexOf(ch) + 1}. ${ch.title}` : t('unknownChapter')));
        ul = h('ul', { class: 'item-list' });
        bsec.append(ul);
      }
      ul.append(noteItem(n));
    }
    wrap.append(bsec);
  }
  $('notes-count').textContent = count ? t('notesCount', { n: count }) : t('noNotes');
  renderDeleted();
  if (focusNoteId) {
    const b = document.querySelector(`[data-note="${focusNoteId}"] button`);
    if (b) b.focus();
  }
}

function noteItem(n) {
  const where = whereText(n);
  const isVoice = n.type === 'voice';
  const reRec = S.recording && S.recording.kind === 'rerecord' && S.recording.noteId === n.id;
  const when = new Date(n.updatedAt || n.createdAt || Date.now()).toLocaleDateString(lang() === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long' });
  const meta = isVoice ? t('noteMetaVoice', { len: formatSpoken(Math.max(1, Math.round(n.duration || 0)), lang()), date: when }) : t('noteMetaMark', { date: when });
  const acts = [];
  if (isVoice) acts.push(h('button', { type: 'button', class: 'btn', 'aria-label': `${t('playNote')}: ${where}`, 'data-act': 'play', onclick: guard(() => engine.playNotes([n], { resume: true })) }, t('playNote')));
  acts.push(h('button', { type: 'button', class: 'btn', 'aria-label': `${t('goToPlace')}: ${where}`, 'data-act': 'go', onclick: guard(() => goToNote(n)) }, t('goToPlace')));
  if (reRec) {
    acts.push(h('button', { type: 'button', class: 'btn record recording', 'data-act': 'rerecord', onclick: () => stopRecording() }, t('stopAndSaveNew')));
    acts.push(h('button', { type: 'button', class: 'btn secondary', onclick: () => cancelRecording() }, t('cancelRecording')));
    acts.push(h('span', { class: 'rec-timer', 'aria-hidden': 'true', 'data-rerecord-timer': '' }, ''));
  } else {
    acts.push(h('button', { type: 'button', class: 'btn', 'aria-label': `${isVoice ? t('reRecord') : t('recordForBookmark')}: ${where}`, 'data-act': 'rerecord', onclick: guard((ev) => startRecording({ kind: 'rerecord', noteId: n.id, button: ev.currentTarget })) }, isVoice ? t('reRecord') : t('recordForBookmark')));
  }
  acts.push(h('button', { type: 'button', class: 'btn danger', 'aria-label': `${t('delete')}: ${where}`, 'data-act': 'delete', onclick: guard(() => deleteNote(n.id)) }, t('delete')));
  return h('li', { 'data-note': n.id },
    h('p', { class: 'item-title' }, h('span', { 'aria-hidden': 'true' }, `${formatClock(n.time)} `), t(isVoice ? 'voiceNoteAt' : 'bookmarkAt', { time: formatSpoken(n.time, lang()) })),
    h('p', { class: 'item-meta' }, meta),
    h('div', { class: 'actions' }, acts));
}

async function goToNote(n) {
  const book = bookById(n.bookId);
  if (!book) return;
  const t0 = placeBeforeNote(n.time);
  if (!engine.book || engine.book.id !== n.bookId) {
    await engine.openBook(book, chaptersOf(book.id), liveNotesOf(book.id), { chapterId: n.chapterId, time: t0 });
  } else if (!engine.chapter || engine.chapter.id !== n.chapterId) {
    engine.stopNotes(false);
    engine.pause();
    await engine.loadChapter(chaptersOf(book.id).findIndex((c) => c.id === n.chapterId), t0, false);
  } else {
    engine.stopNotes(false);
    engine.pause();
    engine.seek(t0);
  }
  S.lastBookId = book.id;
  show('player', { focusEl: $('btn-play') });
  announce(t('readyAtNote', { where: whereText(n) }));
}

async function deleteNote(id) {
  const n = S.notes.find((x) => x.id === id);
  if (!n) return;
  const deleted = { ...n, deletedAt: Date.now() };
  if (!(await writeOrReport([{ store: 'notes', put: deleted }]))) return;
  replaceNote(deleted);
  renderNotes();
  setUndo(t('noteDeleted', { where: whereText(n) }), async () => {
    const restored = { ...deleted };
    delete restored.deletedAt;
    if (!(await writeOrReport([{ store: 'notes', put: restored }]))) return;
    replaceNote(restored);
    renderNotes(restored.id);
    announce(t('noteRestored', { where: whereText(restored) }));
  }, null, { focus: true });
}

function renderDeleted() {
  const dels = S.notes.filter((n) => n.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);
  $('deleted-section').hidden = !dels.length;
  $('deleted-list').replaceChildren(...dels.map((n) => {
    const book = bookById(n.bookId);
    const where = whereText(n);
    return h('li', { 'data-deleted': n.id },
      h('p', { class: 'item-title' }, `${n.type === 'voice' ? t('voiceNote') : t('bookmark')}: ${where}`),
      h('p', { class: 'item-meta' }, book ? book.title : ''),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn', 'aria-label': `${t('restoreNote')}: ${where}`, onclick: async () => {
          const r = { ...n }; delete r.deletedAt;
          if (!(await writeOrReport([{ store: 'notes', put: r }]))) return;
          replaceNote(r); renderNotes(r.id); announce(t('noteRestored', { where }));
        } }, t('restoreNote')),
        h('button', { type: 'button', class: 'btn danger', 'aria-label': `${t('deleteForever')}: ${where}`, onclick: async () => {
          if (!window.confirm(t('confirmDeleteForever', { where }))) return;
          const ops = [{ store: 'notes', del: n.id }];
          if (n.audioId) ops.push({ store: 'noteAudio', del: n.audioId });
          if (!(await writeOrReport(ops))) return;
          S.notes = S.notes.filter((x) => x.id !== n.id);
          renderNotes(); announce(t('deletedForever')); $('h-notes').focus();
        } }, t('deleteForever'))));
  }));
}

// ---------- Undo bar ----------

let undoHideTimer = null;
function setUndo(text, undoFn, finalizeFn = null, { focus = false } = {}) {
  if (S.undo && S.undo.finalize) S.undo.finalize();
  S.undo = { undo: undoFn, finalize: finalizeFn };
  $('undo-text').textContent = text;
  $('undo-bar').hidden = false;
  $('undo-btn').setAttribute('aria-label', `${t('undo')}: ${text}`);
  if (focus) $('undo-btn').focus(); else announce(`${text} ${t('undoAvailable')}`);
  scheduleUndoHide();
}
function scheduleUndoHide() {
  clearTimeout(undoHideTimer);
  undoHideTimer = setTimeout(() => {
    if ($('undo-bar').contains(document.activeElement)) { scheduleUndoHide(); return; }
    closeUndo(false);
  }, 20000);
}
function closeUndo(moveFocus) {
  const hadFocus = $('undo-bar').contains(document.activeElement);
  if (S.undo && S.undo.finalize) S.undo.finalize();
  S.undo = null;
  $('undo-bar').hidden = true;
  if (moveFocus || hadFocus) { const hd = $(`view-${S.view}`).querySelector('h2'); if (hd) hd.focus(); }
}

// ---------- Backup and restore ----------

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 4000);
}

async function buildBackup() {
  const noteAudio = await db.getAll('noteAudio');
  const audioById = new Map(noteAudio.map((r) => [r.id, r]));
  const notes = [];
  for (const n of S.notes) {
    const row = n.audioId ? audioById.get(n.audioId) : null;
    const pending = S.pending.find((p) => p.note.id === n.id);
    const blob = row ? row.blob : pending ? pending.blob : null;
    notes.push({ ...n, audio: blob ? bytesToBase64(new Uint8Array(await blob.arrayBuffer())) : null });
  }
  const data = {
    app: BACKUP_APP, format: BACKUP_FORMAT, appVersion: APP_VERSION, exportedAt: new Date().toISOString(),
    books: S.books,
    chapters: S.chapters.map(({ audioId, ...c }) => ({ ...c, hadAudio: !!audioId })),
    notes,
    progress: [...S.progress.values()],
  };
  const name = `audiobook-voice-notes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  return { blob: new Blob([JSON.stringify(data)], { type: 'application/json' }), name, count: notes.length };
}

async function saveBackup(share = false) {
  try {
    const { blob, name, count } = await buildBackup();
    if (share) {
      const file = new File([blob], name, { type: 'application/json' });
      try { await navigator.share({ files: [file], title: t('appName') }); announce(t('backupShared', { n: count })); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    downloadBlob(blob, name);
    await db.setSetting('lastBackupAt', Date.now());
    announce(t('backupSaved', { n: count, name }), { force: true });
    renderSettings();
  } catch (e) {
    showError(t('errBackupFailed'));
  }
}

async function restoreBackup(file) {
  let obj;
  try { obj = JSON.parse(await file.text()); } catch { showError(t('errBackupNotJson')); return; }
  const check = validateBackup(obj);
  if (!check.ok) { showError(t(check.error)); return; }
  const plan = planRestore(obj, { books: S.books, chapters: S.chapters, notes: S.notes });
  const ops = [];
  plan.newBooks.forEach((b) => ops.push({ store: 'books', put: b }));
  plan.newChapters.forEach((c) => ops.push({ store: 'chapters', put: c }));
  const addedNotes = [];
  let notRestored = plan.orphans;
  try {
    for (const n of plan.notesToAdd) {
      const { audio, ...note } = n;
      if (note.type === 'voice') {
        if (!audio) { notRestored++; continue; }
        const bytes = base64ToBytes(audio);
        note.audioId = note.audioId || newId('na');
        ops.push({ store: 'noteAudio', put: { id: note.audioId, blob: new Blob([bytes], { type: note.mimeType || 'audio/webm' }), mimeType: note.mimeType } });
      }
      ops.push({ store: 'notes', put: note });
      addedNotes.push(note);
    }
  } catch { showError(t('errBackupDamaged')); return; }
  const prog = Array.isArray(obj.progress) ? obj.progress : [];
  for (const p of prog) {
    const bookId = plan.bookMap.get(p.bookId); const chapterId = plan.chapterMap.get(p.chapterId);
    if (bookId && chapterId && !S.progress.has(bookId)) ops.push({ store: 'progress', put: { ...p, bookId, chapterId } });
  }
  if (!(await writeOrReport(ops))) return;
  await loadAll();
  if (engine.book) engine.setNotes(liveNotesOf(engine.book.id));
  const voice = addedNotes.filter((n) => n.type === 'voice').length;
  const marks = addedNotes.length - voice;
  let msg = t('restoreDone', { voice, marks, books: plan.newBooks.length });
  if (plan.duplicates) msg += ' ' + t('restoreDuplicates', { n: plan.duplicates });
  if (notRestored) msg += ' ' + t('restoreNotRestored', { n: notRestored });
  if (plan.newChapters.length) msg += ' ' + t('restoreNeedAudio');
  showError(msg, plan.newChapters.length ? [{ label: t('goToLibrary'), run: () => { hideBanner(); show('library'); } }] : [], { sound: false, info: true });
  renderSettings();
}

// ---------- Settings page ----------

async function renderSettings() {
  $('set-auto-notes').checked = !!S.settings.autoNotes;
  $('set-beep').checked = !!S.settings.beepBeforeNotes;
  $('set-resume').checked = !!S.settings.resumeAfterNote;
  $('set-announce').checked = !!S.settings.announce;
  $('share-wrap').hidden = !(navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'x.json', { type: 'application/json' })] }));
  const est = await db.storageEstimate();
  $('storage-text').textContent = est && est.quota
    ? t('storageUse', { used: formatBytes(est.usage, lang()), free: formatBytes(Math.max(0, est.quota - est.usage), lang()) })
    : t('storageUnknown');
  const persisted = await db.isPersisted();
  $('persist-text').textContent = persisted ? t('persistYes') : t('persistNo');
  $('btn-persist').hidden = persisted;
  const lastBackup = await db.getSetting('lastBackupAt', 0);
  $('version-text').textContent = t('versionText', { v: APP_VERSION }) + (lastBackup ? ' ' + t('lastBackup', { date: new Date(lastBackup).toLocaleDateString(lang() === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) }) : '');
  $('shortcut-list').replaceChildren(...SHORTCUTS.map(([key, label]) => h('li', {}, `${t(key)}: ${t(label)}`)));
}

// ---------- Keyboard shortcuts ----------

const SHORTCUTS = [
  ['keyK', 'playPause'], ['keyJ', 'back10'], ['keyL', 'fwd10'], ['keyP', 'prevChapter'], ['keyN', 'nextChapter'],
  ['keyR', 'recordOrStop'], ['keyB', 'addBookmark'], ['keyS', 'skipNote'], ['keyW', 'whereAmI'],
  ['keyBrackets', 'slowerFaster'],
];

function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' && !['checkbox', 'radio', 'range', 'button'].includes(e.target.type)) return;
  if (tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
  const code = e.code;
  const act = {
    KeyK: () => guard(() => engine.toggle())(),
    KeyJ: () => guard(() => engine.skip(-SKIP_SECONDS))(),
    KeyL: () => guard(() => engine.skip(SKIP_SECONDS))(),
    KeyP: () => guard(() => engine.prevChapter())(),
    KeyN: () => guard(() => engine.nextChapter())(),
    KeyR: () => { if (S.recording && S.recording.kind === 'new') stopRecording(); else if (!S.recording) startRecording({ kind: 'new' }); },
    KeyB: () => guard(addBookmark)(),
    KeyS: () => { if (engine.mode === 'note') engine.skipNote(); },
    KeyW: () => whereAmI(),
    BracketLeft: () => changeSpeed(-1),
    BracketRight: () => changeSpeed(1),
  }[code];
  if (!act) return;
  if (!engine.chapter && !['KeyW'].includes(code)) return;
  e.preventDefault();
  act();
}

async function changeSpeed(dir) {
  const r = nextSpeed(S.settings.speed, dir);
  await setSpeed(r);
  announce(t('speedNow', { n: r }), { force: true });
}

async function setSpeed(r) {
  await saveSetting('speed', clampSpeed(r));
  engine.setRate(S.settings.speed);
  $('speed').value = String(S.settings.speed);
}

// ---------- Wiring ----------

function wire() {
  document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => show(b.dataset.nav)));
  $('banner-close').addEventListener('click', () => { hideBanner(); const hd = $(`view-${S.view}`).querySelector('h2'); if (hd) hd.focus(); });

  $('btn-add-files').addEventListener('click', () => { S.addTarget = null; $('file-input').value = ''; $('file-input').click(); });
  $('file-input').addEventListener('change', (e) => { const files = [...e.target.files]; e.target.value = ''; prepareImport(files, S.addTarget); });
  $('import-form').addEventListener('submit', runImport);
  $('target-new').addEventListener('change', updateImportTarget);
  $('target-existing').addEventListener('change', updateImportTarget);
  $('btn-import-cancel').addEventListener('click', () => { S.importItems = []; show(S.addTarget ? 'book' : 'library'); });

  $('btn-book-play').addEventListener('click', () => {
    const prog = S.progress.get(S.openBookId);
    openBookInPlayer(S.openBookId, prog ? { chapterId: prog.chapterId, time: prog.time, autoplay: true } : { autoplay: true });
  });
  $('btn-book-notes').addEventListener('click', () => { S.notesFilter = `book:${S.openBookId}`; show('notes'); });
  $('btn-book-edit').addEventListener('click', () => toggleBookEdit($('book-edit-form').hidden));
  $('btn-edit-cancel').addEventListener('click', () => { toggleBookEdit(false); $('btn-book-edit').focus(); });
  $('book-edit-form').addEventListener('submit', saveBookEdit);
  $('btn-book-add').addEventListener('click', () => { S.addTarget = S.openBookId; $('file-input').value = ''; $('file-input').click(); });
  $('btn-book-arrange').addEventListener('click', () => {
    S.arranging = !S.arranging; renderBook();
    announce(S.arranging ? t('arrangeOn') : t('arrangeOff'));
    $('btn-book-arrange').focus();
  });
  $('replace-input').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) replaceAudio(f); });
  $('btn-book-remove-audio').addEventListener('click', removeBookAudio);
  $('btn-book-delete').addEventListener('click', deleteBook);

  $('btn-play').addEventListener('click', guard(() => engine.toggle()));
  $('btn-back').addEventListener('click', guard(() => engine.skip(-SKIP_SECONDS)));
  $('btn-fwd').addEventListener('click', guard(() => engine.skip(SKIP_SECONDS)));
  $('btn-prev').addEventListener('click', guard(() => engine.prevChapter()));
  $('btn-next').addEventListener('click', guard(() => engine.nextChapter()));
  $('btn-skip-note').addEventListener('click', () => engine.skipNote());
  $('btn-replay-note').addEventListener('click', () => engine.replayNote());
  $('btn-record').addEventListener('click', () => {
    if (S.recording && S.recording.kind === 'new') stopRecording();
    else if (S.recording) announce(t('finishRecordingFirst'), { force: true });
    else startRecording({ kind: 'new' });
  });
  $('btn-cancel-record').addEventListener('click', () => { cancelRecording(); $('btn-record').focus(); });
  $('btn-bookmark').addEventListener('click', guard(addBookmark));
  $('btn-where').addEventListener('click', whereAmI);
  $('seek').addEventListener('change', (e) => { engine.seek(Number(e.target.value)); updateTimeDisplay(true); });
  $('seek').addEventListener('input', (e) => { e.target.setAttribute('aria-valuetext', t('timeOf', { time: formatSpoken(Number(e.target.value), lang()), total: formatSpoken(engine.duration, lang()) })); });
  $('speed').addEventListener('change', (e) => setSpeed(Number(e.target.value)));
  $('sleep').addEventListener('change', (e) => {
    const m = Number(e.target.value);
    engine.setSleep(m);
    announce(m === 0 ? t('sleepCancelled') : m === -1 ? t('sleepAtEnd') : t('sleepSet', { n: m }));
  });
  $('auto-notes').addEventListener('change', (e) => { saveSetting('autoNotes', e.target.checked); announce(e.target.checked ? t('autoNotesOn') : t('autoNotesOff')); });

  $('notes-filter').addEventListener('change', (e) => { S.notesFilter = e.target.value; renderNotes(); });
  $('undo-btn').addEventListener('click', async () => {
    const u = S.undo; S.undo = null; $('undo-bar').hidden = true;
    if (u) await u.undo();
  });
  $('undo-close').addEventListener('click', () => closeUndo(true));

  $('set-language').addEventListener('change', async (e) => { await saveSetting('lang', e.target.value); applySettings(); show('settings', { focusEl: $('set-language') }); announce(t('languageChanged')); });
  $('set-theme').addEventListener('change', async (e) => { await saveSetting('theme', e.target.value); applySettings(); renderSettings(); $('set-theme').focus(); });
  $('set-size').addEventListener('change', async (e) => { await saveSetting('size', e.target.value); applySettings(); renderSettings(); $('set-size').focus(); });
  $('set-auto-notes').addEventListener('change', (e) => saveSetting('autoNotes', e.target.checked));
  $('set-beep').addEventListener('change', (e) => saveSetting('beepBeforeNotes', e.target.checked));
  $('set-resume').addEventListener('change', (e) => saveSetting('resumeAfterNote', e.target.checked));
  $('set-announce').addEventListener('change', (e) => saveSetting('announce', e.target.checked));
  $('btn-backup').addEventListener('click', () => saveBackup(false));
  $('btn-backup-share').addEventListener('click', () => saveBackup(true));
  $('btn-restore').addEventListener('click', () => { $('restore-input').value = ''; $('restore-input').click(); });
  $('restore-input').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restoreBackup(f); });
  $('btn-persist').addEventListener('click', async () => {
    const ok = await db.requestPersist();
    announce(ok ? t('persistYes') : t('persistRefused'), { force: true });
    renderSettings();
  });

  document.addEventListener('keydown', onKey);

  // Unlock the note player on the first tap, so notes can play later (phones need a tap first).
  const unlock = () => {
    const fx = engine.fx;
    if (!fx.getAttribute('src')) { fx.src = sounds().silence; fx.play().then(() => fx.pause()).catch(() => {}); }
    document.removeEventListener('pointerdown', unlock, true);
    document.removeEventListener('keydown', unlock, true);
  };
  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('keydown', unlock, true);

  // Never lose a note or position when the app is closed or hidden.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') engine.saveNow(); });
  window.addEventListener('pagehide', () => {
    engine.saveNow();
    if (globalThis.__hashiyaTest && globalThis.__hashiyaTest.simulateKill) return; // tests: act as if the phone killed the app
    if (S.recording && !S.recording.starting) stopRecording({ auto: true });
  });
  window.addEventListener('beforeunload', (e) => {
    if (S.recording || S.pending.length) { e.preventDefault(); e.returnValue = ''; }
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      if (!sw) return;
      sw.addEventListener('statechange', () => {
        if (sw.state === 'installed' && navigator.serviceWorker.controller) announce(t('updateReady'));
      });
    });
  }).catch(() => { /* offline support unavailable; the app still works online */ });
}

async function init() {
  wire();
  window.addEventListener('hashiya-db-blocked', () => { $('loading').hidden = true; showError(t('errDbBlocked'), [], { sound: false }); });
  try {
    await db.openDb();
  } catch (e) {
    applySettings();
    $('loading').hidden = true;
    showError(t('errStorageUnavailable'));
    show('library', { focus: false });
    return;
  }
  await loadSettings();
  S.lastBookId = await db.getSetting('lastBookId', null);
  applySettings();
  await loadAll();
  await purgeOldDeleted();
  await recoverDrafts();
  $('loading').hidden = true;
  show('library', { focus: false });
  if (S.lastBookId && bookById(S.lastBookId)) {
    const p = S.progress.get(S.lastBookId);
    const book = bookById(S.lastBookId);
    const chs = chaptersOf(book.id);
    if (chs.length) engine.openBook(book, chs, liveNotesOf(book.id), { chapterId: p && p.chapterId, time: p ? p.time : 0, quiet: true }).catch(() => {});
  }
  registerServiceWorker();
  window.__hashiya.ready = true;
  logEvent('ready');
}

init();
