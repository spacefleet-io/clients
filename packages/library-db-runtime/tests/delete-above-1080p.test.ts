/**
 * @req ACCT-PLAN-13[badger-desktop]
 *
 * After a guarantee refund whose deadline passed with the library uncleared, the computer app deletes the versions above
 * 1080p. A deletion that runs without the server's word, or takes more than those versions, loses the user's videos.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { LibraryDb } from "../src/libraryDb";

let root = "";
let originalFetch: typeof globalThis.fetch;
let me: () => Response;
let storageStatus = 200;
let deletes: string[][] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sf-delete-above-1080p-"));
  process.env.SF_USER_DATA_PATH = root;
  originalFetch = globalThis.fetch;
  me = () => Response.json({ user: {}, playbackSpeedCap: "1080p" });
  storageStatus = 200;
  deletes = [];
  globalThis.fetch = (async (input: Request) => {
    if (input.url.endsWith("/auth/me")) return me();
    if (input.url.endsWith("/storage/delete")) {
      const { keys } = (await input.json()) as { keys: string[] };
      if (storageStatus !== 200) return Response.json({ error: "storage_down" }, { status: storageStatus });
      deletes.push(keys);
      return Response.json({ deleted: keys.length, reclaimedBytes: 1 });
    }
    return Response.json({ objects: [] });
  }) as unknown as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const openFilm = async (...qualities: string[]) => {
  const db = await LibraryDb.openLocal("test-token", "key");
  db.setSyncEnabled(false);
  const mediaId = await db.addMediaFromCatalog({
    id: 1,
    type: "movie",
    title: "Dune",
    originalTitle: null,
    originalLanguage: "en",
    overview: null,
    year: "2026",
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [],
    trailers: [],
    seasons: [],
    episodes: [],
    totalEpisodes: 0,
  });
  const fileId = await db.linkFileToMedia(mediaId, "dune.mkv", null, null);
  for (const quality of qualities) {
    await db.addMediaFormat(mediaId, fileId, quality, "hevc", 1024, [{ key: `${quality}/chunk-1`, sizeBytes: 1000 }], 8000, {
      initKey: `${quality}/init`,
      initSize: 100,
      durationSeconds: 60,
      totalSize: 1100,
    });
  }
  await db.addAudioTrackWithChunks({
    mediaId,
    fileId,
    season: null,
    episode: null,
    language: "en",
    label: "English",
    codec: "aac",
    initKey: "audio/init",
    initSize: 10,
    durationSeconds: 60,
    totalSize: 110,
    chunks: [{ key: "audio/chunk-1", sizeBytes: 100 }],
  });
  return { db, mediaId };
};

const state = (db: LibraryDb, mediaId: string) => {
  const details = db.getMediaDetails(mediaId);
  const seen = {
    title: details?.title,
    files: details?.files.length,
    qualities: details?.formats.map((format) => format.quality),
    audio: details?.audioTracks.length,
  };
  console.info("[delete-above-1080p]", JSON.stringify({ seen, deletes }));
  return seen;
};

it("deletes the 4K version with its pieces and keeps the 1080p one with its sound", async () => {
  const { db, mediaId } = await openFilm("4K", "1080p");
  expect(await db.deleteVersionsAbove1080p(mediaId)).toBe("deleted");
  expect(state(db, mediaId)).toEqual({ title: "Dune", files: 1, qualities: ["1080p"], audio: 1 });
  expect(deletes.map((keys) => [...keys].sort())).toEqual([["4K/chunk-1", "4K/init"]]);
  expect(await db.deleteVersionsAbove1080p(mediaId)).toBe("nothing");
  db.close();
});

it("keeps the title of a film whose only version was above 1080p, with no file and no stored piece left", async () => {
  const { db, mediaId } = await openFilm("4K");
  expect(await db.deleteVersionsAbove1080p(mediaId)).toBe("deleted");
  expect(state(db, mediaId)).toEqual({ title: "Dune", files: 0, qualities: [], audio: 0 });
  expect(deletes.flat().sort()).toEqual(["4K/chunk-1", "4K/init", "audio/chunk-1", "audio/init"]);
  expect(db.getTitlesAbove1080p()).toEqual([]);
  db.close();
});

it("deletes nothing unless the server names the cap", async () => {
  const { db, mediaId } = await openFilm("4K");
  for (const answer of [{ playbackSpeedCap: null }, {}, { playbackSpeedCap: "720p" }]) {
    me = () => Response.json({ user: {}, ...answer });
    expect(await db.deleteVersionsAbove1080p(mediaId)).toBe("not-due");
  }
  me = () => Response.json({ error: "down" }, { status: 503 });
  await expect(db.deleteVersionsAbove1080p(mediaId)).rejects.toThrow();
  expect(state(db, mediaId)).toMatchObject({ files: 1, qualities: ["4K"], audio: 1 });
  expect(deletes).toEqual([]);
  db.close();
});

it("keeps every row when the storage refuses the delete, so the next clean-up tries again", async () => {
  const { db, mediaId } = await openFilm("4K", "1080p");
  storageStatus = 503;
  await expect(db.deleteVersionsAbove1080p(mediaId)).rejects.toThrow();
  expect(state(db, mediaId)).toMatchObject({ files: 1, qualities: ["4K", "1080p"], audio: 1 });
  storageStatus = 200;
  expect(await db.deleteVersionsAbove1080p(mediaId)).toBe("deleted");
  db.close();
});
