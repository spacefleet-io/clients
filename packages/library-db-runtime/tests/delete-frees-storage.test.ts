/**
 * @req STOR-PLACE-10[runtime,badger-desktop,badger-jellyfin]
 * @bugfix @regression-proof
 *
 * Why this exists: a title, episode or season delete whose /storage/delete failed used to drop the library rows
 * anyway, which left pieces no library names, still counted in the user's plan. The pictures a title's language sets
 * and edit hold were never deleted either (#7547). A failed delete now removes nothing, so the user can run it again.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { serializeTitleEdit, serializeTitleSets, titleEditKey, titleSetsKey } from "@space/shared/titleSets";
import { LibraryDb } from "../src/libraryDb";

const TAG = "[delete-frees-storage]";
const log = (phase: string, data?: unknown) => console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

let root = "";
let originalFetch: typeof globalThis.fetch;
let storageUp = true;
let deletedKeys: string[] = [];
/** What the server says it stores for this account, `GET /storage/objects/by-app`. */
let recorded: Array<{ key: string; updatedAt: string; countedBytes?: number }> = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sf-delete-frees-storage-"));
  process.env.SF_USER_DATA_PATH = root;
  storageUp = true;
  deletedKeys = [];
  recorded = [];
  originalFetch = globalThis.fetch;
  // The SDK calls fetch(Request) with one Request argument.
  globalThis.fetch = (async (input: Request): Promise<Response> => {
    if (/\/storage\/objects\/by-app(\?|$)/.test(input.url)) return Response.json({ objects: recorded });
    if (!/\/storage\/delete(\?|$)/.test(input.url)) return Response.json({});
    const { keys = [] } = (await input.json()) as { keys?: string[] };
    log("storage delete", { storageUp, keys });
    if (!storageUp) return Response.json({ error: "unavailable" }, { status: 503 });
    deletedKeys.push(...keys);
    return Response.json({ deleted: keys.length, reclaimedBytes: keys.length * 10 });
  }) as unknown as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const openShow = async () => {
  const db = await LibraryDb.openLocal("test-token", "key");
  db.setSyncEnabled(false);
  const mediaId = await db.addMediaFromCatalog({
    id: 9102,
    type: "tv",
    title: "Lodgers",
    originalTitle: null,
    originalLanguage: "en",
    overview: null,
    year: "2026",
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [],
    trailers: [],
    seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 1, overview: null, posterPath: null, airDate: null }],
    episodes: [{ seasonNumber: 1, episodeNumber: 1, name: "One", overview: null, stillPath: null, airDate: null }],
    totalEpisodes: 1,
  });
  const fileId = await db.linkFileToMedia(mediaId, "s01e01.mkv", 1, 1);
  await db.addMediaFormat(mediaId, fileId, "1080p", "h264", 1024, [{ key: "e1/v/chunk-1", sizeBytes: 1000 }], 8000, {
    initKey: "e1/v/init",
    initSize: 100,
    durationSeconds: 60,
    totalSize: 1100,
  });
  const episodeId = db.getMediaDetails(mediaId)!.episodes[0]!.id;
  return { db, mediaId, episodeId };
};

const VIDEO_KEYS = ["e1/v/chunk-1", "e1/v/init"];

describe("a delete frees every stored piece, or removes nothing", () => {
  const cases = {
    title: ({ db, mediaId }: Awaited<ReturnType<typeof openShow>>) => db.deleteMedia(mediaId),
    season: ({ db, mediaId }: Awaited<ReturnType<typeof openShow>>) => db.deleteSeason(mediaId, 1),
    episode: ({ db, mediaId, episodeId }: Awaited<ReturnType<typeof openShow>>) => db.deleteEpisode(mediaId, episodeId),
  };
  for (const [what, run] of Object.entries(cases)) {
    it(`keeps the ${what} when storage fails, and a second try deletes it`, async () => {
      const show = await openShow();
      storageUp = false;
      const failure = await run(show).then(() => null, (error: unknown) => error);
      log(`${what} failed`, { failure: String(failure) });
      expect(failure).not.toBeNull();
      expect(deletedKeys).toEqual([]);
      expect(show.db.getMediaObjectKeys(show.mediaId).sort()).toEqual(VIDEO_KEYS);

      storageUp = true;
      await run(show);
      log(`${what} retried`, { deletedKeys });
      expect([...new Set(deletedKeys)].sort()).toEqual(VIDEO_KEYS);
      expect(show.db.getMediaDetails(show.mediaId)?.files ?? []).toEqual([]);
      show.db.close();
    });
  }

  it("deletes the pictures of the title's language sets and edit, and clears both settings", async () => {
    const { db, mediaId } = await openShow();
    await db.setSetting(
      titleSetsKey(mediaId),
      serializeTitleSets({
        sets: { fr: { title: "Les Locataires", posterPath: "asset:image/jpeg::assets/fr.txt", backdropPath: null } },
        fetchedAt: "2026-12-09T00:00:00.000Z",
      })
    );
    await db.setSetting(
      titleEditKey(mediaId),
      serializeTitleEdit({ title: null, posterPath: null, backdropPath: "asset:image/jpeg::assets/picked.txt", updatedAt: "2026-12-09T00:00:00.000Z" })
    );
    await db.deleteMedia(mediaId);
    const settings = db.getSnapshot().settings;
    const left = [titleSetsKey(mediaId), titleEditKey(mediaId)].map((key) => settings?.[key]?.value ?? null);
    log("title settings", { deletedKeys, left });
    expect([...new Set(deletedKeys)].sort()).toEqual(["assets/fr.txt", "assets/picked.txt", ...VIDEO_KEYS]);
    expect(left).toEqual(["", ""]);
    db.close();
  });
});

describe("what each title takes of the storage", () => {
  const AT = "2026-12-01T00:00:00.000Z";

  // @req STOR-USE-01[badger-desktop]
  it("counts a title's video and its picked pictures to it, and the rest apart, adding up to the total", async () => {
    const { db, mediaId } = await openShow();
    await db.setSetting(
      titleEditKey(mediaId),
      serializeTitleEdit({ title: null, posterPath: null, backdropPath: "asset:image/jpeg::assets/picked.txt", updatedAt: AT })
    );
    recorded = [
      { key: "e1/v/chunk-1", updatedAt: AT, countedBytes: 1000 },
      { key: "e1/v/init", updatedAt: AT, countedBytes: 100 },
      { key: "assets/picked.txt", updatedAt: AT, countedBytes: 20 },
      { key: "assets/unknown.txt", updatedAt: AT, countedBytes: 3 },
    ];
    const storage = await db.getStorageByTitle();
    log("storage by title", storage);
    expect(storage).toEqual({
      totalBytes: 1123,
      titles: [{ id: mediaId, title: "Lodgers", detail: null, usedBytes: 1120 }],
      otherBytes: 3,
    });
    db.close();
  });

  // @req STOR-USE-01[badger-desktop]
  it("fails instead of showing zeros when the server does not send the sizes", async () => {
    const { db } = await openShow();
    recorded = [{ key: "e1/v/init", updatedAt: AT }];
    const failure = await db.getStorageByTitle().then(() => null, (error: unknown) => error);
    log("no sizes", { failure: String(failure) });
    expect(String(failure)).toContain("did not send the sizes");
    db.close();
  });
});
