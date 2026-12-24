// Works out chapter order and titles inside a DAISY talking book (2.02 or 3).
// Pure string parsing so it can run in tests without a browser.
import { naturalCompare, cleanTitle, sortFilesForChapters } from './logic.js';

export const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|ogg|oga|opus|wav|flac|webm)$/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function stripTags(s) {
  return decodeEntities(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? (m[2] ?? m[3]) : null;
}

/** Resolve a relative href against the folder of a base path inside the zip. */
export function resolvePath(basePath, href) {
  const clean = decodeURIComponent(String(href).split('#')[0]);
  const parts = String(basePath).split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

/** DAISY 2.02 ncc.html: returns [{title, href}] for every heading, in order. */
export function parseNcc(html) {
  const out = [];
  const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const inner = m[2];
    const a = inner.match(/<a\b[^>]*>/i);
    const href = a ? attr(a[0], 'href') : null;
    const title = stripTags(inner);
    if (href && title) out.push({ title, href, level: Number(m[1]) });
  }
  return out;
}

/** DAISY 3 .ncx: returns [{title, href}] for every navPoint, in document order. */
export function parseNcx(xml) {
  const out = [];
  const re = /<navPoint\b[\s\S]*?<navLabel\b[^>]*>([\s\S]*?)<\/navLabel>[\s\S]*?<content\b([^>]*)\/?>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const textMatch = m[1].match(/<text\b[^>]*>([\s\S]*?)<\/text>/i);
    const title = stripTags(textMatch ? textMatch[1] : m[1]);
    const href = attr(`<c ${m[2]}>`, 'src');
    if (href && title) out.push({ title, href });
  }
  return out;
}

/** All audio src values in a SMIL file, in order, without repeats. */
export function parseSmilAudio(xml) {
  const out = [];
  const re = /<audio\b[^>]*>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const src = attr(m[0], 'src');
    if (src && !out.includes(src)) out.push(src);
  }
  return out;
}

/**
 * Build the chapter list for a zip.
 * paths: all file paths in the zip.
 * readText(path): async function returning the text of a file in the zip.
 * Returns {chapters: [{title, path}], source: 'ncc'|'ncx'|'files'}.
 */
export async function planDaisyChapters(paths, readText) {
  const audio = paths.filter((p) => AUDIO_EXT.test(p));
  const byLower = new Map(paths.map((p) => [p.toLowerCase(), p]));
  const find = (p) => byLower.get(String(p).toLowerCase()) || null;

  let toc = null; let tocPath = null; let source = 'files';
  const ncc = paths.find((p) => /(^|\/)ncc\.html?$/i.test(p));
  const ncx = paths.find((p) => /\.ncx$/i.test(p));
  try {
    if (ncc) { toc = parseNcc(await readText(ncc)); tocPath = ncc; source = 'ncc'; }
    else if (ncx) { toc = parseNcx(await readText(ncx)); tocPath = ncx; source = 'ncx'; }
  } catch { toc = null; source = 'files'; }

  const chapters = [];
  const used = new Set();
  if (toc && toc.length) {
    const smilCache = new Map();
    for (const item of toc) {
      const target = find(resolvePath(tocPath, item.href));
      if (!target) continue;
      let files = [];
      if (AUDIO_EXT.test(target)) files = [target];
      else if (/\.smil$/i.test(target)) {
        if (!smilCache.has(target)) {
          let srcs = [];
          try { srcs = parseSmilAudio(await readText(target)); } catch { srcs = []; }
          smilCache.set(target, srcs.map((s) => find(resolvePath(target, s))).filter(Boolean));
        }
        files = smilCache.get(target);
      }
      let part = 0;
      for (const f of files) {
        if (used.has(f)) continue;
        used.add(f);
        part++;
        chapters.push({ title: part === 1 ? item.title : `${item.title} (${part})`, path: f });
      }
    }
  }
  if (!chapters.length) source = 'files';
  const leftovers = sortFilesForChapters(audio.filter((p) => !used.has(p)).map((p) => ({ name: p })));
  for (const f of leftovers) chapters.push({ title: cleanTitle(f.name), path: f.name });
  return { chapters, source };
}

export { naturalCompare };
