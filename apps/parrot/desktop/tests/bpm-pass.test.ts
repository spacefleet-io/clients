/**
 * @test-id PARROT-DESKTOP-BPM-PASS-001
 * @level integration (the real background pass and the real gate; the IPC bridge and its library, the song's address,
 *   Web Audio's decoder, the computer's storage and the tempo detector's worker are stand-ins)
 * @req PAR-FIELD-02
 * @why PAR-FIELD-02: "At import, each song's tempo is measured on the device … When the new version arrives on a desktop,
 *   it queues measuring for every existing song and works through them in the background." The pass that measures
 *   loudness measures the tempo from the same decode, skips only a tempo the user typed, keeps a song with no beat found
 *   as none so it is not measured again, and an import holds the tempos like it holds loudness. Chris 2026-12-02: "make
 *   sure if someone boots from the update that their library gets reanalysed and non manually set bpms are recalculated
 *   and reset without the user having to do anything", and a tempo from the file's tags is replaced too. A library
 *   measured by an older detector is measured again once, every detected, none or tagged song, its new reading kept
 *   whatever it says; a quit or a song not read carries on next launch, and only then the new detector is recorded.
 * @covers apps/parrot/desktop/src/renderer/src/bpm.ts
 * @covers apps/parrot/desktop/src/renderer/src/loudness.ts
 * @covers apps/parrot/desktop/src/main/loudnessGate.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEMPO_DETECTOR_VERSION } from "@space/tempo";
import type { ParrotDesktopTrack, ParrotMeasuredBpm } from "../src/shared/ipc";
import type * as TempoSectionModule from "../src/renderer/src/tempoSection";
import { createLoudnessGate } from "../src/main/loudnessGate";
import { rendererConsoleLine } from "../src/main/rendererConsole";
// Imported once while the file is collected, so the pass's module graph is transformed (React Compiler included)
// before any test starts and no test pays that inside its 15 s: on a loaded runner the first `launch` took longer than
// that, timed out, and its pass, still running, measured its songs into the next tests (quick-checks run 76365).
// `launch` still imports a fresh instance after `vi.resetModules()`; only the transform is reused.
import "../src/renderer/src/loudness";

const ID = "[PARROT-DESKTOP-BPM-PASS-001]";
const log = (message: string, data?: unknown) => console.log(`${ID} ${message}`, data === undefined ? "" : JSON.stringify(data));

// The detector reads the decoded song's first sample as its tempo (to 0.1 BPM, like the real one); 0 is no beat found.
const analyzed: string[] = [];
vi.mock("../src/renderer/src/tempo", () => ({
  measureTempo: async (decoded: { label: string; getChannelData: (c: number) => Float32Array }) => {
    analyzed.push(decoded.label);
    const tempo = decoded.getChannelData(0)[0]!;
    return tempo === 0 ? null : { bpm: Math.round(tempo * 10) / 10, confidence: 0.5 };
  },
}));

const renderer = globalThis as { window?: unknown; OfflineAudioContext?: unknown; localStorage?: unknown };

// The section reader of a long song (tested on its own in tempo-section.test.ts) answers like the decoder below.
const sections: Array<{ fileId: string; durationMs: number }> = [];
vi.mock("../src/renderer/src/tempoSection", async (importOriginal) => ({
  ...(await importOriginal<typeof TempoSectionModule>()),
  readTempoSection: async (url: string, durationMs: number) => {
    const label = atob(url.split(",")[1]!);
    sections.push({ fileId: label, durationMs });
    return { label, numberOfChannels: 1, sampleRate: RATE, fromMs: durationMs / 2 - 5 * 60_000, getChannelData: () => Float32Array.of(TEMPO_OF[label] ?? 0) };
  },
}));
const RATE = 48_000;
const TEMPO_OF: Record<string, number> = {
  "f-dance": 127.96,
  "f-ballad": 71.04,
  "f-speech": 0,
  "f-tagged": 152.31,
  "f-bugle": 200.43,
  "f-blues": 198.02,
  "f-quiet": 0,
  "f-faded": 0,
  "f-papercut": 150.2,
  "f-mix": 174.62,
};

const decoder = () =>
  class {
    decodeAudioData = async (bytes: ArrayBuffer) => {
      const label = new TextDecoder().decode(bytes);
      return { label, numberOfChannels: 1, sampleRate: RATE, duration: 3, getChannelData: () => Float32Array.of(TEMPO_OF[label] ?? 0) };
    };
  };

const track = (id: string, fileId: string | null, extra: Partial<ParrotDesktopTrack> = {}) =>
  ({ id, fileId, gainDb: -6, durationMs: 3000, bpm: null, bpmSource: null, fields: {}, ...extra }) as unknown as ParrotDesktopTrack;

/** The computer's storage, kept across the launches a test makes. */
const storage = new Map<string, string>();

/**
 * One launch of the app on `library`: a fresh renderer (the pass's module state starts empty, the computer's storage
 * stays), whose IPC applies measured tempos to the library like main does (never over the user's) and records the
 * detector. `unreadable` files fail to read.
 */
const launch = async (library: { bpmDetector: number; tracks: ParrotDesktopTrack[] }, unreadable: readonly string[] = []) => {
  vi.resetModules();
  const batches: ParrotMeasuredBpm[][] = [];
  const detectors: number[] = [];
  const reports: string[] = [];
  vi.spyOn(console, "info").mockImplementation((line: string) => {
    if (line.startsWith("[bpm] detector v")) reports.push(line);
  });
  renderer.window = {
    parrot: {
      measureUrl: async (fileId: string) => {
        if (unreadable.includes(fileId)) throw new Error("storage unreachable");
        return `data:application/octet-stream;base64,${btoa(fileId)}`;
      },
      saveLoudness: async () => ({ ok: true, library }),
      saveBpm: async (batch: ParrotMeasuredBpm[]) => {
        log("saveBpm", batch);
        batches.push(batch);
        library.tracks = library.tracks.map((row) => {
          const measured = batch.find((entry) => entry.trackId === row.id);
          if (!measured || row.bpmSource === "user") return row;
          return { ...row, bpm: measured.bpm, bpmSource: measured.bpm === null ? "none" : "detected" };
        });
        return { ok: true, library };
      },
      keepBpmDetector: async (version: number) => {
        log("keepBpmDetector", { version, batchesSoFar: batches.length });
        detectors.push(version);
        library.bpmDetector = version;
        return { ok: true, library };
      },
    },
  };
  renderer.OfflineAudioContext = decoder();
  // Imported per launch, after `vi.resetModules()`: a static import would keep one renderer's state for every launch.
  const { startLoudnessPass } = await import("../src/renderer/src/loudness");
  return { startLoudnessPass, batches, detectors, reports };
};

/** Lets the pass run until `done` holds. */
const until = async (done: () => boolean) => {
  for (let step = 0; step < 400 && !done(); step += 1) await vi.advanceTimersByTimeAsync(50);
  expect(done()).toBe(true);
};

const tempoOf = (library: { tracks: ParrotDesktopTrack[] }) => Object.fromEntries(library.tracks.map((row) => [row.id, [row.bpm, row.bpmSource]]));

describe("@req PAR-FIELD-02 the background pass measures each song's tempo on this computer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    analyzed.length = 0;
    storage.clear();
    renderer.localStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    };
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete renderer.window;
    delete renderer.OfflineAudioContext;
    delete renderer.localStorage;
  });

  it("measures every song without a measured tempo once, tagged ones included, keeps no beat as none, skips a typed tempo", async () => {
    const library = {
      bpmDetector: TEMPO_DETECTOR_VERSION,
      tracks: [
        track("dance", "f-dance"),
        track("ballad", "f-ballad"),
        track("speech", "f-speech"),
        track("tagged", "f-tagged", { bpm: 99, bpmSource: "tags" }),
        track("typed", "f-typed", { bpm: 140, bpmSource: "user" }),
        track("found-none", "f-none", { bpm: null, bpmSource: "none" }),
      ],
    };
    const app = await launch(library);
    log("phase: a library of 6 songs, 3 with no tempo yet and 1 with its file's tag tempo");
    app.startLoudnessPass(library.tracks, library.bpmDetector, () => undefined);
    await until(() => app.batches.length === 1);
    log("phase: kept", { analyzed, batches: app.batches, tempos: tempoOf(library) });
    expect(analyzed).toEqual(["f-dance", "f-ballad", "f-speech", "f-tagged"]);
    expect(app.batches).toEqual([
      [
        { trackId: "dance", bpm: 128 },
        { trackId: "ballad", bpm: 71 },
        { trackId: "speech", bpm: null },
        { trackId: "tagged", bpm: 152.3 },
      ],
    ]);
    expect(tempoOf(library).typed).toEqual([140, "user"]);
    expect(tempoOf(library).tagged).toEqual([152.3, "detected"]);

    log("phase: the library reloads with the same songs; nothing is measured again this session");
    app.startLoudnessPass(library.tracks, library.bpmDetector, () => undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(analyzed).toHaveLength(4);
    expect(app.batches).toHaveLength(1);
    expect(app.detectors).toEqual([]);
  });

  // A reload that stopped the pass after its last song left the tempo waiting 30 s for a fuller batch (CHECKED run 93150).
  it("a reload right after the last song is measured keeps its tempo at once", async () => {
    const library = { bpmDetector: TEMPO_DETECTOR_VERSION, tracks: [track("dance", "f-dance")] };
    const app = await launch(library);
    const stop = app.startLoudnessPass(library.tracks, library.bpmDetector, () => undefined);
    for (let step = 0; step < 200 && analyzed.length === 0; step += 1) await vi.advanceTimersByTimeAsync(1);
    expect(analyzed).toEqual(["f-dance"]);
    expect(app.batches).toEqual([]);
    log("phase: the library reloads before the pass ended");
    stop();
    app.startLoudnessPass([...library.tracks], library.bpmDetector, () => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(app.batches).toEqual([[{ trackId: "dance", bpm: 128 }]]);
  });

  it("an older detector's library is measured again by itself, every non-typed tempo replaced whatever it reads, then records the new detector", async () => {
    const library = {
      bpmDetector: 1,
      tracks: [
        track("bugle", "f-bugle", { bpm: 100, bpmSource: "detected" }),
        track("blues", "f-blues", { bpm: 99, bpmSource: "detected" }),
        track("papercut", "f-papercut", { bpm: 150.2, bpmSource: "detected" }),
        track("faded", "f-faded", { bpm: 88, bpmSource: "detected" }),
        track("quiet", "f-quiet", { bpm: null, bpmSource: "none" }),
        track("old-tagged", "f-tagged", { bpm: 99, bpmSource: "tags" }),
        track("old-typed", "f-old-typed", { bpm: 140, bpmSource: "user" }),
        track("not-stored", null, { bpm: 120, bpmSource: "detected" }),
        track("long-mix", "f-mix", { bpm: 124, bpmSource: "detected", durationMs: 75 * 60_000 }),
      ],
    };
    const app = await launch(library);
    log("phase: a library whose tempos come from detector 1 (Benny's Bugle read 100, St Louis Blues 99)");
    app.startLoudnessPass(library.tracks, library.bpmDetector, () => undefined);
    await until(() => app.detectors.length === 1);
    log("phase: measured again", { analyzed, batches: app.batches, detectors: app.detectors, reports: app.reports, tempos: tempoOf(library) });
    expect(app.reports[0]).toBe(
      `[bpm] detector v1 → v${TEMPO_DETECTOR_VERSION}: 7 song(s) to measure again (1 with a tempo from the file's tags, 1 longer than 20 min measured from 10 min of their middle), 0 already measured again; kept as they are: 1 typed by the user; skipped: 1 with no stored file`
    );
    // @req PAR-FIELD-03 the report, printed at the info level, reaches `parrot-main.log` whole: the user-typed and
    // skipped counts included (before, only warnings and errors did, and this line never got there).
    for (const report of app.reports) expect(rendererConsoleLine("info", report)).toBe(`[renderer:info] ${report}`);
    expect(analyzed).toEqual(["f-bugle", "f-blues", "f-papercut", "f-faded", "f-quiet", "f-tagged", "f-mix"]);
    // Only the song longer than the decoder takes whole is read from a section of its middle.
    expect(sections).toEqual([{ fileId: "f-mix", durationMs: 75 * 60_000 }]);
    expect(tempoOf(library)).toEqual({
      bugle: [200.4, "detected"],
      blues: [198, "detected"],
      papercut: [150.2, "detected"],
      // The new detector finds no beat where the old one read 88: the tempo resets.
      faded: [null, "none"],
      quiet: [null, "none"],
      "old-tagged": [152.3, "detected"],
      "old-typed": [140, "user"],
      "not-stored": [120, "detected"],
      "long-mix": [174.6, "detected"],
    });
    expect(app.detectors).toEqual([TEMPO_DETECTOR_VERSION]);
    expect(storage.size).toBe(0);

    log("phase: the next launch reads the current detector; nothing is measured or recorded again");
    const next = await launch(library);
    next.startLoudnessPass(library.tracks, library.bpmDetector, () => undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(analyzed).toHaveLength(7);
    expect(next.batches).toEqual([]);
    expect(next.detectors).toEqual([]);
  });

  it("a song not read leaves the detector unrecorded, and the next launch carries on without measuring the kept songs again", async () => {
    const library = {
      bpmDetector: 1,
      tracks: [
        track("bugle", "f-bugle", { bpm: 100, bpmSource: "detected" }),
        track("blues", "f-blues", { bpm: 99, bpmSource: "detected" }),
        track("quiet", "f-quiet", { bpm: 60, bpmSource: "detected" }),
      ],
    };
    const first = await launch(library, ["f-blues"]);
    log("phase: launch 1, St Louis Blues cannot be read");
    first.startLoudnessPass(library.tracks, library.bpmDetector, () => undefined);
    await until(() => first.reports.some((line) => line.includes("not read this session")));
    log("phase: launch 1 over", { analyzed, batches: first.batches, reports: first.reports, storage: [...storage] });
    expect(analyzed).toEqual(["f-bugle", "f-quiet"]);
    expect(first.detectors).toEqual([]);
    expect(first.reports.at(-1)).toContain(
      "0 song(s) to measure again (0 with a tempo from the file's tags, 0 longer than 20 min measured from 10 min of their middle), 2 already measured again, 1 not read this session"
    );
    expect(JSON.parse(storage.get(`parrot.bpm.remeasured.v${TEMPO_DETECTOR_VERSION}`)!)).toEqual(["bugle", "quiet"]);

    log("phase: launch 2 (the app was quit), the library still says detector 1");
    const second = await launch(library);
    second.startLoudnessPass(library.tracks, library.bpmDetector, () => undefined);
    await until(() => second.detectors.length === 1);
    log("phase: launch 2 over", { analyzed, batches: second.batches, reports: second.reports, tempos: tempoOf(library) });
    expect(second.reports[0]).toContain("1 song(s) to measure again (0 with a tempo from the file's tags, 0 longer than 20 min measured from 10 min of their middle), 2 already measured again");
    expect(analyzed).toEqual(["f-bugle", "f-quiet", "f-blues"]);
    expect(second.batches).toEqual([[{ trackId: "blues", bpm: 198 }]]);
    expect(tempoOf(library)).toEqual({ bugle: [200.4, "detected"], blues: [198, "detected"], quiet: [null, "none"] });
    expect(library.bpmDetector).toBe(TEMPO_DETECTOR_VERSION);
    expect(storage.size).toBe(0);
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
