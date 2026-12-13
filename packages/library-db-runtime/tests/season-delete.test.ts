/**
 * @req LIB-OPS-05[badger-desktop]
 *
 * Deleting a season deletes the files of every episode of that season that has one, in one /storage/delete call,
 * and leaves the show, its other seasons and the season's episode rows in place.
 *
 * Runs under `bun test` like the other LibraryDb tests (bun:sqlite).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { LibraryDb } from "../src/libraryDb";

let root = "";
let storageCalls: string[][] = [];
let originalFetch: typeof globalThis.fetch | null = null;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sf-season-delete-"));
  process.env.SF_USER_DATA_PATH = root;
  storageCalls = [];
  originalFetch = globalThis.fetch;
  // The SDK calls fetch(Request) with one Request argument.
  globalThis.fetch = (async (input: Request): Promise<Response> => {
    let deleted = 0;
    if (input.method === "POST" && /\/storage\/delete(\?|$)/.test(input.url)) {
      const parsed = (await input.json()) as { keys?: string[] };
      storageCalls.push(parsed.keys ?? []);
      deleted = parsed.keys?.length ?? 0;
    }
    return new Response(JSON.stringify({ deleted, reclaimedBytes: deleted * 10 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;
});

afterEach(() => {
  if (originalFetch) globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const openShow = async () => {
  const db = await LibraryDb.openLocal("test-token", "key");
  db.setSyncEnabled(false);
  const mediaId = await db.addMediaFromCatalog({
    id: 9002,
    type: "tv",
    title: "Season Delete Show",
    originalTitle: null,
    originalLanguage: "en",
    overview: null,
    year: "2026",
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [],
    trailers: [],
    seasons: [
      { seasonNumber: 1, name: "Season 1", episodeCount: 3, overview: null, posterPath: null, airDate: null },
      { seasonNumber: 2, name: "Season 2", episodeCount: 1, overview: null, posterPath: null, airDate: null },
      { seasonNumber: 3, name: "Season 3", episodeCount: 1, overview: null, posterPath: null, airDate: null },
    ],
    episodes: [
      { seasonNumber: 1, episodeNumber: 1, name: "One", overview: null, stillPath: null, airDate: null },
      { seasonNumber: 1, episodeNumber: 2, name: "Two", overview: null, stillPath: null, airDate: null },
      { seasonNumber: 1, episodeNumber: 3, name: "Three (no file)", overview: null, stillPath: null, airDate: null },
      { seasonNumber: 2, episodeNumber: 1, name: "Next", overview: null, stillPath: null, airDate: null },
      { seasonNumber: 3, episodeNumber: 1, name: "Not yet", overview: null, stillPath: null, airDate: null },
    ],
    totalEpisodes: 5,
  });

  const seedEpisode = async (season: number, episode: number) => {
    const prefix = `s${season}e${episode}`;
    const fileId = await db.linkFileToMedia(mediaId, `s0${season}e0${episode}.mkv`, season, episode);
    await db.addMediaFormat(mediaId, fileId, "1080p", "h264", 1024, [{ key: `${prefix}/v/chunk-1`, sizeBytes: 1000 }], 8000, {
      initKey: `${prefix}/v/init`,
      initSize: 100,
      durationSeconds: 60,
      totalSize: 1100,
    });
    await db.addAudioTrackWithChunks({
      mediaId,
      fileId,
      season,
      episode,
      language: "en",
      label: "English",
      codec: "aac",
      initKey: `${prefix}/a/init`,
      initSize: 10,
      durationSeconds: 60,
      totalSize: 110,
      chunks: [{ key: `${prefix}/a/chunk-1`, sizeBytes: 100 }],
    });
    await db.addSubtitleTrackWithObject({
      mediaId,
      fileId,
      season,
      episode,
      language: "en",
      label: "English",
      objectKey: `${prefix}/s/sub-1`,
      format: "vtt",
    });
  };
  await seedEpisode(1, 1);
  await seedEpisode(1, 2);
  await seedEpisode(2, 1);
  return { db, mediaId };
};

describe("deleteSeason (LIB-OPS-05)", () => {
  it("@req LIB-OPS-05[badger-desktop] deletes every file of the season in one storage call and keeps the rest of the show", async () => {
    const { db, mediaId } = await openShow();

    const result = await db.deleteSeason(mediaId, 1);

    expect(result).toEqual({ deletedFiles: 2, deletedKeys: 10, reclaimedBytes: 100 });
    expect(storageCalls).toHaveLength(1);
    expect(storageCalls[0].sort()).toEqual([
      "s1e1/a/chunk-1",
      "s1e1/a/init",
      "s1e1/s/sub-1",
      "s1e1/v/chunk-1",
      "s1e1/v/init",
      "s1e2/a/chunk-1",
      "s1e2/a/init",
      "s1e2/s/sub-1",
      "s1e2/v/chunk-1",
      "s1e2/v/init",
    ]);
    const after = db.getMediaDetails(mediaId)!;
    expect(after.files.map((file) => [file.season, file.episode])).toEqual([[2, 1]]);
    expect(after.formats.every((format) => format.initKey?.startsWith("s2e1/"))).toBe(true);
    expect(after.audioTracks.every((track) => track.initKey?.startsWith("s2e1/"))).toBe(true);
    expect(after.subtitleTracks.every((track) => track.objectKey?.startsWith("s2e1/"))).toBe(true);
    expect(after.episodes).toHaveLength(5);
    expect(after.seasons.map((season) => season.seasonNumber)).toEqual([1, 2, 3]);
    db.close();
  });

  it("@req LIB-OPS-05[badger-desktop] a season without any episode file deletes nothing and calls no storage", async () => {
    const { db, mediaId } = await openShow();

    expect(await db.deleteSeason(mediaId, 3)).toEqual({ deletedFiles: 0, deletedKeys: 0, reclaimedBytes: 0 });
    expect(await db.deleteSeason("missing-media", 1)).toEqual({ deletedFiles: 0, deletedKeys: 0, reclaimedBytes: 0 });
    expect(storageCalls).toHaveLength(0);
    expect(db.getMediaDetails(mediaId)!.files).toHaveLength(3);
    db.close();
  });

  it("@req LIB-OPS-05[badger-desktop] an episode holding two files (a second edition) loses both", async () => {
    const { db, mediaId } = await openShow();
    const editionId = db.addMediaEdition(mediaId, { name: "Extended", season: 1, episode: 1 });
    const altId = await db.linkFileToMedia(mediaId, "s01e01-extended.mkv", 1, 1, { editionId });
    await db.addMediaFormat(mediaId, altId, "720p", "h264", 1024, [{ key: "alt/v/chunk-1", sizeBytes: 1000 }], 4000, {
      initKey: "alt/v/init",
      initSize: 100,
      durationSeconds: 60,
      totalSize: 1100,
    });
    expect(db.getMediaDetails(mediaId)!.files.filter((file) => file.season === 1)).toHaveLength(3);

    const result = await db.deleteSeason(mediaId, 1);

    expect(result.deletedFiles).toBe(3);
    expect(storageCalls[0]).toEqual(expect.arrayContaining(["alt/v/init", "alt/v/chunk-1"]));
    expect(db.getMediaDetails(mediaId)!.files.map((file) => [file.season, file.episode])).toEqual([[2, 1]]);
    db.close();
  });
});
