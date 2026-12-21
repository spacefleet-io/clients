/**
 * Tracks found again at import (INGS-DEDUP-01 audio, INGS-DEDUP-02 subtitles, INGS-EDIT-09 per-version track line):
 * the runtime check behind `badger.ingest.check_tracks`, on real decoded sound.
 *
 * Fixtures: one 40 s synthetic score (seed 1) stored in the library as an English stereo track and an English SRT;
 * dropped files carry the same score as stereo or 5.1, or another score (seed 2). The stored track is served by a
 * stubbed `downloadObject` (the whole .mp4 as its init piece, no chunks).
 *
 * @covers apps/runtime/src/modules/badger/trackDedupCheck.ts: createTrackDedupService, createBadgerIngestCheckTracksHandler
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runFfmpeg } from "@space/ffmpeg";
import { writeScoreWav } from "@space/media-deps";
import { defaultEditionId } from "@space/shared/mediaEditions";
import type { InferPayload } from "@space/runtime-contracts/helpers";
import type { badgerIngestCheckTracks } from "@space/runtime-contracts/badger/ingest";
import {
  TRACK_FINGERPRINT_ANALYSIS_KIND,
  createBadgerIngestCheckTracksHandler,
  createTrackDedupService,
} from "../src/modules/badger/trackDedupCheck";

type CheckPayload = InferPayload<typeof badgerIngestCheckTracks>;

// The shipped bundle (ffmpeg and mpv on PATH, as in CI): the score is written as WAV (the bundle has no audio source
// filter) and the fingerprint decodes with mpv (the bundle's ffmpeg cannot write raw PCM).
const runs = (command: string, flag: string) => spawnSync(command, [flag], { stdio: "ignore" }).status === 0;
const mediaAvailable = runs("ffmpeg", "-version") && runs("mpv", "--version");

const SRT = "1\n00:00:01,000 --> 00:00:03,000\nThe harbor lights are out.\n\n2\n00:00:05,000 --> 00:00:07,500\nThen we sail at dawn.\n";
const OTHER_SRT = "1\n00:00:02,000 --> 00:00:04,000\nNobody came back.\n";

const MEDIA_ID = "media-lantern";
const STORED_FILE_ID = "file-1080";

describe.skipIf(!mediaAvailable)("badger.ingest.check_tracks (shipped ffmpeg and mpv)", () => {
  let root = "";
  const file = (name: string) => join(root, name);
  const objects = new Map<string, Buffer>();

  beforeAll(async () => {
    console.info("[test] phase=fixtures start");
    root = mkdtempSync(join(tmpdir(), "sf-import-dedup-check-"));
    writeFileSync(file("en.srt"), SRT);
    writeFileSync(file("other.srt"), OTHER_SRT);
    writeScoreWav(file("score1.wav"), { seed: 1, seconds: 40, layout: "stereo" });
    writeScoreWav(file("score1-51.wav"), { seed: 1, seconds: 40, layout: "5.1" });
    writeScoreWav(file("score2.wav"), { seed: 2, seconds: 40, layout: "stereo" });
    const ff = (args: string[]) => runFfmpeg(["-y", "-v", "error", ...args]);
    await ff(["-i", file("score1.wav"), "-ac", "2", "-c:a", "aac", "-b:a", "128k", file("stored-en.mp4")]);
    await ff(["-i", file("score1.wav"), "-i", file("en.srt"), "-map", "0:a", "-map", "1:s", "-ac", "2", "-c:a", "aac", "-c:s", "srt", "-metadata:s:a:0", "language=eng", "-metadata:s:s:0", "language=eng", file("Lantern Harbor 1080p.mkv")]);
    await ff(["-i", file("score1.wav"), "-i", file("en.srt"), "-map", "0:a", "-map", "1:s", "-ac", "2", "-c:a", "aac", "-c:s", "srt", "-metadata:s:a:0", "language=eng", "-metadata:s:s:0", "language=eng", file("Lantern Harbor 4K.mkv")]);
    await ff(["-i", file("score1-51.wav"), "-c:a", "aac", "-b:a", "448k", "-metadata:s:a:0", "language=eng", file("Lantern Harbor Extended 4K.mkv")]);
    await ff(["-i", file("score2.wav"), "-i", file("other.srt"), "-map", "0:a", "-map", "1:s", "-ac", "2", "-c:a", "aac", "-c:s", "srt", "-metadata:s:a:0", "language=eng", "-metadata:s:s:0", "language=eng", file("Quiet Coast 1080p.mkv")]);
    objects.set("keys/audio-en-init", readFileSync(file("stored-en.mp4")));
    objects.set("keys/sub-en.srt", Buffer.from(SRT.replace(/\n/g, "\r\n")));
    console.info("[test] phase=fixtures done", { root });
  }, 120_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const details = () => ({
    id: MEDIA_ID,
    files: [{ id: STORED_FILE_ID, filename: "Lantern Harbor 1080p.mkv", season: null, episode: null, desiredFormats: [], editionId: null }],
    episodes: [],
    audioTracks: [
      {
        id: "audio-en",
        mediaId: MEDIA_ID,
        fileId: STORED_FILE_ID,
        episodeId: null,
        language: "en",
        label: "English Stereo",
        isDefault: true,
        source: "embedded",
        codec: "aac",
        initKey: "keys/audio-en-init",
        initSize: null,
        durationSeconds: 40,
        totalSize: null,
        chunks: [],
      },
    ],
    subtitleTracks: [
      {
        id: "sub-en",
        mediaId: MEDIA_ID,
        fileId: STORED_FILE_ID,
        episodeId: null,
        language: "en",
        label: "English",
        objectKey: "keys/sub-en.srt",
        format: "srt",
        isDefault: false,
        source: "embedded",
      },
    ],
  });

  const makeLibrary = (skipRows: Array<{ id: string; mediaId: string; episodeId: string | null; kind: string; payload: unknown }> = []) => {
    const upserts: Array<{ mediaId: string; episodeId: string | null; kind: string; payload: unknown }> = [];
    const call = vi.fn(async (method: string, args: unknown[] = []) => {
      if (method === "getMediaDetails") return args[0] === MEDIA_ID ? details() : null;
      if (method === "listSkipAnalysis") return skipRows.filter((row) => row.mediaId === args[0] && (!args[1] || row.kind === args[1]));
      if (method === "upsertSkipAnalysis") {
        upserts.push({ mediaId: String(args[0]), episodeId: (args[1] as string | null) ?? null, kind: String(args[2]), payload: args[3] });
        return null;
      }
      throw new Error(`unexpected libraryDb call ${method}`);
    });
    return { call, upserts };
  };

  const makeService = (library: ReturnType<typeof makeLibrary>) => {
    const downloadObject = vi.fn(async (key: string) => {
      const bytes = objects.get(key);
      if (!bytes) throw new Error(`no object ${key}`);
      return bytes;
    });
    return { service: createTrackDedupService({ libraryDb: library, downloadObject }), downloadObject };
  };

  const stereoFile = (name: string, height: number | null, withSub = true) => ({
    filename: file(name),
    height,
    audio: [{ index: 0, language: "eng", channels: 2 }],
    subtitles: withSub ? [{ index: 0, language: "eng", codec: "subrip" }] : [],
  });

  const defaultEdition = defaultEditionId(MEDIA_ID, null, null);

  it("@req INGS-DEDUP-01 @req INGS-DEDUP-02 same stereo sound and same SRT are found again; the stored track's fingerprint is kept on the device", async () => {
    const library = makeLibrary();
    const { service } = makeService(library);
    console.info("[test] phase=check found");
    const payload: CheckPayload = { mediaId: MEDIA_ID, season: null, episode: null, editionId: defaultEdition, files: [stereoFile("Lantern Harbor 1080p.mkv", 1080)] };
    const outcome = await service.check(payload);
    console.info("[test] state", JSON.stringify({ result: outcome.result, upserts: library.upserts }));
    expect(outcome.result.status).toBe("done");
    expect(outcome.result.files[0]!.audio).toEqual([{ index: 0, verdict: { kind: "found", storedTrackId: "audio-en" } }]);
    expect(outcome.result.files[0]!.subtitles).toEqual([{ index: 0, verdict: { kind: "found", storedTrackId: "sub-en" } }]);
    expect(outcome.result.storedTracks).toEqual(
      expect.arrayContaining([
        { id: "audio-en", kind: "audio", language: "en", label: "English Stereo", channels: 2 },
        { id: "sub-en", kind: "subtitle", language: "en", label: "English", channels: null },
      ]),
    );
    expect(library.upserts).toHaveLength(1);
    expect(library.upserts[0]).toMatchObject({ mediaId: MEDIA_ID, episodeId: null, kind: TRACK_FINGERPRINT_ANALYSIS_KIND });
    const stored = (library.upserts[0]!.payload as { version: number; tracks: Record<string, { channels: number; fingerprint: string }> });
    expect(stored.version).toBe(1);
    expect(stored.tracks["audio-en"]).toMatchObject({ channels: 2, height: null });
    expect(typeof stored.tracks["audio-en"]!.fingerprint).toBe("string");
    expect(outcome.audio.get(file("Lantern Harbor 1080p.mkv"))?.get(0)?.channels).toBe(2);
  }, 120_000);

  it("@req INGS-DEDUP-01 a stored fingerprint is reused: the stored track is not downloaded again", async () => {
    const first = makeLibrary();
    await makeService(first).service.check({ mediaId: MEDIA_ID, season: null, episode: null, editionId: defaultEdition, files: [stereoFile("Lantern Harbor 1080p.mkv", 1080, false)] });
    const row = { id: "row-1", mediaId: MEDIA_ID, episodeId: null, kind: TRACK_FINGERPRINT_ANALYSIS_KIND, payload: first.upserts[0]!.payload };
    const library = makeLibrary([row]);
    const { service, downloadObject } = makeService(library);
    console.info("[test] phase=check cached");
    const outcome = await service.check({ mediaId: MEDIA_ID, season: null, episode: null, editionId: defaultEdition, files: [stereoFile("Lantern Harbor 4K.mkv", 2160, false)] });
    console.info("[test] state", JSON.stringify({ result: outcome.result, downloads: downloadObject.mock.calls }));
    expect(outcome.result.files[0]!.audio[0]!.verdict).toEqual({ kind: "found", storedTrackId: "audio-en" });
    expect(downloadObject).not.toHaveBeenCalled();
    expect(library.upserts).toHaveLength(0);
  }, 120_000);

  it("@req INGS-DEDUP-01 the same sound with more channels replaces the stored stereo track", async () => {
    const library = makeLibrary();
    const { service } = makeService(library);
    console.info("[test] phase=check replaces");
    const outcome = await service.check({
      mediaId: MEDIA_ID,
      season: null,
      episode: null,
      editionId: defaultEdition,
      files: [{ filename: file("Lantern Harbor Extended 4K.mkv"), height: 2160, audio: [{ index: 0, language: "eng", channels: null }], subtitles: [] }],
    });
    console.info("[test] state", JSON.stringify(outcome.result));
    expect(outcome.result.files[0]!.audio).toEqual([{ index: 0, verdict: { kind: "replaces", storedTrackId: "audio-en" } }]);
    expect(outcome.audio.get(file("Lantern Harbor Extended 4K.mkv"))?.get(0)?.channels).toBe(6);
  }, 120_000);

  it("@req INGS-DEDUP-01 @req INGS-DEDUP-02 another sound, another language, other cues: new", async () => {
    const library = makeLibrary();
    const { service } = makeService(library);
    console.info("[test] phase=check new");
    const outcome = await service.check({
      mediaId: MEDIA_ID,
      season: null,
      episode: null,
      editionId: defaultEdition,
      files: [
        stereoFile("Quiet Coast 1080p.mkv", 1080),
        { filename: file("Lantern Harbor 4K.mkv"), height: 2160, audio: [{ index: 0, language: "fre", channels: 2 }], subtitles: [{ index: 0, language: "fre", codec: "subrip" }] },
      ],
    });
    console.info("[test] state", JSON.stringify(outcome.result));
    for (const entry of outcome.result.files) {
      expect(entry.audio).toEqual([{ index: 0, verdict: { kind: "new" } }]);
      expect(entry.subtitles).toEqual([{ index: 0, verdict: { kind: "new" } }]);
    }
  }, 120_000);

  it("@req INGS-DEDUP-01 @req INGS-DEDUP-02 two versions of one drop: the 1080p keeps the track, the 4K shares it", async () => {
    const library = makeLibrary();
    const { service } = makeService(library);
    console.info("[test] phase=check siblings");
    const outcome = await service.check({
      mediaId: null,
      season: null,
      episode: null,
      editionId: null,
      files: [stereoFile("Lantern Harbor 4K.mkv", 2160), stereoFile("Lantern Harbor 1080p.mkv", 1080)],
    });
    console.info("[test] state", JSON.stringify(outcome.result));
    const byName = new Map(outcome.result.files.map((entry) => [entry.filename, entry]));
    expect(byName.get(file("Lantern Harbor 1080p.mkv"))!.audio[0]!.verdict).toEqual({ kind: "new" });
    expect(byName.get(file("Lantern Harbor 4K.mkv"))!.audio[0]!.verdict).toEqual({ kind: "shared", withFilename: file("Lantern Harbor 1080p.mkv"), withIndex: 0 });
    expect(byName.get(file("Lantern Harbor 1080p.mkv"))!.subtitles[0]!.verdict).toEqual({ kind: "new" });
    expect(byName.get(file("Lantern Harbor 4K.mkv"))!.subtitles[0]!.verdict).toEqual({ kind: "shared", withFilename: file("Lantern Harbor 1080p.mkv"), withIndex: 0 });
    expect(outcome.result.storedTracks).toEqual([]);
  }, 120_000);

  it("@req INGS-DEDUP-01 the command answers checking first, then done for the same payload", async () => {
    const library = makeLibrary();
    const { service } = makeService(library);
    const handle = createBadgerIngestCheckTracksHandler(service.check);
    const payload: CheckPayload = { mediaId: MEDIA_ID, season: null, episode: null, editionId: defaultEdition, files: [stereoFile("Lantern Harbor 1080p.mkv", 1080, false)] };
    console.info("[test] phase=handler first call");
    const first = handle(payload);
    console.info("[test] state first", JSON.stringify(first));
    expect(first.status).toBe("checking");
    expect(first.files).toEqual([{ filename: file("Lantern Harbor 1080p.mkv"), audio: [], subtitles: [] }]);
    let last = first;
    await vi.waitFor(
      () => {
        last = handle({ ...payload, files: payload.files.map((entry) => ({ ...entry })) });
        expect(last.status).toBe("done");
      },
      { timeout: 60_000, interval: 100 },
    );
    console.info("[test] state last", JSON.stringify(last));
    expect(last.files[0]!.audio[0]!.verdict).toEqual({ kind: "found", storedTrackId: "audio-en" });
  }, 120_000);
});
