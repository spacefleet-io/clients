/**
 * @test-id PARROT-DESKTOP-TEMPO-SECTION-001
 * @level integration (the real loopback server on 127.0.0.1, the real background pass, the real section reader and
 *   Parrot's real tempo detector on a 25-minute WAV; the stored chunks and the IPC bridge are stand-ins)
 * @req PAR-FIELD-02
 * @why PAR-FIELD-02: a song longer than Chromium decodes whole (20 min) was skipped and kept its old tempo; Main
 *   2026-12-02: "don't skip songs over 20 min. Measure a bounded section of them instead". The pass now reads such a
 *   song a few MiB at a time with byte ranges and decodes only 10 minutes of its middle, so memory stays bounded. The
 *   song here plays 120 BPM clicks for its first and last 7.5 minutes and 200 BPM swing in its middle 10: the tempo kept
 *   is the middle's, the song is never decoded whole, and its end is never read.
 * @covers apps/parrot/desktop/src/renderer/src/tempoSection.ts
 * @covers apps/parrot/desktop/src/renderer/src/loudness.ts
 * @covers packages/parrot-core/src/audioStream.ts
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createParrotChunkReads, type ParrotChunkRef } from "@space/parrot-core";
import type { ParrotLibraryFile } from "@space/parrot-ingest";
import { TEMPO_DETECTOR_VERSION } from "@space/tempo";
import { startParrotPlaybackServer, type ParrotPlaybackServer } from "../src/main/playbackServer";
import type { ParrotDesktopTrack, ParrotMeasuredBpm } from "../src/shared/ipc";
import { startLoudnessPass } from "../src/renderer/src/loudness";
import { renderFixture } from "../../../../packages/tempo/tests/fixtures/synthetic";

const ID = "[PARROT-DESKTOP-TEMPO-SECTION-001]";
const renderer = globalThis as { window?: unknown; OfflineAudioContext?: unknown };
const log = (message: string, data?: unknown) => console.log(`${ID} ${message}`, data === undefined ? "" : JSON.stringify(data));

/**
 * Low, because the detector's work grows with it (a 10-minute section at 11,025 Hz ran past the limit on a loaded
 * runner) and the tempo reads the same; `packages/tempo` tests the detector itself at a song's rate.
 */
const RATE = 4_000;
/** Two, so that what follows the section is longer than one read of the file (4 MiB): its end must stay unread. */
const CHANNELS = 2;
const FRAME_BYTES = CHANNELS * 2;
const MINUTES = 25;

/**
 * `seconds` of music from one loop of `loopSeconds` (a whole number of beats), repeated: rendering every minute anew was
 * half of the test's CPU time, and ran it into its limit on a loaded runner.
 */
const loopOf = (bpm: number, pattern: "click" | "swing", loopSeconds: number, seconds: number): Float32Array => {
  const loop = renderFixture(bpm, pattern, { seconds: loopSeconds, rate: RATE });
  const out = new Float32Array(seconds * RATE);
  for (let at = 0; at < out.length; at += loop.length) out.set(loop.subarray(0, out.length - at), at);
  return out;
};

/** A 16-bit WAV with `samples` in each of its channels. */
const wav = (samples: Float32Array): Uint8Array => {
  const bytes = new Uint8Array(44 + samples.length * FRAME_BYTES);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => [...text].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * FRAME_BYTES, true);
  view.setUint16(32, FRAME_BYTES, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * FRAME_BYTES, true);
  for (let i = 0; i < samples.length; i += 1) {
    const level = Math.max(-1, Math.min(1, samples[i]!)) * 32_767;
    for (let channel = 0; channel < CHANNELS; channel += 1) view.setInt16(44 + i * FRAME_BYTES + channel * 2, level, true);
  }
  return bytes;
};

describe("@req PAR-FIELD-02 a song longer than 20 minutes is measured from a section of its middle", () => {
  let server: ParrotPlaybackServer | null = null;
  afterEach(async () => {
    await server?.close();
    server = null;
    delete renderer.window;
    delete renderer.OfflineAudioContext;
    vi.restoreAllMocks();
  });

  it("reads and decodes only the middle 10 minutes of a 25-minute song and keeps their tempo", async () => {
    const outer = loopOf(120, "click", 30, 7.5 * 60);
    const middle = loopOf(200, "swing", 60, 10 * 60);
    const samples = new Float32Array(outer.length * 2 + middle.length);
    samples.set(outer, 0);
    samples.set(middle, outer.length);
    samples.set(outer, outer.length + middle.length);
    const stored = wav(samples);
    const CHUNK = 1024 * 1024;
    const chunks = Array.from({ length: Math.ceil(stored.length / CHUNK) }, (_, idx) => ({
      idx,
      objectKey: `c${idx}`,
      plainOffset: idx * CHUNK,
      plainSize: Math.min(CHUNK, stored.length - idx * CHUNK),
    }));
    const file: ParrotLibraryFile = { id: "f-long", trackId: "long", mime: "audio/wav", codec: "pcm_s16le", sizeBytes: stored.length, chunks };
    const read = new Set<number>();
    const chunkOf = (chunk: ParrotChunkRef) => {
      read.add(chunks.findIndex((one) => one.objectKey === chunk.objectKey));
      return stored.subarray(chunk.plainOffset, chunk.plainOffset + chunk.plainSize);
    };
    server = await startParrotPlaybackServer({
      findFile: (id) => (id === file.id ? file : null),
      load: async (chunk) => chunkOf(chunk),
      loadForReading: async (chunk) => chunkOf(chunk),
      loadCover: async () => null,
      reads: createParrotChunkReads(),
      log: () => undefined,
    });
    const running = server;
    const lines: string[] = [];
    vi.spyOn(console, "info").mockImplementation((line: string) => void lines.push(line));
    const { promise: kept, resolve: onKept } = Promise.withResolvers<ParrotMeasuredBpm[]>();
    renderer.window = {
      parrot: {
        measureUrl: async (fileId: string) => running.readUrlFor(fileId),
        saveBpm: async (batch: ParrotMeasuredBpm[]) => {
          onKept(batch);
          return { ok: true, library: { bpmDetector: TEMPO_DETECTOR_VERSION, tracks: [] } };
        },
        saveLoudness: async () => ({ ok: false, error: "no loudness is measured here" }),
        keepBpmDetector: async () => ({ ok: true, library: { bpmDetector: TEMPO_DETECTOR_VERSION, tracks: [] } }),
      },
    };
    const wholeDecodes: number[] = [];
    renderer.OfflineAudioContext = class {
      decodeAudioData = async (bytes: ArrayBuffer) => {
        wholeDecodes.push(bytes.byteLength);
        throw new Error("the song is longer than the decoder takes whole");
      };
    };
    const track = {
      id: "long",
      fileId: file.id,
      gainDb: null,
      durationMs: MINUTES * 60_000,
      bpm: 100,
      bpmSource: "detected",
      fields: {},
    } as unknown as ParrotDesktopTrack;

    startLoudnessPass([track], 1, () => undefined);
    const batch = await kept;
    const chunksRead = [...read].sort((a, b) => a - b);
    log("kept", { batch, lines, chunksRead, chunkCount: chunks.length, wholeDecodes });
    expect(wholeDecodes).toEqual([]);
    expect(batch).toHaveLength(1);
    expect(batch[0]!.trackId).toBe("long");
    expect(Math.abs(batch[0]!.bpm! - 200)).toBeLessThan(4);
    expect(lines).toContain("[bpm] song long: 10 min of its middle (from 8 min of 25) decoded for its tempo");
    // The file is read up to the end of the section (the WAV header and the last Content-Range probe aside), never its end.
    const sectionEnd = 44 + Math.ceil(17.5 * 60 * RATE) * FRAME_BYTES;
    expect(Math.max(...chunksRead)).toBeLessThanOrEqual(Math.floor(sectionEnd / CHUNK) + 4);
    expect(read.has(chunks.length - 1)).toBe(false);
  }, 60_000);
});
