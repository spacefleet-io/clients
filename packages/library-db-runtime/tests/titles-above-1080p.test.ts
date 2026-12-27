/**
 * @req ACCT-PLAN-09[badger-desktop]
 *
 * The plan screen refuses a move down while the library holds a video above 1080p. A title missed here keeps 4K on a plan
 * that excludes it, and a title listed wrongly makes the user delete a video for nothing.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { LibraryDb } from "../src/libraryDb";

let root = "";
let originalFetch: typeof globalThis.fetch;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sf-above-1080p-"));
  process.env.SF_USER_DATA_PATH = root;
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ objects: [] })) as unknown as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const addTitle = (db: LibraryDb, id: number, type: "movie" | "tv", title: string, episodes: number) =>
  db.addMediaFromCatalog({
    id,
    type,
    title,
    originalTitle: null,
    originalLanguage: "en",
    overview: null,
    year: "2026",
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [],
    trailers: [],
    seasons: episodes ? [{ seasonNumber: 1, name: "Season 1", episodeCount: episodes, overview: null, posterPath: null, airDate: null }] : [],
    episodes: Array.from({ length: episodes }, (_, i) => ({
      seasonNumber: 1,
      episodeNumber: i + 1,
      name: `Episode ${i + 1}`,
      overview: null,
      stillPath: null,
      airDate: null,
    })),
    totalEpisodes: episodes,
  });

const addVersion = (db: LibraryDb, mediaId: string, fileId: string, quality: string) =>
  db.addMediaFormat(mediaId, fileId, quality, "hevc", 1024, [{ key: `${fileId}/${quality}/chunk-1`, sizeBytes: 1000 }], 8000, {
    initKey: `${fileId}/${quality}/init`,
    initSize: 100,
    durationSeconds: 60,
    totalSize: 1100,
  });

it("lists each title and episode above 1080p, under every label the library stores, until they are deleted", async () => {
  const db = await LibraryDb.openLocal("test-token", "key");
  db.setSyncEnabled(false);
  const film = async (id: number, title: string, ...qualities: string[]) => {
    const mediaId = await addTitle(db, id, "movie", title, 0);
    const fileId = await db.linkFileToMedia(mediaId, `${id}.mkv`, null, null);
    for (const quality of qualities) await addVersion(db, mediaId, fileId, quality);
    return mediaId;
  };
  const dune = await film(1, "Dune", "1080p", "4K");
  const arrival = await film(2, "Arrival", "1440p");
  const heat = await film(3, "Heat", "2K");
  await film(4, "Alien", "1080p", "720p");
  const show = await addTitle(db, 5, "tv", "Lodgers", 3);
  for (const [episode, quality] of [[3, "2160p"], [1, "1080p"], [2, "4K"]] as const) {
    await addVersion(db, show, await db.linkFileToMedia(show, `s01e0${episode}.mkv`, 1, episode), quality);
  }

  const listed = db.getTitlesAbove1080p();
  console.info("[titles-above-1080p] listed", JSON.stringify(listed));
  expect(listed).toEqual([
    { id: arrival, title: "Arrival", episodes: [] },
    { id: dune, title: "Dune", episodes: [] },
    { id: heat, title: "Heat", episodes: [] },
    { id: show, title: "Lodgers", episodes: [{ season: 1, episode: 2 }, { season: 1, episode: 3 }] },
  ]);

  for (const mediaId of [dune, arrival, heat, show]) await db.deleteMedia(mediaId);
  expect(db.getTitlesAbove1080p()).toEqual([]);
  db.close();
});
