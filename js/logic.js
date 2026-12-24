// Pure helper functions. No DOM, no storage. Shared by the app and the unit tests.

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3];
export const MIN_SPEED = 0.5;
export const MAX_SPEED = 3;
export const SKIP_SECONDS = 10;
export const SLEEP_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60, -1]; // minutes; -1 = end of chapter
export const MAX_NOTE_SECONDS = 300;

export const SUBJECTS = [
  'english', 'hindi', 'sanskrit', 'urdu', 'mathematics', 'science', 'evs',
  'socialScience', 'history', 'geography', 'politicalScience', 'economics',
  'physics', 'chemistry', 'biology', 'accountancy', 'businessStudies',
  'psychology', 'sociology', 'other',
];
export const LANGUAGES = ['english', 'hindi', 'urdu', 'sanskrit', 'other'];

export function clampSpeed(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r)) return 1;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(r * 100) / 100));
}

export function nextSpeed(rate, direction) {
  const r = clampSpeed(rate);
  if (direction > 0) return SPEEDS.find((s) => s > r + 1e-9) ?? MAX_SPEED;
  const lower = SPEEDS.filter((s) => s < r - 1e-9);
  return lower.length ? lower[lower.length - 1] : MIN_SPEED;
}

// ---------- Names and ordering ----------

const collator = new Intl.Collator(['en', 'hi'], { numeric: true, sensitivity: 'base' });

/** Natural sort: "Chapter 2" comes before "Chapter 10". */
export function naturalCompare(a, b) {
  return collator.compare(String(a ?? ''), String(b ?? ''));
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९';
export function toAsciiDigits(text) {
  return String(text ?? '').replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

export function stripExtension(name) {
  return String(name ?? '').replace(/\.[a-z0-9]{1,5}$/i, '');
}

/** Turn "03_The_Fun_They_Had.mp3" into "03 The Fun They Had". */
export function cleanTitle(fileName) {
  const base = stripExtension(String(fileName ?? '').split(/[\\/]/).pop());
  return base.replace(/[_]+/g, ' ').replace(/\s+-\s+/g, ' - ').replace(/\s+/g, ' ').trim() || 'Untitled';
}

/** Best guess at a chapter number in a file name, or null. */
export function guessChapterNumber(fileName) {
  const base = toAsciiDigits(stripExtension(String(fileName ?? '').split(/[\\/]/).pop())).toLowerCase();
  const patterns = [
    /(?:chapter|chap|ch|lesson|unit|path|paath|adhyay|अध्याय|पाठ)[\s._-]*(\d{1,3})/i,
    /^(\d{1,3})(?:\D|$)/,
    /(?:^|\D)(\d{1,4})(?:\D*)$/,
  ];
  for (const p of patterns) {
    const m = base.match(p);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Sort files (objects with a .name) in chapter order. */
export function sortFilesForChapters(files) {
  return [...files].sort((a, b) => {
    const na = guessChapterNumber(a.name);
    const nb = guessChapterNumber(b.name);
    if (na != null && nb != null && na !== nb) return na - nb;
    return naturalCompare(a.name, b.name);
  });
}

export function guessClass(text) {
  const t = toAsciiDigits(String(text ?? '')).toLowerCase();
  const m = t.match(/(?:class|std|standard|grade|kaksha|कक्षा)[\s._-]*(\d{1,2})(?!\d)/i)
    || t.match(/(?:^|[\s._-])(\d{1,2})(?:st|nd|rd|th)(?:[\s._-]|$)/i);
  if (!m) return '';
  const n = Number(m[1]);
  return n >= 1 && n <= 12 ? String(n) : '';
}

// NCERT book names mapped to subject and language. Only used to pre-fill the form;
// the student can always change it.
const BOOK_HINTS = [
  [/marigold|honey ?suckle|honeycomb|pact with (the )?sun|alien hand|it so happened|beehive|moments|first flight|footprints|hornbill|snapshots|flamingo|vistas|poorvi|mridang|santoor|malhar|kaveri/i, 'english', 'english'],
  [/rimjhim|vasant|bal ?ram ?katha|doorva|durva|bharat ki khoj|sankshipt|kshitij|kritika|sparsh(?!i)|sanchayan|aaroh|vitan|vitaan|antra|antraal|malhar|veena|sarangi/i, 'hindi', 'hindi'],
  [/ruchira|shemushi|bhaswati|bhaswathi|deepakam/i, 'sanskrit', 'sanskrit'],
  [/urdu|nawa|gulzar|apni zaban/i, 'urdu', 'urdu'],
  [/looking around|aas ?pass|paryavaran adhyayan/i, 'evs', 'english'],
  [/ganit/i, 'mathematics', 'hindi'],
  [/math/i, 'mathematics', 'english'],
  [/vigyan/i, 'science', 'hindi'],
  [/science/i, 'science', 'english'],
  [/hamare ateet|humare ateet|samkaleen bharat|loktantrik|arthshastra|arthik vikas|samajik|hamara paryavaran|prithvi/i, 'socialScience', 'hindi'],
  [/earth our habitat|social and political|our environment|contemporary india|democratic politics|our pasts|resource and development|india and the contemporary/i, 'socialScience', 'english'],
  [/micro ?economics|macro ?economics|mathematics for economics|economics/i, 'economics', 'english'],
  [/physics/i, 'physics', 'english'],
  [/chemistry/i, 'chemistry', 'english'],
  [/biology/i, 'biology', 'english'],
  [/accountancy/i, 'accountancy', 'english'],
  [/business studies/i, 'businessStudies', 'english'],
];

/** Guess book details from a file or folder name. Returns only what it can guess. */
export function guessBookDetails(name) {
  const text = cleanTitle(name).replace(/daisy/ig, ' ');
  const out = {};
  const cls = guessClass(text);
  if (cls) out.classLevel = cls;
  for (const [re, subject, language] of BOOK_HINTS) {
    if (re.test(text)) { out.subject = subject; out.language = language; break; }
  }
  const title = text
    .replace(/(?:class|std|kaksha|कक्षा)[\s._-]*\d{1,2}(?:th)?/ig, ' ')
    .replace(/\b\d{8}t\d{6}z\b.*$/i, ' ')
    .replace(/\s+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '').trim();
  if (title) out.title = title;
  return out;
}

export function bookKey(book) {
  const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return [norm(book.title), norm(book.classLevel), norm(book.subject), norm(book.language)].join('|');
}

/** Order books by class (numbers first), then subject, language, title. */
export function compareBooks(a, b) {
  const ca = Number(a.classLevel) || 99;
  const cb = Number(b.classLevel) || 99;
  if (ca !== cb) return ca - cb;
  return naturalCompare(a.subject, b.subject)
    || naturalCompare(a.language, b.language)
    || naturalCompare(a.title, b.title);
}

/** Group books into [{classLevel, books}] in class order. */
export function groupBooksByClass(books) {
  const sorted = [...books].sort(compareBooks);
  const groups = [];
  for (const b of sorted) {
    const key = b.classLevel || '';
    let g = groups.find((x) => x.classLevel === key);
    if (!g) { g = { classLevel: key, books: [] }; groups.push(g); }
    g.books.push(b);
  }
  return groups;
}

/** Notes in book order: chapter order first, then time in the chapter. */
export function sortNotesInBookOrder(notes, chapters) {
  const order = new Map(chapters.map((c) => [c.id, c.order]));
  return [...notes].sort((a, b) => {
    const oa = order.has(a.chapterId) ? order.get(a.chapterId) : Infinity;
    const ob = order.has(b.chapterId) ? order.get(b.chapterId) : Infinity;
    if (oa !== ob) return oa - ob;
    if (a.time !== b.time) return a.time - b.time;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

/** Moves the item at index by delta, returns a new array with order fields renumbered. */
export function moveItem(list, index, delta) {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return null;
  const copy = [...list];
  const [item] = copy.splice(index, 1);
  copy.splice(to, 0, item);
  return copy.map((c, i) => ({ ...c, order: i }));
}

// ---------- Note timing ----------

/**
 * Which notes did playback just pass? A note at time t fires when playback moves
 * forward normally from prev to cur with prev < t <= cur. A jump (seek, or a gap
 * much bigger than normal playback) fires nothing.
 */
export function findNotesToTrigger(notes, prev, cur, { rate = 1, handled = new Set(), maxGap } = {}) {
  if (!Number.isFinite(prev) || !Number.isFinite(cur)) return [];
  if (cur <= prev) return [];
  const gap = maxGap ?? Math.max(1.5, 1.2 * clampSpeed(rate));
  if (cur - prev > gap) return [];
  return notes
    .filter((n) => !n.deletedAt && n.time > prev && n.time <= cur && !handled.has(n.id))
    .sort((a, b) => a.time - b.time || (a.createdAt || 0) - (b.createdAt || 0));
}

/** The next note at or after time t in a chapter, or null. */
export function nextNoteAfter(notes, t) {
  return notes.filter((n) => !n.deletedAt && n.time > t + 0.01).sort((a, b) => a.time - b.time)[0] || null;
}

/** Where "Go to this note's place" should start: a few seconds before, so the note plays. */
export function placeBeforeNote(time, lead = 3) {
  return Math.max(0, time - lead);
}

// ---------- Time formatting ----------

export function splitTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

/** "3:05" or "1:02:05". */
export function formatClock(seconds) {
  const { h, m, s } = splitTime(seconds);
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const SPOKEN = {
  en: {
    h: (n) => `${n} ${n === 1 ? 'hour' : 'hours'}`,
    m: (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`,
    s: (n) => `${n} ${n === 1 ? 'second' : 'seconds'}`,
    zero: '0 seconds',
  },
  hi: {
    h: (n) => `${n} घंटा`,
    m: (n) => `${n} मिनट`,
    s: (n) => `${n} सेकंड`,
    zero: '0 सेकंड',
  },
};

/** "12 minutes 5 seconds" / "12 मिनट 5 सेकंड". Speech friendly, no colons. */
export function formatSpoken(seconds, lang = 'en') {
  const w = SPOKEN[lang] || SPOKEN.en;
  const { h, m, s } = splitTime(seconds);
  const parts = [];
  if (h) parts.push(w.h(h));
  if (m) parts.push(w.m(m));
  if (s || !parts.length) parts.push(s ? w.s(s) : w.zero);
  return parts.join(' ');
}

export function formatBytes(bytes, lang = 'en') {
  const b = Number(bytes) || 0;
  const units = lang === 'hi' ? ['बाइट', 'KB', 'MB', 'GB'] : ['bytes', 'KB', 'MB', 'GB'];
  let v = b; let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? Math.round(v) : v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

// ---------- Sleep timer ----------

/** Volume factor during the last fadeSeconds of a sleep timer. 1 = full, 0 = stop. */
export function sleepFadeVolume(remainingMs, fadeMs = 10000) {
  if (remainingMs <= 0) return 0;
  if (remainingMs >= fadeMs) return 1;
  return Math.max(0, Math.min(1, remainingMs / fadeMs));
}

// ---------- Ids, base64 ----------

export function newId(prefix = 'id') {
  const rnd = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${rnd}`;
}

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < u8.length; i += step) bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(String(b64));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- Backup format ----------

export const BACKUP_APP = 'hashiya';
export const BACKUP_FORMAT = 1;

/** Checks a parsed backup object. Returns {ok:true} or {ok:false, error:<i18n key>}. */
export function validateBackup(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, error: 'errBackupNotJson' };
  if (obj.app !== BACKUP_APP) return { ok: false, error: 'errBackupWrongApp' };
  if (typeof obj.format !== 'number' || obj.format > BACKUP_FORMAT) return { ok: false, error: 'errBackupNewer' };
  for (const k of ['books', 'chapters', 'notes']) {
    if (!Array.isArray(obj[k])) return { ok: false, error: 'errBackupDamaged' };
  }
  for (const n of obj.notes) {
    if (!n || typeof n.id !== 'string' || typeof n.chapterId !== 'string' || !Number.isFinite(n.time)) {
      return { ok: false, error: 'errBackupDamaged' };
    }
    if (n.type === 'voice' && n.audio != null && typeof n.audio !== 'string') return { ok: false, error: 'errBackupDamaged' };
  }
  return { ok: true };
}

/**
 * Work out how a backup fits into what is already on this device.
 * existing = {books, chapters, notes}. Returns a plan with new books/chapters to create,
 * an id map, and notes to add. Nothing is written here.
 */
export function planRestore(backup, existing) {
  const bookMap = new Map(); // backup book id -> device book id
  const chapterMap = new Map();
  const newBooks = [];
  const newChapters = [];
  const existingBooksById = new Map(existing.books.map((b) => [b.id, b]));
  const existingBooksByKey = new Map(existing.books.map((b) => [bookKey(b), b]));

  for (const b of backup.books) {
    const match = existingBooksById.get(b.id) || existingBooksByKey.get(bookKey(b));
    if (match) { bookMap.set(b.id, match.id); continue; }
    const nb = { id: b.id, title: b.title || 'Restored book', classLevel: b.classLevel || '', subject: b.subject || 'other', language: b.language || 'other', createdAt: b.createdAt || Date.now() };
    newBooks.push(nb);
    existingBooksByKey.set(bookKey(nb), nb);
    bookMap.set(b.id, nb.id);
  }

  for (const c of backup.chapters) {
    const targetBook = bookMap.get(c.bookId);
    if (!targetBook) continue;
    const pool = existing.chapters.filter((x) => x.bookId === targetBook).concat(newChapters.filter((x) => x.bookId === targetBook));
    const match = pool.find((x) => x.id === c.id)
      || (c.fileName && pool.find((x) => x.fileName && x.fileName === c.fileName))
      || pool.find((x) => x.order === c.order && naturalCompare(x.title, c.title) === 0);
    if (match) { chapterMap.set(c.id, match.id); continue; }
    const nc = { id: c.id, bookId: targetBook, title: c.title || 'Restored chapter', order: Number.isFinite(c.order) ? c.order : pool.length, fileName: c.fileName || '', size: 0, duration: c.duration || 0, audioId: null };
    newChapters.push(nc);
    chapterMap.set(c.id, nc.id);
  }

  const existingNoteIds = new Set(existing.notes.map((n) => n.id));
  const notesToAdd = [];
  let duplicates = 0;
  let orphans = 0;
  for (const n of backup.notes) {
    if (existingNoteIds.has(n.id)) { duplicates++; continue; }
    const chapterId = chapterMap.get(n.chapterId);
    const bookId = bookMap.get(n.bookId);
    if (!chapterId || !bookId) { orphans++; continue; }
    notesToAdd.push({ ...n, chapterId, bookId });
  }
  return { newBooks, newChapters, notesToAdd, duplicates, orphans, bookMap, chapterMap };
}
