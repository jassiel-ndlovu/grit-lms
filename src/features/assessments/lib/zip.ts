/**
 * Reads the text files out of a zip (a QTI package, a Common Cartridge).
 * Pure: the caller passes the raw-deflate step, so the browser uses
 * DecompressionStream and check scripts use node:zlib.
 */

export type InflateRaw = (bytes: Uint8Array) => Promise<Uint8Array>;

/** Largest package read, and largest file inside it once unpacked. */
export const ZIP_MAX_BYTES = 50 * 1024 * 1024;
export const ZIP_MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 5000;

export class ZipError extends Error {}

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/**
 * The zip's files whose names pass `want`, as text, keyed by path
 * ("quiz/questions.xml"). Folders, encrypted files and unknown compression
 * are left out.
 */
export async function readZipText(bytes: Uint8Array, inflateRaw: InflateRaw, want: (path: string) => boolean): Promise<Map<string, string>> {
  if (bytes.length > ZIP_MAX_BYTES) throw new ZipError("That file is over 50 MB.");
  // The end-of-central-directory record sits in the last 64 KB.
  let eocd = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(bytes, at) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new ZipError("That zip file can't be read. It may be damaged.");
  const count = u16(bytes, eocd + 10);
  let at = u32(bytes, eocd + 16);
  if (count > MAX_ENTRIES) throw new ZipError("That zip file holds too many files.");

  const out = new Map<string, string>();
  const decoder = new TextDecoder("utf-8");
  for (let k = 0; k < count; k++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) throw new ZipError("That zip file can't be read. It may be damaged.");
    const flags = u16(bytes, at + 8);
    const method = u16(bytes, at + 10);
    const size = u32(bytes, at + 20);
    const unpacked = u32(bytes, at + 24);
    const nameLen = u16(bytes, at + 28);
    const extraLen = u16(bytes, at + 30);
    const commentLen = u16(bytes, at + 32);
    const local = u32(bytes, at + 42);
    const path = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen)).replace(/\\/g, "/");
    at += 46 + nameLen + extraLen + commentLen;

    if (path.endsWith("/") || flags & 1 || !want(path) || unpacked > ZIP_MAX_FILE_BYTES) continue;
    if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) continue;
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    const data = bytes.subarray(start, start + size);
    let raw: Uint8Array;
    if (method === 0) raw = data;
    else if (method === 8) raw = await inflateRaw(data);
    else continue;
    if (raw.length > ZIP_MAX_FILE_BYTES) continue;
    out.set(path, decoder.decode(raw));
  }
  return out;
}

/** Raw deflate in the browser. */
export const browserInflateRaw: InflateRaw = async (bytes) => {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};
