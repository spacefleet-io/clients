/**
 * @test-id PARROT-DESKTOP-BPM-PASS-001
 * @level integration (the real background pass and the real gate; the IPC bridge, the song's address, Web Audio's
 *   decoder and the beat detector are stand-ins)
 * @req PAR-FIELD-02
 * @why PAR-FIELD-02: "At import, each song's tempo is measured on the device … When the new version arrives on a desktop,
 *   it queues measuring for every existing song and works through them in the background." The pass that measures
 *   loudness measures the tempo from the same decode, skips a song whose tempo came from its tags or the user, keeps a
 *   song with no beat found as none so it is not measured again, and an import holds the tempos like it holds loudness.
 * @covers apps/parrot/desktop/src/renderer/src/bpm.ts
 * @covers apps/parrot/desktop/src/renderer/src/loudness.ts
 * @covers apps/parrot/desktop/src/main/loudnessGate.ts
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParrotDesktopTrack, ParrotMeasuredBpm } from "../src/shared/ipc";
import { createLoudnessGate } from "../src/main/loudnessGate";
import { startLoudnessPass } from "../src/renderer/src/loudness";

const ID = "[PARROT-DESKTOP-BPM-PASS-001]";
const log = (message: string, data?: unknown) => console.log(`${ID} ${message}`, data === undefined ? "" : JSON.stringify(data));

// The detector reads the decoded song's first sample as its tempo; a song decoded with 0 has no beat (the detector throws).
const analyzed: string[] = [];
vi.mock("web-audio-beat-detector", () => ({
  analyze: async (decoded: { label: string; getChannelData: (c: number) => Float32Array }) => {
    analyzed.push(decoded.label);
    const tempo = decoded.getChannelData(0)[0]!;
    if (tempo === 0) throw new Error("The given channelData does not contain any detectable beats.");
    return tempo;
  },
}));

const renderer = globalThis as { window?: unknown; OfflineAudioContext?: unknown };
const RATE = 48_000;
const TEMPO_OF: Record<string, number> = { "f-dance": 127.96, "f-ballad": 71.04, "f-speech": 0, "f-tagged": 99 };

const track = (id: string, fileId: string, extra: Partial<ParrotDesktopTrack> = {}) =>
  ({ id, fileId, gainDb: -6, durationMs: 3000, bpm: null, bpmSource: null, fields: {}, ...extra }) as unknown as ParrotDesktopTrack;

describe("@req PAR-FIELD-02 the background pass measures each song's tempo on this computer", () => {
  afterEach(() => {
    delete renderer.window;
    delete renderer.OfflineAudioContext;
  });

  it("measures every unmeasured song once, keeps no beat as none, and skips a tagged or typed tempo", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const asked: string[] = [];
    const batches: ParrotMeasuredBpm[][] = [];
    const { promise: saved, resolve: onSaved } = Promise.withResolvers<unknown>();
    renderer.window = {
      parrot: {
        measureUrl: async (fileId: string) => {
          asked.push(fileId);
          return `data:application/octet-stream;base64,${btoa(fileId)}`;
        },
        saveLoudness: async () => ({ ok: true, library: { loudness: true } }),
        saveBpm: async (batch: ParrotMeasuredBpm[]) => {
          log("saveBpm", batch);
          batches.push(batch);
          return { ok: true, library: { bpm: batch } };
        },
      },
    };
    renderer.OfflineAudioContext = class {
      decodeAudioData = async (bytes: ArrayBuffer) => {
        const label = new TextDecoder().decode(bytes);
        return { label, numberOfChannels: 1, sampleRate: RATE, duration: 3, getChannelData: () => Float32Array.of(TEMPO_OF[label] ?? 0) };
      };
    };
    const tracks = [
      track("dance", "f-dance"),
      track("ballad", "f-ballad"),
      track("speech", "f-speech"),
      track("tagged", "f-tagged", { bpm: 99, bpmSource: "tags" }),
      track("typed", "f-typed", { bpm: 140, bpmSource: "user" }),
      track("found-none", "f-none", { bpm: null, bpmSource: "none" }),
    ];
    log("phase: a library of 6 songs, 3 of them with no tempo yet");
    startLoudnessPass(tracks, (library) => {
      if ("bpm" in library) onSaved(library);
    });
    const library = await saved;
    log("phase: kept", { asked, analyzed, batches, library });
    expect(asked).toEqual(["f-dance", "f-ballad", "f-speech"]);
    expect(analyzed).toEqual(["f-dance", "f-ballad", "f-speech"]);
    expect(batches).toEqual([
      [
        { trackId: "dance", bpm: 128 },
        { trackId: "ballad", bpm: 71 },
        { trackId: "speech", bpm: null },
      ],
    ]);

    log("phase: the library reloads with the same songs; nothing is measured again this session");
    startLoudnessPass(tracks, () => undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(analyzed).toHaveLength(3);
    expect(batches).toHaveLength(1);
    vi.useRealTimers();
  });

  it("an import holds the measured tempos and keeps them in one publish at its end", async () => {
    const publishes: ParrotMeasuredBpm[][] = [];
    const lines: string[] = [];
    const gate = createLoudnessGate<string, ParrotMeasuredBpm>({
      name: "bpm",
      save: async (measured) => {
        publishes.push(measured);
        return "published";
      },
      heldResult: async () => "held",
      log: (line) => lines.push(line),
    });
    gate.pause();
    expect(await gate.save([{ trackId: "dance", bpm: 128 }])).toBe("held");
    expect(await gate.save([{ trackId: "speech", bpm: null }])).toBe("held");
    expect(publishes).toEqual([]);
    await gate.resume();
    log("gate", { publishes, lines });
    expect(publishes).toEqual([
      [
        { trackId: "dance", bpm: 128 },
        { trackId: "speech", bpm: null },
      ],
    ]);
    expect(lines.at(-1)).toBe("[bpm] import over: keeping the 2 held song(s)");
  });
});
