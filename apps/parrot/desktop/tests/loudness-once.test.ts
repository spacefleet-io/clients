/**
 * @test-id PARROT-DESKTOP-LOUDNESS-ONCE-001
 * @level integration (the real loudness pass; the IPC bridge, the song's address and Web Audio's decoder are stand-ins)
 * @req PAR-PLAY-03
 * @bugfix @regression-proof
 * @why PAR-PLAY-03: "each song's loudness is measured once, at import". The library reloads several times while an
 *   import publishes (snapshots v1086, v1087 and v1088 within 15 s of each other), and every reload stopped the running
 *   pass and started a new one. A stopped pass still read and decoded its song, then threw the result away, and the new
 *   pass read and decoded the same song again: Parrot 0.1.89's macOS smoke (CHECKED macos-installed, run 59738) logged
 *   "measuring 1 song(s)" 4 times and served the same song's 864 480 bytes 4 times on x64, 3 times on arm64. Under
 *   Rosetta 2 the value came 37 s after the first pass started, and the smoke's click on the Library tab, made in that
 *   window, timed out after its click waiting on the renderer. A pass started while the song is already being read
 *   now waits for that reading instead of starting its own, and keeps its result.
 * @covers apps/parrot/desktop/src/renderer/src/loudness.ts
 */
import { afterEach, describe, expect, it } from "vitest";
import type { ParrotLibraryTrack } from "@space/parrot-ingest";
import { TEMPO_DETECTOR_VERSION } from "@space/tempo";
import { startLoudnessPass } from "../src/renderer/src/loudness";

const ID = "[PARROT-DESKTOP-LOUDNESS-ONCE-001]";
// The renderer's globals the pass reads (node has neither): the preload bridge and Web Audio's offline decoder.
const renderer = globalThis as { window?: unknown; OfflineAudioContext?: unknown };
const log = (message: string, data?: unknown) => console.log(`${ID} ${message}`, data === undefined ? "" : JSON.stringify(data));

const RATE = 48_000;
// A 3 s tone at -20 dBFS stands in for the decoded song.
const tone = Float32Array.from({ length: 3 * RATE }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / RATE));

describe("@req PAR-PLAY-03 the loudness pass measures a song once, however often the library reloads", () => {
  afterEach(() => {
    delete renderer.window;
    delete renderer.OfflineAudioContext;
  });

  it("a pass restarted while the song is being decoded reuses that decode and keeps its value", async () => {
    const measureAsked: string[] = [];
    const decodes: number[] = [];
    const savedBatches: unknown[] = [];
    const { promise: saved, resolve: onSaved } = Promise.withResolvers<unknown>();
    const { promise: decoding, resolve: onDecoding } = Promise.withResolvers<void>();
    const { promise: gate, resolve: openGate } = Promise.withResolvers<void>();
    renderer.window = {
      parrot: {
        measureUrl: async (fileId: string) => {
          measureAsked.push(fileId);
          log("measureUrl", { fileId, calls: measureAsked.length });
          return "data:application/octet-stream;base64,AAECAwQFBgc=";
        },
        saveLoudness: async (batch: unknown) => {
          log("saveLoudness", batch);
          savedBatches.push(batch);
          return { ok: true, library: { batch } };
        },
      },
    };
    renderer.OfflineAudioContext = class {
      decodeAudioData = async (bytes: ArrayBuffer) => {
        decodes.push(bytes.byteLength);
        log("decodeAudioData", { bytes: bytes.byteLength, calls: decodes.length });
        onDecoding();
        await gate;
        return { numberOfChannels: 1, sampleRate: RATE, getChannelData: () => tone };
      };
    };
    const track = { id: "t-once", fileId: "f-once", gainDb: null, durationMs: 3000 } as unknown as ParrotLibraryTrack;

    log("phase: the import's first library snapshot starts the pass");
    const stopFirst = startLoudnessPass([track], TEMPO_DETECTOR_VERSION, (library) => onSaved(library));
    await decoding;
    log("phase: the song is being decoded; two more snapshots reload the library (the effect stops and restarts the pass)");
    stopFirst();
    const stopSecond = startLoudnessPass([{ ...track }], TEMPO_DETECTOR_VERSION, (library) => onSaved(library));
    stopSecond();
    startLoudnessPass([{ ...track }], TEMPO_DETECTOR_VERSION, (library) => onSaved(library));
    log("phase: the decode ends", { measureAsked, decodes });
    openGate();

    const library = await saved;
    log("phase: saved", { measureAsked, decodes, savedBatches, library });
    expect(measureAsked).toEqual(["f-once"]);
    expect(decodes).toHaveLength(1);
    expect(savedBatches).toHaveLength(1);
    expect(savedBatches[0]).toEqual([expect.objectContaining({ trackId: "t-once" })]);
  });
});
