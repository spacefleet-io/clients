/**
 * @test-id DODO-CORE-SOUND-CUT-001
 * @level unit (real recordings made by testing/fixtures/audio/make.sh)
 * @req DODO-SYNC-02[dodo]
 * @why Going from the recording to the text starts with hearing a few seconds of it. The wrong seconds open the wrong
 *      page, and reading more of the file than those seconds need makes a streamed switch slow.
 * @covers packages/dodo-core/src/soundCut.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { describeAudio } from "../src/audio";
import { cutSound, recordingSound } from "../src/soundCut";

const recording = (name: string) => Buffer.from(readFileSync(path.join(import.meta.dir, "../testing/fixtures/audio", name)));
const cut = (bytes: Uint8Array, mimeType: string, fileMs: number, startMs: number, durationMs: number) =>
  cutSound({ size: bytes.length, mimeType, fileMs, read: async (offset, length) => bytes.slice(offset, offset + length) }, startMs, durationMs);
const lengthOf = async (bytes: Uint8Array, name: string) =>
  (await describeAudio({ size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length) }, name))?.durationMs ?? 0;
/** The sound itself: what follows the head of the last part. */
const soundOf = (bytes: Uint8Array) => Buffer.from(bytes).subarray(Buffer.from(bytes).lastIndexOf("mdat") + 4);

describe("a piece of an MP4 recording", () => {
  const book = recording("book.m4b");
  const whole = () => cut(book, "audio/mp4", 4_000, 0, 60_000);

  it("is a sound file as long as asked, starting just before the moment asked for", async () => {
    const piece = await cut(book, "audio/mp4", 4_000, 2_000, 1_000);
    expect(piece.startMs).toBeGreaterThan(1_800);
    expect(piece.startMs).toBeLessThanOrEqual(1_900);
    expect(Math.abs((await lengthOf(piece.bytes, "piece.m4b")) - (3_000 - piece.startMs))).toBeLessThan(50);
  });

  it("holds the sound of that moment", async () => {
    const all = await whole();
    const early = soundOf((await cut(book, "audio/mp4", 4_000, 0, 2_000)).bytes);
    const later = await cut(book, "audio/mp4", 4_000, 2_100, 60_000);
    const sound = soundOf(all.bytes);
    expect(sound.subarray(0, early.length).equals(early)).toBe(true);
    // What is left of the recording from there, and nothing else.
    expect(sound.subarray(-soundOf(later.bytes).length).equals(soundOf(later.bytes))).toBe(true);
    expect(Math.abs((await lengthOf(later.bytes, "piece.m4b")) - (4_000 - later.startMs))).toBeLessThan(100);
  });

  it("describes its sound the plain way when the recording does it QuickTime's way, which Android cannot read", async () => {
    // The same recording with QuickTime's 16 more bytes, and the codec's own part inside a `wave`.
    const entry = book.indexOf("mp4a", book.indexOf("stsd")) - 4;
    const codec = book.indexOf("esds", entry) - 4;
    const codecEnd = codec + book.readUInt32BE(codec);
    const wave = Buffer.concat([Buffer.alloc(4), Buffer.from("wave"), book.subarray(codec, codecEnd)]);
    wave.writeUInt32BE(wave.length, 0);
    const older = Buffer.concat([book.subarray(0, entry + 36), Buffer.alloc(16), wave, book.subarray(codecEnd)]);
    older.writeUInt16BE(1, entry + 16);
    older.writeUInt32BE(older.readUInt32BE(entry) + 24, entry);
    for (const type of ["moov", "trak", "mdia", "minf", "stbl", "stsd"]) {
      const at = older.lastIndexOf(type, entry) - 4;
      older.writeUInt32BE(older.readUInt32BE(at) + 24, at);
    }
    // The sound comes first in this file, so nothing that points at it moves.
    expect(book.indexOf("mdat")).toBeLessThan(entry);

    const piece = Buffer.from((await cut(older, "audio/mp4", 4_000, 0, 60_000)).bytes);
    expect(piece.equals(Buffer.from((await whole()).bytes))).toBe(true);
  });

  it("is refused past the end of the recording and from a damaged file", async () => {
    await expect(cut(book, "audio/mp4", 4_000, 60_000, 1_000)).rejects.toThrow("ends before");
    const damaged = Buffer.from(book);
    // Says it has four thousand million samples.
    damaged.writeUInt32BE(0xffffffff, damaged.indexOf("stsz") + 12);
    damaged.writeUInt32BE(0xffffffff, damaged.indexOf("stts") + 12);
    await expect(cut(damaged, "audio/mp4", 4_000, 0, 600_000_000)).rejects.toThrow("damaged");
  });
});

describe("a piece of an MP3 recording", () => {
  const book = recording("chapters.mp3");

  it("starts on a frame, at the moment asked for", async () => {
    const piece = await cut(book, "audio/mpeg", 4_024, 2_000, 1_000);
    expect(piece.startMs).toBe(1_900);
    expect([piece.bytes[0], piece.bytes[1]! & 0xe0]).toEqual([0xff, 0xe0]);
    const at = book.indexOf(piece.bytes);
    // 16 kbit/s: two bytes a millisecond, after the tags.
    const soundAt = book.length - 4_024 * 2;
    expect(Math.abs((at - soundAt) / 2 - 1_900)).toBeLessThan(120);
    expect(piece.bytes.length / 2).toBeGreaterThan(1_050);
  });

  it("is found by the file's own table when its rate varies", async () => {
    // The table gives, for each hundredth of the time, its place in the file in parts of 256.
    const varied = Buffer.from(book);
    const mark = varied.indexOf("Info");
    varied.write("Xing", mark, "latin1");
    const flags = varied.readUInt32BE(mark + 4);
    expect(flags & 4).toBe(4);
    const table = mark + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0);
    for (let percent = 0; percent < 100; percent++) varied[table + percent] = Math.min(255, percent < 50 ? percent : 50 + (percent - 50) * 4);
    const piece = await cut(varied, "audio/mpeg", 4_024, 2_112, 500);
    // Half the time is a fifth of the sound there; without the table it would be half.
    const soundAt = book.length - 4_024 * 2;
    expect(Math.abs((varied.indexOf(piece.bytes) - soundAt) / (4_024 * 2) - 50 / 256)).toBeLessThan(0.05);
  });

  it("is refused past the end of the recording and where there is no sound", async () => {
    await expect(cut(book, "audio/mpeg", 4_024, 60_000, 1_000)).rejects.toThrow("ends before");
    await expect(cut(Buffer.alloc(50_000), "audio/mpeg", 4_024, 0, 1_000)).rejects.toThrow("no sound");
  });
});

it("reads a few parts of a long recording, not all of it", async () => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0xc0]);
  let asked = 0;
  const size = 417 * 100_000;
  const read = async (offset: number, length: number) => {
    asked += length;
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index++) bytes[index] = frame[(offset + index) % 417]!;
    return bytes;
  };
  await cutSound({ size, mimeType: "audio/mpeg", fileMs: 2_612_245, read }, 1_800_000, 8_000);
  expect(asked).toBeLessThan(size / 100);
});

describe("a piece of a recording made of several files", () => {
  const files = [recording("chapters.mp3"), recording("book.m4b")];
  const parts = [
    { name: "01.mp3", sizeBytes: files[0]!.length, durationMs: 4_024 },
    { name: "02.m4b", sizeBytes: files[1]!.length, durationMs: 4_000 },
  ];
  const sound = recordingSound(parts, async (part, offset, length) => files[part]!.slice(offset, offset + length));

  it("comes from the file that holds the moment, counted from that file's start", async () => {
    const first = await sound(2_000, 1_000);
    expect(Buffer.from(first.file).equals(Buffer.from((await cut(files[0]!, "audio/mpeg", 4_024, 2_000, 1_000)).bytes))).toBe(true);
    expect([first.fromMs, first.forMs]).toEqual([100, 1_000]);
    const alone = await cut(files[1]!, "audio/mp4", 4_000, 2_000, 1_000);
    const second = await sound(4_024 + 2_000, 1_000);
    expect(Buffer.from(second.file).equals(Buffer.from(alone.bytes))).toBe(true);
    expect(second.fromMs).toBe(2_000 - alone.startMs);
  });

  it("starts with the file when the moment does", async () => {
    expect((await sound(4_024, 1_000)).fromMs).toBe(0);
  });
});
