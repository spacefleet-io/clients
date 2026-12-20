/**
 * @req PLAY-TRACK-10[runtime]
 * @req PLAY-TRACK-07[runtime]
 *
 * The subtitle pieces worker cuts every stored subtitle track into 5-minute pieces, one track at a time, uploads
 * them on the track's silo and stores the index naming the file it was cut from. A track that fails is skipped for
 * the retry window and never looped on. The library is a fake that models the candidate list the real
 * `listSubtitlePieceCandidates` returns (rows with no current index); the real methods are covered in
 * library-db-runtime's subtitle-pieces-record.test.ts.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CutSubtitlePiecesOptions } from "@space/ingest-core/subtitlePieces";
import type { SubtitlePieceCandidate } from "@space/shared/libraryTypes";
import type { SubtitlePieces } from "@space/shared/subtitlePieces";
import { createSubtitlePiecesWorker, type SubtitlePiecesWorkerDeps } from "../src/modules/badger/subtitlePiecesWorker";

const PLACEMENT = "silo_abc12345";

const candidate = (id: string, over: Partial<SubtitlePieceCandidate> = {}): SubtitlePieceCandidate => ({
  id,
  mediaId: `media-${id}`,
  language: "fr",
  objectKey: `media/${PLACEMENT}/subs/${id}.srt`,
  format: "srt",
  ...over,
});

type FakeLibrary = {
  db: SubtitlePiecesWorkerDeps["libraryDb"];
  stored: Array<{ subtitleId: string; pieces: SubtitlePieces }>;
  listCalls: Array<{ limit: number }>;
};

/** Fake library: a row leaves the list once its index is stored. */
const fakeLibrary = (rows: SubtitlePieceCandidate[], opts: { open?: () => boolean } = {}): FakeLibrary => {
  const stored: FakeLibrary["stored"] = [];
  const listCalls: FakeLibrary["listCalls"] = [];
  const done = new Set<string>();
  const call = vi.fn(async (method: string, args: unknown[] = []): Promise<unknown> => {
    const arg = args[0];
    if (method === "listSubtitlePieceCandidates") {
      const { limit } = arg as { limit: number };
      listCalls.push({ limit });
      return rows.filter((row) => !done.has(row.id)).slice(0, limit);
    }
    if (method === "setSubtitlePieces") {
      const input = arg as { subtitleId: string; pieces: SubtitlePieces };
      stored.push(input);
      done.add(input.subtitleId);
      return { stored: true, reason: null };
    }
    throw new Error(`unexpected libraryDb call ${method}`);
  });
  return { db: { isOpen: opts.open ?? (() => true), call }, stored, listCalls };
};

let workDir: string;
let events: Array<{ event: string; payload: Record<string, unknown> }>;

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), "sf-pieces-worker-test-"));
  events = [];
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(workDir, { recursive: true, force: true });
});

/** Default cut: two SRT pieces, windows 0 and 2 (window 1 had nothing on screen). */
const twoPieceCut = async (options: CutSubtitlePiecesOptions) => {
  const pieces = [];
  for (const index of [0, 2]) {
    const filePath = join(options.outDir, `piece-${index}.srt`);
    const body = `1\n00:0${index * 5}:01,000 --> 00:0${index * 5}:02,000\nPiece ${index}\n`;
    await writeFile(filePath, body);
    pieces.push({ index, filePath, sizeBytes: body.length });
  }
  return { format: "srt" as const, pieces };
};

const baseDeps = (library: FakeLibrary, over: Partial<SubtitlePiecesWorkerDeps> = {}): SubtitlePiecesWorkerDeps => ({
  libraryDb: library.db,
  resolveToken: () => "token-1",
  resolveLibraryKey: () => "key-1",
  downloadObject: async (_token, objectKey) => Buffer.from(`stored:${objectKey}`),
  uploadFile: async ({ filePath, placementId }) => ({ key: `media/${placementId ?? "fresh_place01"}/up/${filePath.split("/").at(-1)}`, sizeBytes: 99 }),
  cutPieces: twoPieceCut,
  countBusyIngestJobs: async () => 0,
  workDir: join(workDir, "work"),
  ffmpegPath: "/bin/ffmpeg",
  ffprobePath: "/bin/ffprobe",
  log: (event, payload) => events.push({ event, payload: payload ?? {} }),
  ...over,
});

describe("subtitle pieces worker (PLAY-TRACK-10)", () => {
  it("cuts each track one at a time, uploads the pieces on its silo and stores the index naming the source file", async () => {
    console.info("[PLAY-TRACK-10] phase=setup case=stores-index");
    const library = fakeLibrary([candidate("a"), candidate("b", { format: "hdmv_pgs_subtitle", objectKey: "legacy/b.sup" })]);
    const uploads: Array<{ placementId?: string; token: string; libraryKeyBase64: string; body: string }> = [];
    const cutInputs: Array<{ name: string; bytes: string; storedFormat: string | null; pieceSeconds: number }> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const worker = createSubtitlePiecesWorker(
      baseDeps(library, {
        cutPieces: async (options) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          cutInputs.push({
            name: options.inputPath.split("/").at(-1) ?? "",
            bytes: readFileSync(options.inputPath, "utf8"),
            storedFormat: options.storedFormat,
            pieceSeconds: options.pieceSeconds,
          });
          expect(options.ffmpegPath).toBe("/bin/ffmpeg");
          expect(options.ffprobePath).toBe("/bin/ffprobe");
          const result = await twoPieceCut(options);
          inFlight -= 1;
          return result;
        },
        uploadFile: async ({ token, filePath, libraryKeyBase64, placementId }) => {
          uploads.push({ token, libraryKeyBase64, placementId, body: readFileSync(filePath, "utf8") });
          return { key: `media/${placementId ?? "fresh_place01"}/piece-${uploads.length}.srt`, sizeBytes: 99 };
        },
      })
    );

    console.info("[PLAY-TRACK-10] phase=run case=stores-index");
    const result = await worker.runPass("manual");

    console.info("[PLAY-TRACK-10] phase=assert case=stores-index", JSON.stringify(result));
    expect(result).toMatchObject({ reason: "manual", stoppedBy: null, processed: 2, stored: 2, failed: 0 });
    expect(maxInFlight).toBe(1);
    expect(cutInputs).toEqual([
      { name: "stored.srt", bytes: `stored:media/${PLACEMENT}/subs/a.srt`, storedFormat: "srt", pieceSeconds: 300 },
      { name: "stored.hdmv_pgs_subtitle", bytes: "stored:legacy/b.sup", storedFormat: "hdmv_pgs_subtitle", pieceSeconds: 300 },
    ]);
    // Pieces of a siloed track stay on its silo; a legacy key leaves the choice to the uploader.
    expect(uploads.map((upload) => upload.placementId)).toEqual([PLACEMENT, PLACEMENT, undefined, undefined]);
    expect(uploads.every((upload) => upload.token === "token-1" && upload.libraryKeyBase64 === "key-1")).toBe(true);
    expect(uploads[1].body).toContain("Piece 2");
    expect(library.stored).toEqual([
      {
        subtitleId: "a",
        pieces: {
          version: 1,
          pieceSeconds: 300,
          sourceKey: `media/${PLACEMENT}/subs/a.srt`,
          format: "srt",
          pieces: [
            { index: 0, objectKey: `media/${PLACEMENT}/piece-1.srt`, sizeBytes: expect.any(Number) },
            { index: 2, objectKey: `media/${PLACEMENT}/piece-2.srt`, sizeBytes: expect.any(Number) },
          ],
        },
      },
      {
        subtitleId: "b",
        pieces: expect.objectContaining({ sourceKey: "legacy/b.sup", pieces: [expect.objectContaining({ index: 0 }), expect.objectContaining({ index: 2 })] }),
      },
    ]);
    expect(events.filter((entry) => entry.event === "[subtitle-pieces] track.stored")).toHaveLength(2);
    // Scratch dirs are removed after every track.
    expect(await readdir(join(workDir, "work"))).toEqual([]);
  });

  it("stores an empty index for a track with nothing on screen, so it is never cut again", async () => {
    console.info("[PLAY-TRACK-10] phase=run case=empty-index");
    const library = fakeLibrary([candidate("a")]);
    const upload = vi.fn();
    const worker = createSubtitlePiecesWorker(
      baseDeps(library, { cutPieces: async () => ({ format: "srt", pieces: [] }), uploadFile: upload })
    );
    const result = await worker.runPass("manual");
    console.info("[PLAY-TRACK-10] phase=assert case=empty-index", JSON.stringify(library.stored));
    expect(result).toMatchObject({ processed: 1, stored: 1, failed: 0 });
    expect(upload).not.toHaveBeenCalled();
    expect(library.stored[0].pieces).toMatchObject({ sourceKey: `media/${PLACEMENT}/subs/a.srt`, pieces: [] });
  });

  it("skips a failed track within the retry window and retries it after", async () => {
    console.info("[PLAY-TRACK-10] phase=setup case=retry-window");
    let clock = 1_000_000;
    const library = fakeLibrary([candidate("bad"), candidate("good")]);
    let failBad = true;
    const cutCalls: string[] = [];
    const worker = createSubtitlePiecesWorker(
      baseDeps(library, {
        now: () => clock,
        failedRetryMs: 60_000,
        downloadObject: async (_token, objectKey) => Buffer.from(objectKey),
        cutPieces: async (options) => {
          const source = readFileSync(options.inputPath, "utf8");
          cutCalls.push(source);
          if (failBad && source.includes("bad")) throw new Error("ffmpeg exited 1");
          return twoPieceCut(options);
        },
      })
    );

    const first = await worker.runPass("manual");
    expect(first).toMatchObject({ processed: 2, stored: 1, failed: 1, stoppedBy: null });
    expect(library.stored.map((entry) => entry.subtitleId)).toEqual(["good"]);
    expect(events.find((entry) => entry.event === "[subtitle-pieces] track.failed")?.payload).toMatchObject({
      subtitleId: "bad",
      stage: "cut",
      error: "ffmpeg exited 1",
    });

    clock += 30_000;
    const within = await worker.runPass("interval");
    console.info("[PLAY-TRACK-10] phase=assert case=retry-window within", JSON.stringify(within));
    expect(within).toMatchObject({ processed: 0, stored: 0, failed: 0 });

    failBad = false;
    clock += 31_000;
    const after = await worker.runPass("interval");
    console.info("[PLAY-TRACK-10] phase=assert case=retry-window after", JSON.stringify(after));
    expect(after).toMatchObject({ processed: 1, stored: 1, failed: 0 });
    expect(library.stored.map((entry) => entry.subtitleId)).toEqual(["good", "bad"]);
    expect(cutCalls.filter((source) => source.includes("bad"))).toHaveLength(2);
  });

  it("ends the pass after three failures in a row (outage guard)", async () => {
    const library = fakeLibrary(["a", "b", "c", "d", "e"].map((id) => candidate(id)));
    const worker = createSubtitlePiecesWorker(
      baseDeps(library, {
        downloadObject: async () => {
          throw new Error("storage 503");
        },
      })
    );
    const result = await worker.runPass("manual");
    console.info("[PLAY-TRACK-10] phase=assert case=outage", JSON.stringify(result));
    expect(result).toMatchObject({ stoppedBy: "failures", processed: 3, failed: 3, stored: 0 });
    expect(library.stored).toEqual([]);
  });

  it("stands down while ingest jobs run and without a session", async () => {
    const library = fakeLibrary([candidate("a")]);
    const busy = createSubtitlePiecesWorker(baseDeps(library, { countBusyIngestJobs: async () => 2 }));
    expect(await busy.runPass("import")).toMatchObject({ stoppedBy: "ingest_busy", processed: 0 });
    const signedOut = createSubtitlePiecesWorker(baseDeps(library, { resolveToken: () => null }));
    expect(await signedOut.runPass("import")).toMatchObject({ stoppedBy: "credentials_missing", processed: 0 });
    const closed = createSubtitlePiecesWorker(baseDeps(fakeLibrary([candidate("a")], { open: () => false })));
    expect(await closed.runPass("import")).toMatchObject({ stoppedBy: "library_closed", processed: 0 });
    expect(library.stored).toEqual([]);
  });

  it("stop aborts the running cut without marking the track failed", async () => {
    const library = fakeLibrary([candidate("a")]);
    const entered = Promise.withResolvers<void>();
    const worker = createSubtitlePiecesWorker(
      baseDeps(library, {
        cutPieces: (options) => {
          const cut = Promise.withResolvers<never>();
          options.signal?.addEventListener("abort", () => cut.reject(new Error("aborted")));
          entered.resolve();
          return cut.promise;
        },
      })
    );
    const running = worker.runPass("manual");
    await entered.promise;
    await worker.stop();
    const result = await running;
    console.info("[PLAY-TRACK-10] phase=assert case=stop", JSON.stringify(result));
    expect(result).toMatchObject({ stoppedBy: "stopped", processed: 0, failed: 0 });
    expect(events.some((entry) => entry.event === "[subtitle-pieces] track.stopped")).toBe(true);
    expect(events.some((entry) => entry.event === "[subtitle-pieces] track.failed")).toBe(false);
  });

  it("a kick runs one debounced pass", async () => {
    vi.useFakeTimers();
    const library = fakeLibrary([candidate("a")]);
    const worker = createSubtitlePiecesWorker(baseDeps(library, { kickDelayMs: 1_000 }));
    worker.kick("import");
    worker.kick("import");
    await vi.advanceTimersByTimeAsync(999);
    expect(library.listCalls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    await vi.waitFor(() => expect(library.stored).toHaveLength(1), { timeout: 3_000 });
    expect(events.filter((entry) => entry.event === "[subtitle-pieces] pass.start")).toHaveLength(1);
    await worker.stop();
  });
});
