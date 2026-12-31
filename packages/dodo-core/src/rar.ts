/** "Rar!", then the mark of either version. */
const MARK = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];

/** By the start of its content, never by its name (DODO-FMT-11). */
export const isRar = (head: Uint8Array): boolean => MARK.every((byte, index) => head[index] === byte);

/** Reads the numbers of a RAR 5 header, from `at` on: seven bits a byte, the lowest first. Past the end they are 0. */
class Fields {
  constructor(
    readonly bytes: Uint8Array,
    public at: number,
  ) {}

  number(): number {
    let value = 0;
    for (let scale = 1; this.at < this.bytes.length; scale *= 128) {
      const byte = this.bytes[this.at++]!;
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) break;
    }
    return value;
  }
}

/** Where the first header of a RAR 5 archive starts. */
const MAIN = 8;

/** Reads the main header of a RAR 5 archive, up to what follows its own fields. */
const mainOf = (head: Uint8Array) => {
  const fields = new Fields(head, MAIN + 4);
  const size = fields.number();
  const end = fields.at + size;
  if (fields.number() !== 1) return null;
  const flags = fields.number();
  const extraBytes = flags & 1 ? fields.number() : 0;
  if (flags & 2) fields.number();
  return { flags: fields.number(), extra: end - extraBytes, end };
};

/** What an archive says of itself, by its start (DODO-FMT-11). RAR 4: the mark, a header's checksum and type, then its flags. */
const flagsOf = (head: Uint8Array): number => (head[6] === 0 ? head[10]! : (mainOf(head)?.flags ?? 0));

/** Whether it is one part of a larger archive: opened alone, it would miss pages without a word. */
export const isRarPart = (head: Uint8Array): boolean => (flagsOf(head) & 0x01) !== 0;

/** Whether each file is packed after those before it. */
export const isSolidRar = (head: Uint8Array): boolean => (flagsOf(head) & (head[6] === 0 ? 0x08 : 0x04)) !== 0;

/** Where what an archive says of itself ends, by its start, and its first file begins; null when that is damaged. */
export const rarMainEnd = (head: Uint8Array): number | null => (head[6] === 0 ? 7 + (head[12]! | (head[13]! << 8)) : (mainOf(head)?.end ?? null));

/** Where a RAR 5 archive keeps copies of its files' headers, by its start; null when it has none. */
export const rarListPosition = (head: Uint8Array): number | null => {
  const main = head[6] === 0 ? null : mainOf(head);
  if (!main) return null;
  const end = Math.min(main.end, head.length);
  for (let at = main.extra; at < end; ) {
    const fields = new Fields(head, at);
    const size = fields.number();
    at = fields.at + size;
    if (fields.number() !== 1) continue;
    const distance = fields.number() & 1 ? fields.number() : 0;
    return distance ? MAIN + distance : null;
  }
  return null;
};

const crc32 = (bytes: Uint8Array): number => {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
};

/**
 * The copies in `list`, the bytes found at `position`, each with the place in the archive it is a copy of. They end at the
 * first one that is damaged or not whole: what is missing is read from its own place.
 */
export const rarListedHeads = (list: Uint8Array, position: number): { start: number; bytes: Uint8Array }[] => {
  const header = new Fields(list, 4);
  const headerBytes = header.number();
  let at = header.at + headerBytes;
  if (header.number() !== 3) return [];
  const flags = header.number();
  if (flags & 1) header.number();
  const end = flags & 2 ? Math.min(at + header.number(), list.length) : at;
  const view = new DataView(list.buffer, list.byteOffset, list.byteLength);
  const heads: { start: number; bytes: Uint8Array }[] = [];
  while (at + 4 < end) {
    const fields = new Fields(list, at + 4);
    const size = fields.number();
    const next = fields.at + size;
    if (!size || next > end || crc32(list.subarray(at + 4, next)) !== view.getUint32(at, true)) break;
    fields.number();
    const start = position - fields.number();
    const length = fields.number();
    if (start < 0 || fields.at + length > next) break;
    heads.push({ start, bytes: list.subarray(fields.at, fields.at + length) });
    at = next;
  }
  return heads;
};
