import { mkdtempSync, rmSync } from "node:fs";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResumableJobStateStore } from "@space/content-core";
import { UploadSessionManager } from "@space/content-core/storageTransport";
import { finalizeMediaJob } from "../src/mediaFinalize";

const SUITE = "media-finalize";

const dumpFinalizeSnapshot = (
  label: string,
  ctx: {
    jobDir?: string;
    outputs?: ReadonlyArray<unknown>;
    produced?: unknown;
    audioTracks?: ReadonlyArray<unknown>;
    expectedLabels?: ReadonlyArray<string>;
    actualLabels?: ReadonlyArray<string | null | undefined>;
  },
) => {
  try {
    console.error(`=== [${SUITE}:${label}] snapshot ===`);
    if (ctx.jobDir) {
      console.error(`job dir: ${ctx.jobDir}`);
    }
    if (ctx.outputs) {
      console.error(`outputs registered on state (${ctx.outputs.length}):\n${JSON.stringify(ctx.outputs, null, 2)}`);
    }
    if (ctx.produced !== undefined) {
      console.error(`produced manifest:\n${JSON.stringify(ctx.produced, null, 2)}`);
    }
    if (ctx.audioTracks) {
      console.error(`audio tracks produced (${ctx.audioTracks.length}):\n${JSON.stringify(ctx.audioTracks, null, 2)}`);
    }
    if (ctx.expectedLabels) {
      console.error(`expected labels: ${JSON.stringify(ctx.expectedLabels)}`);
    }
    if (ctx.actualLabels) {
      console.error(`actual labels: ${JSON.stringify(ctx.actualLabels)}`);
    }
  } catch (err) {
    console.error(`(snapshot failed: ${err instanceof Error ? err.message : String(err)})`);
  }
};

describe("media finalize", () => {
  let root = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sf-media-finalize-"));
    console.info(`[${SUITE}:setup] created temp root=${root}`);
  });

  afterEach(() => {
    console.info(`[${SUITE}:teardown] removing temp root=${root}`);
    rmSync(root, { recursive: true, force: true });
    vi.resetModules();
  });

  it("@bugfix @regression-proof uses Audio fallback only when output.label is undefined, preserves actual labels", async () => {
    const jobDir = join(root, "job-labels");
    console.info(`[${SUITE}:setup] job dir=${jobDir} — creating audio-ja (label="Japanese") + audio-en (label undefined)`);
    await fs.mkdir(join(jobDir, "audio-ja"), { recursive: true });
    await fs.mkdir(join(jobDir, "audio-en"), { recursive: true });
    await fs.writeFile(join(jobDir, "input.mp4"), "input");
    await fs.writeFile(join(jobDir, "audio-ja", "init.m4s"), "ja-init");
    await fs.writeFile(join(jobDir, "audio-ja", "seg-1.m4s"), "ja-seg");
    await fs.writeFile(join(jobDir, "audio-en", "init.m4s"), "en-init");
    await fs.writeFile(join(jobDir, "audio-en", "seg-1.m4s"), "en-seg");

    console.info(`[${SUITE}:setup] opening ResumableJobStateStore`);
    const stateStore = await ResumableJobStateStore.open({
      jobDir,
      inputPath: join(jobDir, "input.mp4"),
      userId: "user-1",
    });
    const state = stateStore.getState();
    state.outputs.push(
      {
        id: "audio-ja",
        kind: "audio",
        codec: "aac",
        segmentSeconds: 12,
        outputDir: join(jobDir, "audio-ja"),
        init: { path: join(jobDir, "audio-ja", "init.m4s") },
        segments: [{ path: join(jobDir, "audio-ja", "seg-1.m4s") }],
        language: "ja",
        label: "Japanese",
        encodingComplete: true,
      },
      {
        id: "audio-en",
        kind: "audio",
        codec: "aac",
        segmentSeconds: 12,
        outputDir: join(jobDir, "audio-en"),
        init: { path: join(jobDir, "audio-en", "init.m4s") },
        segments: [{ path: join(jobDir, "audio-en", "seg-1.m4s") }],
        language: "en",
        // label intentionally omitted — tests the fallback
        encodingComplete: true,
      }
    );
    console.info(`[${SUITE}:setup] state.outputs registered (${state.outputs.length}): ja-with-label + en-without-label`);
    await stateStore.save();

    const sessionManager = new UploadSessionManager(stateStore);
    console.info(`[${SUITE}:exec] calling finalizeMediaJob (audioStreamCount=2, includeAudio=true, duration=60s)`);
    const produced = await finalizeMediaJob({
      stateStore,
      placementId: "placement-finalize",
      state,
      sessionManager,
      subtitleStates: [],
      audioStreamCount: 2,
      includeAudio: true,
      inputPath: join(jobDir, "input.mp4"),
      jobDir,
      durationSeconds: 60,
      chapterBoundaries: [],
      onUploadProgress: () => {},
      // Fresh job: nothing is uploaded yet, so there is nothing to verify.
      headObjects: async () => ({}),
      uploadFile: async (filePath) => {
        const bytes = await fs.readFile(filePath);
        return { key: `key-${filePath.split("/").pop()}`, sizeBytes: bytes.length, checksum: "c" };
      },
    });
    const actualLabels = produced.audioTracks.map((t) => t.label);
    console.info(`[${SUITE}:exec] finalizeMediaJob produced ${produced.audioTracks.length} audio tracks; labels=${JSON.stringify(actualLabels)}`);

    try {
      // Track with explicit label should preserve it
      expect(produced.audioTracks[0].label).toBe("Japanese");
      // Track without label now falls back to language.toUpperCase()
      expect(produced.audioTracks[1].label).toBe("EN");
    } catch (err) {
      dumpFinalizeSnapshot("audio-label-fallback-mismatch", {
        jobDir,
        outputs: state.outputs,
        produced,
        audioTracks: produced.audioTracks,
        expectedLabels: ["Japanese", "EN"],
        actualLabels,
      });
      throw err;
    }
  });

  it.each([
    { name: "an upload that lasted 13 h checks its pieces again and re-sends the one that went", hours: 13, resent: ["seg-1.m4s"] },
    { name: "a short upload checks nothing again", hours: 1, resent: [] },
  ])("@bugfix @regression-proof @req STOR-PLACE-06[runtime] $name", async ({ hours, resent }) => {
    const jobDir = join(root, `job-long-upload-${hours}`);
    await fs.mkdir(join(jobDir, "audio-en"), { recursive: true });
    await fs.writeFile(join(jobDir, "input.mp4"), "input");
    for (const name of ["init.m4s", "seg-1.m4s", "seg-2.m4s"]) await fs.writeFile(join(jobDir, "audio-en", name), `en-${name}`);
    const stateStore = await ResumableJobStateStore.open({ jobDir, inputPath: join(jobDir, "input.mp4"), userId: "user-1" });
    const state = stateStore.getState();
    state.outputs.push({
      id: "audio-en",
      kind: "audio",
      codec: "aac",
      segmentSeconds: 12,
      outputDir: join(jobDir, "audio-en"),
      init: { path: join(jobDir, "audio-en", "init.m4s") },
      segments: ["seg-1.m4s", "seg-2.m4s"].map((name) => ({ path: join(jobDir, "audio-en", name) })),
      language: "en",
      encodingComplete: true,
    });
    await stateStore.save();

    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    const sent: string[] = [];
    const headed: string[][] = [];
    try {
      const produced = await finalizeMediaJob({
        stateStore,
        placementId: "placement-finalize",
        state,
        sessionManager: new UploadSessionManager(stateStore),
        subtitleStates: [],
        audioStreamCount: 1,
        includeAudio: true,
        inputPath: join(jobDir, "input.mp4"),
        jobDir,
        durationSeconds: 24,
        chapterBoundaries: [],
        headObjects: async (keys) => {
          headed.push(keys);
          // Another device cleaned the first segment while this computer slept.
          return Object.fromEntries(keys.map((key) => [key, key !== "key-seg-1.m4s-1"]));
        },
        uploadFile: async (filePath) => {
          const name = filePath.split("/").pop()!;
          sent.push(name);
          if (sent.length === 3) now += hours * 60 * 60 * 1000;
          return { key: `key-${name}-${sent.filter((other) => other === name).length}`, sizeBytes: 7, checksum: "c" };
        },
      });
      const keys = produced.audioTracks[0]!.chunks.map((chunk) => chunk.key);
      console.info(`[${SUITE}:long-upload] hours=${hours} sent=${sent.join(",")} headed=${JSON.stringify(headed)} keys=${keys.join(",")}`);
      expect(sent.slice(3)).toEqual(resent);
      expect(headed).toHaveLength(resent.length);
      expect(keys).toEqual([`key-seg-1.m4s-${resent.length + 1}`, "key-seg-2.m4s-1"]);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    { stored: "the original", replacesOriginal: undefined, originalSizeBytes: 1000, declared: 1000 },
    { stored: "a 1080p version", replacesOriginal: true, originalSizeBytes: null, declared: null },
  ])("counts the file's own size for $stored: $originalSizeBytes", async ({ replacesOriginal, originalSizeBytes, declared }) => {
    const jobDir = join(root, "job-counting");
    const outputDir = join(jobDir, "video-source");
    await fs.mkdir(outputDir, { recursive: true });
    await fs.writeFile(join(jobDir, "input.mp4"), "x".repeat(1000));
    await fs.writeFile(join(outputDir, "init.m4s"), "init");
    await fs.writeFile(join(outputDir, "seg-1.m4s"), "segment");
    const stateStore = await ResumableJobStateStore.open({ jobDir, inputPath: join(jobDir, "input.mp4"), userId: "user-1" });
    const state = stateStore.getState();
    state.outputs.push({
      id: "video-source",
      kind: "video",
      quality: "1080p",
      codec: "h264",
      segmentSeconds: 12,
      outputDir,
      init: { path: join(outputDir, "init.m4s") },
      segments: [{ path: join(outputDir, "seg-1.m4s") }],
      encodingComplete: true,
      replacesOriginal,
    });
    await stateStore.save();

    const countings: Array<{ role: string; declaredBytes?: number }> = [];
    const produced = await finalizeMediaJob({
      stateStore,
      placementId: "placement-finalize",
      state,
      sessionManager: new UploadSessionManager(stateStore),
      subtitleStates: [],
      audioStreamCount: 0,
      includeAudio: false,
      inputPath: join(jobDir, "input.mp4"),
      jobDir,
      durationSeconds: 12,
      chapterBoundaries: [],
      headObjects: async () => ({}),
      uploadFile: async (filePath, options) => {
        if (options?.counting) countings.push(options.counting);
        return { key: `key-${filePath.split("/").pop()}`, sizeBytes: 7, checksum: "c" };
      },
    });
    console.info(`[${SUITE}:counting] original=${produced.originalSizeBytes} countings=${JSON.stringify(countings)}`);
    expect(countings.map(({ role }) => role)).toEqual(["source", "source"]);
    const declaredBytes = countings.flatMap((counting) => counting.declaredBytes ?? []);
    expect(declaredBytes.length > 0 ? declaredBytes.reduce((sum, bytes) => sum + bytes, 0) : null).toBe(declared);
    expect(produced.originalSizeBytes).toBe(originalSizeBytes);
  });

  it("@bugfix @regression-proof @req INGS-RESUME-02 a failed upload aborts its sibling uploads and fails the job with its own error", async () => {
    const jobDir = join(root, "job-sibling-abort");
    await fs.mkdir(join(jobDir, "audio-en"), { recursive: true });
    await fs.writeFile(join(jobDir, "input.mp4"), "input");
    await fs.writeFile(join(jobDir, "audio-en", "init.m4s"), "en-init");
    for (const name of ["seg-1.m4s", "seg-2.m4s", "seg-3.m4s"]) {
      await fs.writeFile(join(jobDir, "audio-en", name), `en-${name}`);
    }
    const stateStore = await ResumableJobStateStore.open({ jobDir, inputPath: join(jobDir, "input.mp4"), userId: "user-1" });
    const state = stateStore.getState();
    state.outputs.push({
      id: "audio-en",
      kind: "audio",
      codec: "aac",
      segmentSeconds: 12,
      outputDir: join(jobDir, "audio-en"),
      init: { path: join(jobDir, "audio-en", "init.m4s") },
      segments: ["seg-1.m4s", "seg-2.m4s", "seg-3.m4s"].map((name) => ({ path: join(jobDir, "audio-en", name) })),
      language: "en",
      encodingComplete: true,
    });
    await stateStore.save();

    const callerAbort = new AbortController();
    const original = new Error("invalid_session");
    const siblingSignals = new Map<string, AbortSignal | undefined>();
    // seg-1 fails only once both siblings are in flight, so they are the ones the failure must stop.
    const siblingsInFlight = Promise.withResolvers<void>();
    const log: string[] = [];
    const finalizing = finalizeMediaJob({
      stateStore,
      placementId: "placement-finalize",
      state,
      sessionManager: new UploadSessionManager(stateStore),
      subtitleStates: [],
      audioStreamCount: 1,
      includeAudio: true,
      inputPath: join(jobDir, "input.mp4"),
      jobDir,
      durationSeconds: 36,
      chapterBoundaries: [],
      signal: callerAbort.signal,
      onLog: (line) => log.push(line),
      headObjects: async () => ({}),
      uploadFile: async (filePath, options) => {
        const name = filePath.split("/").pop()!;
        console.info(`[${SUITE}:sibling-abort] uploadFile ${name} signalAborted=${options?.signal?.aborted}`);
        if (name === "init.m4s") return { key: "key-init", sizeBytes: 7, checksum: "c" };
        if (name === "seg-1.m4s") {
          await siblingsInFlight.promise;
          throw original;
        }
        // A sibling still in flight: it ends only when its signal aborts (or never, failing the test by timeout).
        siblingSignals.set(name, options?.signal);
        if (siblingSignals.size === 2) siblingsInFlight.resolve();
        const signal = options?.signal;
        const sibling = Promise.withResolvers<{ key: string; sizeBytes: number; checksum: string }>();
        if (signal?.aborted) sibling.reject(new Error("CANCELLED"));
        signal?.addEventListener("abort", () => sibling.reject(new Error("CANCELLED")), { once: true });
        return sibling.promise;
      },
    });

    const outcome = await finalizing.then(
      () => "resolved",
      (err: unknown) => err
    );
    console.info(
      `[${SUITE}:sibling-abort] outcome=${outcome instanceof Error ? outcome.message : String(outcome)} ` +
        `siblings=${JSON.stringify([...siblingSignals].map(([name, signal]) => [name, signal?.aborted]))} ` +
        `callerAborted=${callerAbort.signal.aborted}`
    );
    try {
      expect(outcome).toBe(original);
      expect([...siblingSignals.keys()].sort()).toEqual(["seg-2.m4s", "seg-3.m4s"]);
      for (const signal of siblingSignals.values()) expect(signal?.aborted).toBe(true);
      // The job's own signal is the caller's: it stays untouched, so the job fails rather than reads as cancelled.
      expect(callerAbort.signal.aborted).toBe(false);
      // What did upload stays recorded for the next attempt to resume from.
      expect(state.outputs[0]!.init!.uploaded).toBe(true);
      expect(state.outputs[0]!.segments.map((segment) => Boolean(segment.uploaded))).toEqual([false, false, false]);
    } catch (err) {
      dumpFinalizeSnapshot("sibling-abort", { jobDir, outputs: state.outputs });
      console.error(`log:\n${log.join("\n")}`);
      throw err;
    }
  });
});
