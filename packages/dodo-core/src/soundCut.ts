/**
 * A few seconds of a recording as a small sound file of its own, read without the rest (DODO-SYNC-02): every device can
 * decode that, and a streamed recording gives up only the parts it needs. No Node import: the phone runs it too.
 */
import { inBlocks, type FileSource } from "@space/library-import/audioFile";
import type { Audiobook } from "./audio";
import { mimeOfPart, MIME } from "./recordingFiles";

/** `startMs` is where the first sound of `bytes` is in the file it was cut from; at most a few frames before what was asked. */
export type SoundCut = { bytes: Uint8Array; startMs: number };

/** A decoder makes the first frames it is given only half. */
const LEAD_MS = 100;
/** No frame of MPEG layer 3 is longer. */
const MOST_FRAME_BYTES = 1_441;
/** The tables of an hour-long file take a few hundred thousand bytes; a damaged size must not fill the memory. */
const MOST_TABLE_BYTES = 16 * 1024 * 1024;

/** Far more than a minute of any sound has. */
const MOST_SAMPLES = 100_000;

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const joined = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

type Box = { type: string; start: number; end: number };

const boxesIn = async (source: FileSource, from: number, to: number): Promise<Box[]> => {
  const boxes: Box[] = [];
  for (let at = from; at + 8 <= to; ) {
    const head = await source.read(at, Math.min(16, to - at));
    const view = viewOf(head);
    let size = view.getUint32(0);
    let start = at + 8;
    if (size === 1 && head.length === 16) {
      size = view.getUint32(8) * 2 ** 32 + view.getUint32(12);
      start += 8;
    } else if (size === 0) size = to - at;
    if (at + size < start) throw new Error("a part of the sound file has no size");
    boxes.push({ type: String.fromCharCode(...head.subarray(4, 8)), start, end: Math.min(at + size, to) });
    at += size;
  }
  return boxes;
};

const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const head = new Uint8Array(8);
  viewOf(head).setUint32(0, 8 + parts.reduce((size, part) => size + part.length, 0));
  for (let index = 0; index < 4; index++) head[4 + index] = type.charCodeAt(index);
  return joined([head, ...parts]);
};
/** Big-endian numbers of 32 bits; most parts of an MP4 file are nothing else. */
const words = (...numbers: number[]): Uint8Array => {
  const bytes = new Uint8Array(numbers.length * 4);
  numbers.forEach((number, index) => viewOf(bytes).setUint32(index * 4, number));
  return bytes;
};
const UNITY = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

/**
 * The track's description of its codec (`stsd`), in the form every decoder reads. Older makers of audiobooks wrote
 * QuickTime's: 16 more bytes, and what the codec needs (`esds`) inside a `wave`. Android finds no sound in that.
 */
const plainFormat = (format: Uint8Array): Uint8Array => {
  const view = viewOf(format);
  // After 8 bytes, the first entry: its size and type, 28 bytes of its own, then the parts in it.
  if (format.length < 60 || view.getUint16(24) !== 1) return format;
  const find = (type: string, from: number, to: number): Uint8Array | null => {
    for (let at = from; at + 8 <= to; ) {
      const size = view.getUint32(at);
      if (size < 8 || at + size > to) return null;
      if (String.fromCharCode(...format.subarray(at + 4, at + 8)) === type) return format.subarray(at, at + size);
      at += size;
    }
    return null;
  };
  const end = Math.min(format.length, 8 + view.getUint32(8));
  const wave = find("wave", 60, end);
  const inWave = wave ? wave.byteOffset - format.byteOffset : 0;
  const codec = find("esds", 60, end) ?? (wave && find("esds", inWave + 8, inWave + wave.length));
  if (!codec) return format;
  const type = String.fromCharCode(...format.subarray(12, 16));
  const entry = box(type, format.subarray(16, 24), words(0, 0), format.subarray(32, 36), words(0), format.subarray(40, 44), codec);
  return joined([words(0, 1), entry]);
};

/** An MP4 file of one sound track, all its samples in one stretch. `format` is the track's own description of its codec. */
const soundFile = (format: Uint8Array, timescale: number, times: readonly { count: number; ticks: number }[], sizes: readonly number[], sound: Uint8Array): Uint8Array => {
  const ticks = times.reduce((sum, run) => sum + run.count * run.ticks, 0);
  const moov = (soundAt: number) =>
    box("moov",
      box("mvhd", words(0, 0, 0, timescale, ticks, 0x10000, 0x01000000, 0, 0, ...UNITY, 0, 0, 0, 0, 0, 0, 2)),
      box("trak",
        box("tkhd", words(3, 0, 0, 1, 0, ticks, 0, 0, 0, 0x01000000, ...UNITY, 0, 0)),
        box("mdia",
          box("mdhd", words(0, 0, 0, timescale, ticks, 0x55c40000)),
          box("hdlr", words(0, 0, 0x736f756e, 0, 0, 0), new Uint8Array(1)),
          box("minf",
            box("smhd", words(0, 0)),
            box("dinf", box("dref", words(0, 1), box("url ", words(1)))),
            box("stbl",
              box("stsd", plainFormat(format)),
              box("stts", words(0, times.length, ...times.flatMap(({ count, ticks }) => [count, ticks]))),
              box("stsc", words(0, 1, 1, sizes.length, 1)),
              box("stsz", words(0, 0, sizes.length, ...sizes)),
              box("stco", words(0, 1, soundAt)))))));
  const brand = box("ftyp", words(0x4d344120, 0, 0x4d344120, 0x6d703432, 0x69736f6d));
  return joined([brand, moov(brand.length + moov(0).length + 8), box("mdat", sound)]);
};

const cutMp4 = async (source: FileSource, startMs: number, durationMs: number): Promise<SoundCut> => {
  const inside = async (parent: Box, type: string) => (await boxesIn(source, parent.start, parent.end)).find((child) => child.type === type);
  const needed = async (parent: Box, ...path: string[]) => {
    let found = parent;
    for (const type of path) {
      const child = await inside(found, type);
      if (!child) throw new Error(`the sound file has no ${type}`);
      found = child;
    }
    return found;
  };
  const bytesOf = ({ start, end, type }: Box) => {
    if (end - start > MOST_TABLE_BYTES) throw new Error(`the sound file's ${type} is too large`);
    return source.read(start, end - start);
  };

  const movie = await needed({ type: "", start: 0, end: source.size }, "moov");
  let media: Box | undefined;
  for (const track of await boxesIn(source, movie.start, movie.end)) {
    if (track.type !== "trak") continue;
    const candidate = await needed(track, "mdia");
    const handler = await source.read((await needed(candidate, "hdlr")).start + 8, 4);
    if (String.fromCharCode(...handler) === "soun") {
      media = candidate;
      break;
    }
  }
  if (!media) throw new Error("the file has no sound");
  const header = viewOf(await bytesOf(await needed(media, "mdhd")));
  const timescale = header.getUint32(header.getUint8(0) === 1 ? 20 : 12);
  const table = await needed(media, "minf", "stbl");
  const parts = await boxesIn(source, table.start, table.end);
  const part = (type: string) => parts.find((child) => child.type === type);
  const required = (type: string) => {
    const found = part(type);
    if (!found) throw new Error(`the sound file has no ${type}`);
    return found;
  };

  // The samples wanted, and how long each plays.
  const durations = viewOf(await bytesOf(required("stts")));
  const from = Math.max(0, ((startMs - LEAD_MS) / 1000) * timescale);
  const to = ((startMs + durationMs) / 1000) * timescale;
  const times: { count: number; ticks: number }[] = [];
  let first = -1;
  let firstTicks = 0;
  let last = 0;
  for (let entry = 0, sample = 0, at = 0; entry < durations.getUint32(4) && at < to; entry++) {
    const count = durations.getUint32(8 + entry * 8);
    const ticks = durations.getUint32(12 + entry * 8);
    const skipped = ticks > 0 ? Math.min(count, Math.max(0, Math.floor((from - at) / ticks))) : 0;
    const taken = Math.min(count, ticks > 0 ? Math.ceil((to - at) / ticks) : count) - skipped;
    if (taken > 0) {
      if (first < 0) {
        first = sample + skipped;
        firstTicks = at + skipped * ticks;
      }
      times.push({ count: taken, ticks });
      last = sample + skipped + taken;
    }
    sample += count;
    at += count * ticks;
  }
  if (first < 0) throw new Error("the sound file ends before that");

  // Where they are: samples lie in chunks, whose places are listed.
  const chunkRuns = viewOf(await bytesOf(required("stsc")));
  const sizeTable = required("stsz");
  const [sameSize, samples] = [viewOf(await source.read(sizeTable.start + 4, 8)).getUint32(0), viewOf(await source.read(sizeTable.start + 8, 4)).getUint32(0)];
  last = Math.min(last, samples);
  if (last - first > MOST_SAMPLES || (!sameSize && samples * 4 > sizeTable.end - sizeTable.start)) throw new Error("the sound file's list of samples is damaged");
  const wide = part("co64");
  const places = wide ?? required("stco");
  const runs = chunkRuns.getUint32(4);
  const reads: { at: number; size: number }[] = [];
  const sizes: number[] = [];
  for (let run = 0, sample = 0; run < runs && sample < last; run++) {
    const chunk = chunkRuns.getUint32(8 + run * 12) - 1;
    const perChunk = chunkRuns.getUint32(12 + run * 12);
    const nextRun = run + 1 < runs ? chunkRuns.getUint32(8 + (run + 1) * 12) - 1 : Infinity;
    if (perChunk === 0 || nextRun <= chunk) throw new Error("the sound file's list of samples is damaged");
    const passed = Math.min(nextRun - chunk, Math.max(0, Math.floor((first - sample) / perChunk)));
    for (let index = chunk + passed, start = sample + passed * perChunk; index < nextRun && start < last; index++, start += perChunk) {
      const end = Math.min(start + perChunk, last);
      const size = sameSize ? null : viewOf(await source.read(sizeTable.start + 12 + start * 4, (end - start) * 4));
      const place = viewOf(await source.read(places.start + 8 + index * (wide ? 8 : 4), wide ? 8 : 4));
      let at = wide ? place.getUint32(0) * 2 ** 32 + place.getUint32(4) : place.getUint32(0);
      const read = { at: -1, size: 0 };
      for (let each = start; each < end; each++) {
        const bytes = size ? size.getUint32((each - start) * 4) : sameSize;
        if (each >= first) {
          if (read.at < 0) read.at = at;
          read.size += bytes;
          sizes.push(bytes);
        }
        at += bytes;
      }
      if (read.size > 0) reads.push(read);
    }
    sample += (nextRun - chunk) * perChunk;
  }
  if (sizes.length !== last - first || sizes.length === 0) throw new Error("the sound file's list of samples is damaged");
  if (reads.reduce((sum, { size }) => sum + size, 0) > MOST_TABLE_BYTES) throw new Error("the piece of sound is too large");
  const sound: Uint8Array[] = [];
  for (const { at, size } of reads) sound.push(await source.read(at, size));
  return { bytes: soundFile(await bytesOf(required("stsd")), timescale, times, sizes, joined(sound)), startMs: (firstTicks / timescale) * 1000 };
};

const MPEG1_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES = [44_100, 48_000, 32_000];

type Frame = { size: number; ms: number; mpeg1: boolean; mono: boolean };
/** The frame of MPEG layer 3 starting at `at`, null when none does. */
const frameAt = (bytes: Uint8Array, at: number): Frame | null => {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1]! & 0xe6) !== 0xe2) return null;
  const version = (bytes[at + 1]! >> 3) & 3;
  const mpeg1 = version === 3;
  const kbps = (mpeg1 ? MPEG1_KBPS : MPEG2_KBPS)[bytes[at + 2]! >> 4];
  const rate = SAMPLE_RATES[(bytes[at + 2]! >> 2) & 3];
  if (version === 1 || !kbps || !rate) return null;
  const hertz = rate / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const size = Math.floor(((mpeg1 ? 144_000 : 72_000) * kbps) / hertz) + ((bytes[at + 2]! >> 1) & 1);
  return { size, ms: ((mpeg1 ? 1_152 : 576) / hertz) * 1000, mpeg1, mono: bytes[at + 3]! >> 6 === 3 };
};
/** The first frame followed by another: sound can hold the mark of a frame by chance. */
const nextFrame = (bytes: Uint8Array): number => {
  for (let at = 0; at < bytes.length; at++) {
    const frame = frameAt(bytes, at);
    if (frame && (at + frame.size + 4 > bytes.length || frameAt(bytes, at + frame.size))) return at;
  }
  throw new Error("the file has no sound there");
};

/** How far into the sound a moment is, by the table of a file whose rate varies: the players go there by it too. */
const shareByTable = (table: Uint8Array, share: number): number => {
  const percent = share * 100;
  const index = Math.min(Math.floor(percent), 99);
  const here = table[index]!;
  const next = index === 99 ? 256 : table[index + 1]!;
  return (here + (next - here) * (percent - index)) / 256;
};

const cutMp3 = async (source: FileSource, fileMs: number, startMs: number, durationMs: number): Promise<SoundCut> => {
  const head = await source.read(0, Math.min(10, source.size));
  const tagged = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33;
  const tag = tagged ? 10 + ((head[6]! << 21) | (head[7]! << 14) | (head[8]! << 7) | head[9]!) + (head[5]! & 0x10 ? 10 : 0) : 0;
  const opening = await source.read(tag, Math.min(4 * MOST_FRAME_BYTES, source.size - tag));
  const first = nextFrame(opening);
  const frame = frameAt(opening, first)!;
  const info = first + 4 + (frame.mpeg1 ? (frame.mono ? 17 : 32) : frame.mono ? 9 : 17);
  const varies = String.fromCharCode(...opening.subarray(info, info + 4)) === "Xing";
  const flags = varies ? viewOf(opening).getUint32(info + 4) : 0;
  const tableAt = info + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0);
  const table = flags & 4 && tableAt + 100 <= opening.length ? opening.subarray(tableAt, tableAt + 100) : null;
  const soundAt = tag + first;
  const byteAt = (ms: number) => {
    const share = Math.min(Math.max(ms / fileMs, 0), 1);
    return soundAt + Math.floor((table ? shareByTable(table, share) : share) * (source.size - soundAt));
  };
  const cutMs = Math.max(0, startMs - LEAD_MS);
  if (cutMs >= fileMs) throw new Error("the sound file ends before that");
  const from = byteAt(cutMs);
  const to = Math.min(byteAt(startMs + durationMs) + MOST_FRAME_BYTES, source.size);
  if (to - from > MOST_TABLE_BYTES) throw new Error("the piece of sound is too large");
  const bytes = await source.read(from, to - from);
  return { bytes: bytes.subarray(nextFrame(bytes)), startMs: cutMs };
};

/** Cuts `durationMs` from `startMs` out of one sound file that lasts `fileMs`; less where it ends. Rejects when there is no sound there. */
export const cutSound = (file: FileSource & { mimeType: string; fileMs: number }, startMs: number, durationMs: number): Promise<SoundCut> => {
  const source = inBlocks(file);
  return file.mimeType === MIME.mp3 ? cutMp3(source, file.fileMs, startMs, durationMs) : cutMp4(source, startMs, durationMs);
};

/**
 * Cuts pieces out of a recording made of these files. `read` gives a part of one of them; it is asked again for the tables
 * of a file at each piece. A piece ends where its file does. Rejects past the end of the recording.
 * What it gives is what the recogniser listens to: a small sound file, and which part of it was asked for.
 */
export const recordingSound = (parts: Readonly<Audiobook["parts"]>, read: (part: number, offset: number, length: number) => Promise<Uint8Array>) => {
  let end = 0;
  const files = parts.map(({ name, sizeBytes, durationMs }, part) => {
    const startMs = end;
    end += durationMs;
    return { startMs, mimeType: mimeOfPart(name), size: sizeBytes, fileMs: durationMs, read: (offset: number, length: number) => read(part, offset, length) };
  });
  return async (startMs: number, durationMs: number): Promise<{ file: Uint8Array; fromMs: number; forMs: number }> => {
    const file = files.findLast((each) => each.startMs <= startMs);
    if (!file) throw new Error("the recording has no sound there");
    const cut = await cutSound(file, startMs - file.startMs, durationMs);
    return { file: cut.bytes, fromMs: Math.max(0, startMs - file.startMs - cut.startMs), forMs: durationMs };
  };
};
