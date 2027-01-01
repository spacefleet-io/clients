/**
 * Reads single files out of a ZIP through ranged reads: a book of hundreds of megabytes is never held in memory to
 * read its title. The archive is untrusted: every offset and size it declares is checked before it is used.
 */
import { inflateSync } from "fflate";

/** A file read by range; `read` answers fewer bytes only at the end of the file. */
export type BookFileSource = { size: number; read: (offset: number, length: number) => Promise<Uint8Array> };

/** The file is no ZIP at all. */
export class NotAZipError extends Error {
  constructor() {
    super("not a ZIP file");
    this.name = "NotAZipError";
  }
}

/** A ZIP that is cut short, damaged, or declares sizes that cannot be true. */
export class DamagedZipError extends Error {
  constructor(reason: string) {
    super(`unreadable ZIP: ${reason}`);
    this.name = "DamagedZipError";
  }
}

/** The entry is protected by a password. */
export class LockedZipEntryError extends Error {
  constructor(name: string) {
    super(`password-protected ZIP entry: ${name}`);
    this.name = "LockedZipEntryError";
  }
}

type ZipEntry = { encrypted: boolean; method: number; packedSize: number; size: number; headerOffset: number };

export type ZipReader = {
  /** Every entry, folders too, in the archive's order. */
  names: readonly string[];
  has: (name: string) => boolean;
  /** The size the archive declares for the entry, 0 when there is none. */
  sizeOf: (name: string) => number;
  /** The entry opens with a password only. */
  isLocked: (name: string) => boolean;
  /** The entry's bytes, or null when there is none; an entry over `maxBytes` is refused before it is unpacked. */
  read: (name: string, maxBytes: number) => Promise<Uint8Array | null>;
};

const LOCAL_HEADER = 0x04034b50;
const DIRECTORY_ENTRY = 0x02014b50;
const DIRECTORY_END = 0x06054b50;
const DIRECTORY_END_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;
/** The end of a ZIP, read first to find its list of files. */
export const ZIP_END_BYTES = DIRECTORY_END_SIZE + MAX_COMMENT_SIZE;
/** Far above any real book's list of files (about 80 bytes each). */
const MAX_DIRECTORY_BYTES = 16 * 1024 * 1024;

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const readExactly = async (source: BookFileSource, offset: number, length: number): Promise<Uint8Array> => {
  if (offset < 0 || offset + length > source.size) throw new DamagedZipError("it points past the end of the file");
  const bytes = await source.read(offset, length);
  if (bytes.length !== length) throw new DamagedZipError("the file is shorter than expected");
  return bytes;
};

const findDirectory = async (source: BookFileSource) => {
  const tailSize = Math.min(source.size, ZIP_END_BYTES);
  const tail = await readExactly(source, source.size - tailSize, tailSize);
  const view = viewOf(tail);
  for (let at = tail.length - DIRECTORY_END_SIZE; at >= 0; at -= 1) {
    if (view.getUint32(at, true) !== DIRECTORY_END) continue;
    return { size: view.getUint32(at + 12, true), offset: view.getUint32(at + 16, true) };
  }
  throw new DamagedZipError("its list of files is missing");
};

const utf8 = new TextDecoder("utf-8", { fatal: true });
const latin1 = new TextDecoder("latin1");
/** Older tools write names in the alphabet of their computer: read as UTF-8, two of them could become one name. */
const nameOf = (bytes: Uint8Array): string => {
  try {
    return utf8.decode(bytes);
  } catch {
    return latin1.decode(bytes);
  }
};

export const openZip = async (source: BookFileSource): Promise<ZipReader> => {
  if (source.size < 4 || viewOf(await readExactly(source, 0, 4)).getUint32(0, true) !== LOCAL_HEADER) throw new NotAZipError();
  const directory = await findDirectory(source);
  // A ZIP64 archive (over 4 GB) says 0xffffffff here; no book is that big.
  if (directory.size > MAX_DIRECTORY_BYTES) throw new DamagedZipError("its list of files is too long");
  const bytes = await readExactly(source, directory.offset, directory.size);
  const view = viewOf(bytes);
  const entries = new Map<string, ZipEntry>();
  for (let at = 0; at + 46 <= bytes.length && view.getUint32(at, true) === DIRECTORY_ENTRY; ) {
    const nameEnd = at + 46 + view.getUint16(at + 28, true);
    entries.set(nameOf(bytes.subarray(at + 46, nameEnd)), {
      encrypted: (view.getUint16(at + 8, true) & 1) === 1,
      method: view.getUint16(at + 10, true),
      packedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      headerOffset: view.getUint32(at + 42, true),
    });
    at = nameEnd + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }

  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    sizeOf: (name) => entries.get(name)?.size ?? 0,
    isLocked: (name) => entries.get(name)?.encrypted ?? false,
    async read(name, maxBytes) {
      const entry = entries.get(name);
      if (!entry) return null;
      if (entry.encrypted) throw new LockedZipEntryError(name);
      if (entry.size > maxBytes || entry.packedSize > maxBytes) throw new DamagedZipError(`${name} is too big`);
      const header = viewOf(await readExactly(source, entry.headerOffset, 30));
      if (header.getUint32(0, true) !== LOCAL_HEADER) throw new DamagedZipError(`${name} is not where the list says`);
      const packed = await readExactly(source, entry.headerOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true), entry.packedSize);
      if (entry.method === 0) {
        if (packed.length !== entry.size) throw new DamagedZipError(`${name} does not have the size it declares`);
        return packed;
      }
      if (entry.method !== 8) throw new DamagedZipError(`${name} is packed in an unknown way`);
      let unpacked: Uint8Array;
      try {
        // A buffer given to fflate never grows, so an entry that unpacks to more than it declares costs no memory;
        // the spare byte tells such an entry apart.
        unpacked = inflateSync(packed, { out: new Uint8Array(entry.size + 1) });
      } catch (error) {
        throw new DamagedZipError(`${name} cannot be unpacked (${error instanceof Error ? error.message : String(error)})`);
      }
      if (unpacked.length !== entry.size) throw new DamagedZipError(`${name} does not have the size it declares`);
      return unpacked;
    },
  };
};
