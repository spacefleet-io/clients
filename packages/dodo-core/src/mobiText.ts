/**
 * The three ways a Kindle file packs its text. After foliate-js `mobi.js` at 78914aef4466eb960965702401634c2cb348e9b1
 * (MIT, licence in `packages/book-reader/vendor/foliate-js/LICENSE`), which trusts what the file declares.
 */
import { DamagedMobiError, isNamed, u16, u32, u8 } from "./mobiData";

export type Unpack = (packed: Uint8Array) => Uint8Array;

/** Real records unpack to 4 KB. */
const MAX_PACKED_BYTES = 1024 * 1024;
const MAX_UNPACKED_BYTES = 64 * 1024;
const MAX_NESTING = 32;
/** Codes read and bytes made for a whole book: entries may stand for others, so a small file can ask for endless work. */
const MAX_WORK = 256 * 1024 * 1024;

/** `(byte & 0x3fff) >> 3` back for `(byte & 7) + 3` bytes, a run of plain bytes, or a space and a letter. */
const unpackPalmDoc: Unpack = (packed) => {
  // Two bytes make at most ten.
  const out = new Uint8Array(packed.length * 5);
  let size = 0;
  for (let at = 0; at < packed.length; ) {
    const byte = packed[at++]!;
    if (byte === 0 || (byte > 8 && byte < 0x80)) out[size++] = byte;
    else if (byte <= 8) {
      const run = packed.subarray(at, at + byte);
      out.set(run, size);
      size += run.length;
      at += byte;
    } else if (byte >= 0xc0) {
      out[size++] = 32;
      out[size++] = byte ^ 0x80;
    } else if (at < packed.length) {
      const pair = (byte << 8) | packed[at++]!;
      const from = size - ((pair & 0x3fff) >> 3);
      if (from < 0 || from === size) throw new DamagedMobiError("its text repeats what it does not hold");
      // Byte by byte: the copy may run into itself.
      for (let index = 0; index < (pair & 7) + 3; index++) out[size++] = out[from + index]!;
    }
  }
  return out.subarray(0, size);
};

type Entry = { bytes: Uint8Array; state: "packed" | "unpacking" | "plain" };

/** HUFF/CDIC: codes of 1 to 32 bits, each for an entry of a dictionary whose entries may be packed the same way. */
const huffmanUnpacker = (huff: Uint8Array, dictionaries: readonly Uint8Array[]): Unpack => {
  if (!isNamed(huff, "HUFF")) throw new DamagedMobiError("its code table is missing");
  const byFirstByte = Array.from({ length: 256 }, (_, index) => u32(huff, u32(huff, 8) + index * 4));
  const byLength = Array.from({ length: 32 }, (_, index) => ({ min: u32(huff, u32(huff, 12) + index * 8), max: u32(huff, u32(huff, 12) + index * 8 + 4) }));

  const entries: Entry[] = [];
  for (const record of dictionaries) {
    if (!isNamed(record, "CDIC")) throw new DamagedMobiError("its dictionary is missing");
    const start = u32(record, 4);
    const total = u32(record, 8);
    const codeLength = u32(record, 12);
    if (codeLength > 16) throw new DamagedMobiError("its dictionary is too large");
    for (let left = Math.min(1 << codeLength, total - entries.length), index = 0; index < left; index++) {
      const at = start + u16(record, start + index * 2);
      const header = u16(record, at);
      entries.push({ bytes: record.subarray(at + 2, at + 2 + (header & 0x7fff)), state: header & 0x8000 ? "plain" : "packed" });
    }
  }

  let work = 0;
  const unpack = (packed: Uint8Array, depth: number): Uint8Array => {
    if (depth > MAX_NESTING) throw new DamagedMobiError("its dictionary never ends");
    let out = new Uint8Array(4096);
    let size = 0;
    const bits = packed.length * 8;
    for (let at = 0; at < bits; ) {
      const byte = at >> 3;
      const shift = at & 7;
      const high = ((packed[byte]! << 24) | ((packed[byte + 1] ?? 0) << 16) | ((packed[byte + 2] ?? 0) << 8) | (packed[byte + 3] ?? 0)) >>> 0;
      const next = shift ? ((high << shift) | ((packed[byte + 4] ?? 0) >> (8 - shift))) >>> 0 : high;
      const known = byFirstByte[next >>> 24]!;
      let length = known & 0x1f;
      let max = known >>> 8;
      if (!length) throw new DamagedMobiError("its code table is damaged");
      if (!(known & 0x80)) {
        while (length <= 32 && next >>> (32 - length) < byLength[length - 1]!.min) length++;
        if (length > 32) throw new DamagedMobiError("its code table is damaged");
        max = byLength[length - 1]!.max;
      }
      at += length;
      if (at > bits) break;

      const entry = entries[max - (next >>> (32 - length))];
      if (!entry || entry.state === "unpacking") throw new DamagedMobiError("its dictionary is damaged");
      if (entry.state === "packed") {
        entry.state = "unpacking";
        entry.bytes = unpack(entry.bytes, depth + 1);
        entry.state = "plain";
      }
      const { bytes } = entry;
      work += bytes.length + 1;
      if (size + bytes.length > MAX_UNPACKED_BYTES || work > MAX_WORK) throw new DamagedMobiError("its text is too large");
      if (size + bytes.length > out.length) {
        const larger = new Uint8Array(Math.max(out.length * 2, size + bytes.length));
        larger.set(out.subarray(0, size));
        out = larger;
      }
      out.set(bytes, size);
      size += bytes.length;
    }
    return out.slice(0, size);
  };
  return (packed) => unpack(packed, 0);
};

/** `record` gives a record of this book by its number; `huff` says which hold the code table and the dictionaries. */
export const textUnpacker = (compression: number, record: (index: number) => Uint8Array, huff: { first: number; count: number }): Unpack => {
  if (compression === 1) return (packed) => packed;
  const unpack = (() => {
    if (compression === 2) return unpackPalmDoc;
    if (compression !== 17480) throw new DamagedMobiError("its text is packed in an unknown way");
    // Read one by one, so a number no file has stops at the first missing record.
    const dictionaries: Uint8Array[] = [];
    for (let index = 1; index < huff.count; index++) dictionaries.push(record(huff.first + index));
    return huffmanUnpacker(record(huff.first), dictionaries);
  })();
  return (packed) => {
    if (packed.length > MAX_PACKED_BYTES) throw new DamagedMobiError("its text is too large");
    return unpack(packed);
  };
};

/** Drops what follows the text in its record: one entry per bit of `flags`, each ending with its own length. */
export const withoutTrailing = (record: Uint8Array, flags: number): Uint8Array => {
  let end = record.length;
  for (let entries = flags >>> 1; entries; entries >>>= 1) {
    if (!(entries & 1)) continue;
    let length = 0;
    for (let at = Math.max(0, end - 4); at < end; at++) {
      const byte = record[at]!;
      length = ((byte & 0x80 ? 0 : length) << 7) | (byte & 0x7f);
    }
    end -= Math.min(length, end);
  }
  // The rest of a letter cut in two, repeated from the next record.
  if (flags & 1 && end) end -= Math.min((u8(record, end - 1) & 3) + 1, end);
  return record.subarray(0, end);
};
