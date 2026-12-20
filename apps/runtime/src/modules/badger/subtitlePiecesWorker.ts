/**
 * Subtitle pieces worker (PLAY-TRACK-10): cuts every stored subtitle track of the library into standalone 5-minute
 * pieces (SRT for text, `.sup` for PGS, `.mkv` for VobSub / DVB) and stores their index on the row, so players load
 * only the piece for the current moment and the next one (PLAY-TRACK-07).
 *
 * One code path serves both triggers, like the OCR worker (PLAY-TRACK-05):
 * - import: the commit step kicks the worker once it has written subtitle rows;
 * - backfill: a pass runs shortly after start and then on an idle timer, and works through every row still owed
 *   its pieces (no index, or an index cut from an older file).
 *
 * Work is strictly one track at a time and waits while ingest jobs run: download the stored object, cut it, upload
 * each piece on the media's silo, store the index. The whole file stays at `object_key`. A track that fails is
 * skipped for a retry window kept in memory (a restart retries it once more), so a pass never loops on a bad track.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CutSubtitlePiecesOptions, CutSubtitlePiecesResult, SubtitlePieceLog } from "@space/ingest-core/subtitlePieces";
import type { SubtitlePieceCandidate } from "@space/shared/libraryTypes";
import { parseMediaPlacementIdFromObjectKey } from "@space/shared/storagePlacement";
import { SUBTITLE_PIECE_SECONDS, SUBTITLE_PIECES_VERSION, type SubtitlePieces } from "@space/shared/subtitlePieces";

export type SubtitlePiecesWorkerDeps = {
  libraryDb: {
    isOpen(): boolean;
    call(method: string, args?: unknown[]): Promise<unknown>;
  };
  resolveToken: () => string | null;
  resolveLibraryKey: () => string | null;
  downloadObject: (token: string, objectKey: string, libraryKeyBase64: string) => Promise<Buffer>;
  uploadFile: (input: {
    token: string;
    filePath: string;
    libraryKeyBase64: string;
    placementId?: string;
    signal?: AbortSignal;
  }) => Promise<{ key: string; sizeBytes: number }>;
  cutPieces: (options: CutSubtitlePiecesOptions) => Promise<CutSubtitlePiecesResult>;
  /** Unfinished ingest jobs: the worker stands down while any run. */
  countBusyIngestJobs: () => Promise<number>;
  /** Parent of the per-track scratch dirs. */
  workDir: string;
  ffmpegPath: string;
  ffprobePath: string;
  log: SubtitlePieceLog;
  now?: () => number;
  /** Delay before the first backfill pass. Default 15 s. */
  startDelayMs?: number;
  /** Idle timer between backfill passes. Default 5 min. */
  idleIntervalMs?: number;
  /** Debounce after a kick, so the commits of one import coalesce. Default 5 s. */
  kickDelayMs?: number;
  /** Retry window of a track whose cut failed. Default 1 day. */
  failedRetryMs?: number;
  /** Failures in a row that end a pass (outage guard). Default 3. */
  maxConsecutiveFailures?: number;
};

export type SubtitlePiecesPassReason = "startup" | "interval" | "import" | "manual";

export type SubtitlePiecesPassResult = {
  reason: SubtitlePiecesPassReason;
  /** Why the pass stopped before the list ran dry (null when it did). */
  stoppedBy: "already_running" | "library_closed" | "credentials_missing" | "ingest_busy" | "failures" | "stopped" | null;
  processed: number;
  stored: number;
  failed: number;
  ms: number;
};

export type SubtitlePiecesWorker = {
  start(): void;
  /** Ask for a pass soon (debounced); a running pass picks the new rows up itself. */
  kick(reason: SubtitlePiecesPassReason): void;
  runPass(reason: SubtitlePiecesPassReason): Promise<SubtitlePiecesPassResult>;
  stop(): Promise<void>;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export const createSubtitlePiecesWorker = (deps: SubtitlePiecesWorkerDeps): SubtitlePiecesWorker => {
  const now = deps.now ?? Date.now;
  const startDelayMs = deps.startDelayMs ?? 15_000;
  const idleIntervalMs = deps.idleIntervalMs ?? 5 * 60_000;
  const kickDelayMs = deps.kickDelayMs ?? 5_000;
  const failedRetryMs = deps.failedRetryMs ?? DAY_MS;
  const maxConsecutiveFailures = deps.maxConsecutiveFailures ?? 3;
  const { log } = deps;
  /** Subtitle id → when its last cut failed (or its index could not be stored). */
  const failedAt = new Map<string, number>();

  let stopped = false;
  let abort = new AbortController();
  let current: Promise<SubtitlePiecesPassResult> | null = null;
  let rerunReason: SubtitlePiecesPassReason | null = null;
  let startTimer: ReturnType<typeof setTimeout> | null = null;
  let kickTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setInterval> | null = null;

  const processOne = async (
    candidate: SubtitlePieceCandidate,
    token: string,
    libraryKey: string
  ): Promise<"stored" | "failed" | "stopped"> => {
    const startedAt = now();
    const base = { subtitleId: candidate.id, mediaId: candidate.mediaId, language: candidate.language, format: candidate.format };
    log("[subtitle-pieces] track.start", { ...base, objectKey: candidate.objectKey });
    let stage = "workdir";
    let dir: string | null = null;
    try {
      await mkdir(deps.workDir, { recursive: true });
      dir = await mkdtemp(join(deps.workDir, "track-"));
      const outDir = join(dir, "pieces");
      await mkdir(outDir);
      stage = "download";
      const bytes = await deps.downloadObject(token, candidate.objectKey, libraryKey);
      // The cutter reads the container from the bytes (PGS magic, EBML header); text keeps its stored extension.
      const inputPath = join(dir, `stored.${candidate.format ?? "srt"}`);
      await writeFile(inputPath, bytes);
      log("[subtitle-pieces] track.downloaded", { ...base, bytes: bytes.length, ms: now() - startedAt });
      stage = "cut";
      const cut = await deps.cutPieces({
        inputPath,
        storedFormat: candidate.format,
        outDir,
        ffmpegPath: deps.ffmpegPath,
        ffprobePath: deps.ffprobePath,
        pieceSeconds: SUBTITLE_PIECE_SECONDS,
        signal: abort.signal,
        log,
      });
      stage = "upload";
      const placementId = parseMediaPlacementIdFromObjectKey(candidate.objectKey) ?? undefined;
      const pieces: SubtitlePieces["pieces"] = [];
      for (const piece of cut.pieces) {
        const uploaded = await deps.uploadFile({ token, filePath: piece.filePath, libraryKeyBase64: libraryKey, placementId, signal: abort.signal });
        pieces.push({ index: piece.index, objectKey: uploaded.key, sizeBytes: piece.sizeBytes });
      }
      stage = "store";
      // An empty list is a valid index: nothing is ever on screen, so there is nothing to load.
      const index: SubtitlePieces = {
        version: SUBTITLE_PIECES_VERSION,
        pieceSeconds: SUBTITLE_PIECE_SECONDS,
        sourceKey: candidate.objectKey,
        format: cut.format,
        pieces,
      };
      const result = (await deps.libraryDb.call("setSubtitlePieces", [{ subtitleId: candidate.id, pieces: index }])) as {
        stored: boolean;
        reason: string | null;
      };
      log(result.stored ? "[subtitle-pieces] track.stored" : "[subtitle-pieces] track.not_stored", {
        ...base,
        reason: result.reason,
        pieceFormat: cut.format,
        pieces: pieces.length,
        indices: pieces.map((piece) => piece.index),
        pieceBytes: pieces.reduce((sum, piece) => sum + (piece.sizeBytes ?? 0), 0),
        sourceBytes: bytes.length,
        placementId: placementId ?? null,
        totalMs: now() - startedAt,
      });
      // The row went away or holds another file now: the next pass lists it again only when it is still owed pieces.
      return "stored";
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (stopped || abort.signal.aborted) {
        log("[subtitle-pieces] track.stopped", { ...base, stage, error: message, totalMs: now() - startedAt });
        return "stopped";
      }
      failedAt.set(candidate.id, now());
      log("[subtitle-pieces] track.failed", { ...base, stage, error: message, retryInMs: failedRetryMs, totalMs: now() - startedAt });
      return "failed";
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  const pass = async (reason: SubtitlePiecesPassReason): Promise<SubtitlePiecesPassResult> => {
    const startedAt = now();
    const result: SubtitlePiecesPassResult = { reason, stoppedBy: null, processed: 0, stored: 0, failed: 0, ms: 0 };
    const tried = new Set<string>();
    let failuresInARow = 0;
    log("[subtitle-pieces] pass.start", { reason });
    while (true) {
      if (stopped) {
        result.stoppedBy = "stopped";
        break;
      }
      if (!deps.libraryDb.isOpen()) {
        result.stoppedBy = "library_closed";
        break;
      }
      const token = deps.resolveToken();
      const libraryKey = deps.resolveLibraryKey();
      if (!token || !libraryKey) {
        result.stoppedBy = "credentials_missing";
        break;
      }
      const busy = await deps.countBusyIngestJobs();
      if (busy > 0) {
        log("[subtitle-pieces] pass.ingest_busy", { reason, busyJobs: busy });
        result.stoppedBy = "ingest_busy";
        break;
      }
      const at = now();
      for (const [id, when] of failedAt) if (at - when >= failedRetryMs) failedAt.delete(id);
      // Tracks failed within the window and tracks this pass already handled are skipped, never looped on.
      const candidates = (await deps.libraryDb.call("listSubtitlePieceCandidates", [
        { limit: tried.size + failedAt.size + 1 },
      ])) as SubtitlePieceCandidate[];
      const candidate = candidates.find((row) => !tried.has(row.id) && !failedAt.has(row.id));
      if (!candidate) break;
      tried.add(candidate.id);
      const outcome = await processOne(candidate, token, libraryKey);
      if (outcome === "stopped") {
        result.stoppedBy = "stopped";
        break;
      }
      result.processed += 1;
      if (outcome === "stored") {
        result.stored += 1;
        failuresInARow = 0;
        continue;
      }
      result.failed += 1;
      failuresInARow += 1;
      if (failuresInARow >= maxConsecutiveFailures) {
        result.stoppedBy = "failures";
        break;
      }
    }
    result.ms = now() - startedAt;
    log("[subtitle-pieces] pass.done", { ...result, failedWaiting: failedAt.size });
    return result;
  };

  const runPass = (reason: SubtitlePiecesPassReason): Promise<SubtitlePiecesPassResult> => {
    if (current) {
      rerunReason = rerunReason ?? reason;
      log("[subtitle-pieces] pass.coalesced", { reason });
      return Promise.resolve({ reason, stoppedBy: "already_running", processed: 0, stored: 0, failed: 0, ms: 0 });
    }
    current = pass(reason)
      .catch((error) => {
        log("[subtitle-pieces] pass.error", { reason, error: error instanceof Error ? error.message : String(error) });
        return { reason, stoppedBy: null, processed: 0, stored: 0, failed: 0, ms: 0 };
      })
      .finally(() => {
        current = null;
        const next = rerunReason;
        rerunReason = null;
        if (next && !stopped) void runPass(next);
      });
    return current;
  };

  return {
    start() {
      if (startTimer || idleTimer) return;
      log("[subtitle-pieces] worker.start", { startDelayMs, idleIntervalMs, failedRetryMs, pieceSeconds: SUBTITLE_PIECE_SECONDS, workDir: deps.workDir });
      startTimer = setTimeout(() => {
        startTimer = null;
        void runPass("startup");
      }, startDelayMs);
      idleTimer = setInterval(() => void runPass("interval"), idleIntervalMs);
      startTimer.unref?.();
      idleTimer.unref?.();
    },
    kick(reason) {
      if (stopped || kickTimer) return;
      log("[subtitle-pieces] worker.kick", { reason, kickDelayMs });
      kickTimer = setTimeout(() => {
        kickTimer = null;
        void runPass(reason);
      }, kickDelayMs);
      kickTimer.unref?.();
    },
    runPass,
    async stop() {
      stopped = true;
      clearTimeout(startTimer ?? undefined);
      clearTimeout(kickTimer ?? undefined);
      clearInterval(idleTimer ?? undefined);
      startTimer = kickTimer = idleTimer = null;
      abort.abort();
      await current;
      abort = new AbortController();
      log("[subtitle-pieces] worker.stopped", {});
    },
  };
};
