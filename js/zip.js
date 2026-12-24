// Minimal ZIP reader for DAISY book downloads. Reads the central directory from a
// Blob and extracts single entries without loading the whole archive into memory.
// Supports "stored" (0) and "deflate" (8) entries. No encryption, no ZIP64.

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

export class ZipError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

async function readBytes(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

function decodeName(bytes, utf8Flag) {
  try {
    return new TextDecoder('utf-8', { fatal: !utf8Flag ? true : false }).decode(bytes);
  } catch {
    // Not valid UTF-8: treat as Latin-1 / CP437-ish so we still get a usable name.
    return Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  }
}

/** Returns [{name, method, compressedSize, size, localOffset, isDir}]. */
export async function listZipEntries(blob) {
  const tailLen = Math.min(blob.size, 65557);
  if (blob.size < 22) throw new ZipError('notZip');
  const tail = await readBytes(blob, blob.size - tailLen, blob.size);
  const dv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('notZip');
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new ZipError('zip64');
  if (cdOffset + cdSize > blob.size) throw new ZipError('damaged');
  const cd = await readBytes(blob, cdOffset, cdOffset + cdSize);
  const cv = new DataView(cd.buffer);
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || cv.getUint32(p, true) !== SIG_CEN) throw new ZipError('damaged');
    const flags = cv.getUint16(p + 8, true);
    const method = cv.getUint16(p + 10, true);
    const compressedSize = cv.getUint32(p + 20, true);
    const size = cv.getUint32(p + 24, true);
    const nameLen = cv.getUint16(p + 28, true);
    const extraLen = cv.getUint16(p + 30, true);
    const commentLen = cv.getUint16(p + 32, true);
    const localOffset = cv.getUint32(p + 42, true);
    const name = decodeName(cd.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);
    entries.push({ name, method, compressedSize, size, localOffset, encrypted: (flags & 1) === 1, isDir: name.endsWith('/') });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Extracts one entry as a Blob of the given MIME type. */
export async function extractZipEntry(blob, entry, type = '') {
  if (entry.encrypted) throw new ZipError('encrypted');
  const head = await readBytes(blob, entry.localOffset, entry.localOffset + 30);
  const hv = new DataView(head.buffer);
  if (hv.getUint32(0, true) !== SIG_LOC) throw new ZipError('damaged');
  const nameLen = hv.getUint16(26, true);
  const extraLen = hv.getUint16(28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const raw = blob.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return new Blob([raw], { type });
  if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') throw new ZipError('noDecompress');
    const stream = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const out = await new Response(stream).blob();
    return type ? new Blob([out], { type }) : out;
  }
  throw new ZipError('unsupportedMethod');
}

export async function extractZipText(blob, entry) {
  const b = await extractZipEntry(blob, entry);
  const bytes = new Uint8Array(await b.arrayBuffer());
  return new TextDecoder('utf-8').decode(bytes);
}
