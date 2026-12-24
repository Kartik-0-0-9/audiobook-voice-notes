// Small promise wrapper around IndexedDB. Everything stays on this device.

const DB_NAME = 'hashiya';
const DB_VERSION = 2;
let dbPromise = null;

export class StorageError extends Error {
  constructor(code, cause) {
    super(code);
    this.code = code; // 'full' | 'unavailable' | 'failed'
    this.cause = cause;
  }
}

function classify(err) {
  const name = err && (err.name || (err.target && err.target.error && err.target.error.name));
  if (name === 'QuotaExceededError' || /quota/i.test(String(err && err.message))) return new StorageError('full', err);
  if (name === 'InvalidStateError' || name === 'UnknownError') return new StorageError('unavailable', err);
  return new StorageError('failed', err);
}

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) { reject(new StorageError('unavailable')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (ev.oldVersion < 1) {
        db.createObjectStore('books', { keyPath: 'id' });
        const ch = db.createObjectStore('chapters', { keyPath: 'id' });
        ch.createIndex('bookId', 'bookId');
        db.createObjectStore('audio', { keyPath: 'id' });
        const notes = db.createObjectStore('notes', { keyPath: 'id' });
        notes.createIndex('bookId', 'bookId');
        notes.createIndex('chapterId', 'chapterId');
        db.createObjectStore('noteAudio', { keyPath: 'id' });
        db.createObjectStore('progress', { keyPath: 'bookId' });
        db.createObjectStore('settings', { keyPath: 'key' });
      }
      if (ev.oldVersion < 2) {
        // Version 2: a recording is written to disk second by second while it is made,
        // so a note survives the app closing, a phone call or a crash.
        db.createObjectStore('drafts', { keyPath: 'id' });
        const dc = db.createObjectStore('draftChunks', { keyPath: 'id' });
        dc.createIndex('draftId', 'draftId');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(classify(req.error)); };
    // An older copy of the app is open in another tab and holds the database.
    req.onblocked = () => { globalThis.dispatchEvent && globalThis.dispatchEvent(new Event('hashiya-db-blocked')); };
  });
  return dbPromise;
}

// Test hook: lets the automated tests pretend the disk is full.
function maybeFailForTest(ops) {
  const hook = globalThis.__hashiyaTest;
  if (hook && hook.failStore && !ops.some((o) => o.store === hook.failStore)) return;
  if (hook && hook.failWrites > 0) {
    hook.failWrites--;
    const e = new Error('Simulated full storage');
    e.name = 'QuotaExceededError';
    throw classify(e);
  }
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(classify(req.error));
  });
}

/**
 * Run several writes in one transaction. ops = [{store, put?, del?}]. All or nothing.
 */
export async function writeAll(ops) {
  if (!ops.length) return;
  maybeFailForTest(ops);
  const db = await openDb();
  const stores = [...new Set(ops.map((o) => o.store))];
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(stores, 'readwrite'); } catch (e) { reject(classify(e)); return; }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classify(tx.error));
    tx.onabort = () => reject(classify(tx.error || new Error('aborted')));
    try {
      for (const o of ops) {
        const s = tx.objectStore(o.store);
        if (o.put !== undefined) s.put(o.put);
        if (o.del !== undefined) s.delete(o.del);
      }
    } catch (e) { try { tx.abort(); } catch { /* ignore */ } reject(classify(e)); }
  });
}

export const put = (store, value) => writeAll([{ store, put: value }]);
export const del = (store, key) => writeAll([{ store, del: key }]);

export async function get(store, key) {
  const db = await openDb();
  return reqP(db.transaction(store).objectStore(store).get(key));
}

export async function getAll(store) {
  const db = await openDb();
  return reqP(db.transaction(store).objectStore(store).getAll());
}

export async function getAllBy(store, index, value) {
  const db = await openDb();
  return reqP(db.transaction(store).objectStore(store).index(index).getAll(value));
}

export async function getSetting(key, fallback) {
  try {
    const row = await get('settings', key);
    return row ? row.value : fallback;
  } catch { return fallback; }
}

export function setSetting(key, value) {
  return put('settings', { key, value });
}

export async function storageEstimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch { /* ignore */ }
  return null;
}

export async function isPersisted() {
  try { return navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch { return false; }
}

export async function requestPersist() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; } catch { return false; }
}
