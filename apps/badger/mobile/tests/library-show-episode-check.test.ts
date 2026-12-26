/**
 * @test-id MOBILE-LIBRARY-SHOW-EPISODE-CHECK-001
 * @level unit
 *
 * LIB-SHOW-01 on the phone and the TV: a check adds the episodes the metadata service lists and sends the complete show
 * to the other devices. It never writes on top of an old copy, gives an episode the id every other device gives it, and
 * never removes one.
 *
 * Drives the real LibraryDb over real in-memory SQLite dbs (node:sqlite).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";
import type { TitleDetails, TitleEpisode } from "@space/shared/api";
import type { LibraryOp, MediaDetailsV4 } from "@space/shared/libraryOps";
import type { MediaDetails } from "@space/shared/libraryTypes";
import { decodeCompressedFrame } from "@space/library-db-definition/payloadCompression";
import { fflateCodec } from "@space/mobile-shell/libraryOps";
import { LibraryDb } from "../src/lib/libraryDb";
import { fx, LIB_DIR, resetFixture, seedSplitCache, setServer, settle, sqliteRows } from "./library-db-fixture";

const TAG = "[library-show-episode-check]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

vi.mock("react-native", async () => ({ ...(await import("./setup/reactNativeMock")).reactNativeBase(), Platform: (await import("./setup/testPlatform")).testPlatform("ios") }));
vi.mock("react-native-fs", async () => ({ default: (await import("./library-db-fixture")).fakeRnfs }));
vi.mock("react-native-sqlite-storage", () => ({ default: { enablePromise: () => undefined } }));
vi.mock("react-native-quick-crypto", async () => (await import("./library-db-fixture")).quickCryptoMock());
vi.mock("../src/lib/library/opsPage", async (importOriginal) => (await import("./library-db-fixture")).opsPageMock(await importOriginal()));
vi.mock("@space/shared/api", async (importOriginal) =>
  (await import("./library-db-fixture")).sharedApiMock(await importOriginal<typeof SharedApi>())
);
vi.mock("../src/lib/library/transport", async () => (await import("./library-db-fixture")).transportMock());
vi.mock("../src/lib/library/dbFiles", async () => (await import("./library-db-fixture")).sqliteDbFilesMock());
vi.mock("../src/lib/library/snapshot", async () => (await import("./library-db-fixture")).snapshotMock());
vi.mock("../src/lib/crypto", async () => (await import("./library-db-fixture")).cryptoMock());
vi.mock("../src/lib/librarySchema", () => ({}));

const CORE = "library.core.sqlite";
const METADATA = "library.metadata.sqlite";
const SHOW = "show-1";

type Episode = { id: string; seasonNumber: number; episodeNumber: number; name: string; airDate: string | null };
const EP1: Episode = { id: "ep-s1e1", seasonNumber: 1, episodeNumber: 1, name: "Pilot", airDate: "2026-09-01" };
const EP2: Episode = { id: "ep-s1e2", seasonNumber: 1, episodeNumber: 2, name: "Second", airDate: "2026-09-08" };

/** The whole show as another device sends it: a file, a cast member and a trailer besides its episodes. */
const showOp = (id: string, episodes: Episode[], extra: Partial<Pick<MediaDetails, "type" | "title" | "updatedAt">> = {}): LibraryOp => {
  const updatedAt = extra.updatedAt ?? "2026-10-29T00:00:00.000Z";
  return {
    id,
    type: "media.upsert",
    createdAt: updatedAt,
    payload: {
      details: {
        id: SHOW,
        type: "tv",
        title: "Running Show",
        originalTitle: null,
        originalLanguage: "en",
        overview: "Kept overview",
        year: "2025",
        rating: 8,
        posterPath: "/poster.jpg",
        backdropPath: null,
        addedAt: "2026-10-01T00:00:00.000Z",
        hasFiles: true,
        progressPct: 0,
        lastWatchedAt: null,
        totalEpisodes: episodes.length,
        catalogId: 4242,
        genres: [18],
        cast: [{ personId: 7, name: "Ada", role: "Lead", profilePath: null, order: 0 }],
        trailers: [],
        seasons: [
          { id: "season-1", seasonNumber: 1, name: "Season 1", overview: null, posterPath: null, episodeCount: episodes.length, airDate: null },
        ],
        episodes: episodes.map((episode) => ({ ...episode, overview: null, stillPath: null })),
        files: [
          {
            id: "file-1",
            filename: "s1e1.mkv",
            season: 1,
            episode: 1,
            desiredFormats: [],
          },
        ],
        formats: [],
        audioTracks: [],
        subtitles: [],
        chapters: [],
        skipMarkers: [],
        ...extra,
        updatedAt,
      },
    },
  } as unknown as LibraryOp;
};

const listedEpisode = (seasonNumber: number, episodeNumber: number, name: string): TitleEpisode => ({
  seasonNumber,
  episodeNumber,
  name,
  overview: null,
  stillPath: null,
  airDate: "2026-10-28",
});

/** What the metadata service lists: both stored episodes and a third one. */
const catalogAnswer = (episodes: TitleEpisode[]): TitleDetails => ({
  type: "tv",
  id: 4242,
  title: "Running Show",
  originalTitle: null,
  originalLanguage: "en",
  overview: null,
  year: "2025",
  posterPath: null,
  backdropPath: null,
  cast: [],
  trailers: [],
  totalEpisodes: episodes.length,
  seasons: [{ seasonNumber: 1, name: "Season 1", overview: null, posterPath: null, episodeCount: episodes.length, airDate: null }],
  episodes,
  genres: [],
  status: "Returning Series",
  nextEpisodeAirDate: null,
});
const THREE = catalogAnswer([listedEpisode(1, 1, "Pilot"), listedEpisode(1, 2, "Second"), listedEpisode(1, 3, "Third")]);

type LibraryDbSeam = Pick<LibraryDb, keyof LibraryDb> & {
  secondaryOpsInFlight: Promise<void> | null;
  flushOps(): Promise<void>;
};

const opened: LibraryDbSeam[] = [];

/** A device whose copy is at `version` 4, holding the show. */
const openDevice = async (target: 3 | 4 = 3, op = showOp("op-4", [EP1, EP2])) => {
  seedSplitCache({ version: 3 });
  setServer({ version: 4, snapshotVersion: 3, ops: [{ opId: op.id, version: 4, op }] });
  if (fx.meta) fx.meta.targetOpStreamVersion = target;
  fx.nextPutVersion = 5;
  const db = (await LibraryDb.open("token", "key")) as unknown as LibraryDbSeam;
  opened.push(db);
  await db.syncFromRemoteIfNewer(fx.meta ?? undefined);
  await settle(db);
  log("device open", { target, rows: episodeRows() });
  return db;
};

const episodeRows = () =>
  sqliteRows(METADATA, "SELECT id, season_number, episode_number, title FROM media_episodes WHERE media_id = ? ORDER BY season_number, episode_number;", SHOW);

/** The shows this device sent the others, uploaded or still queued. */
const sentShows = (): MediaDetailsV4[] => {
  const posted = fx.postedOps.map((bytes) => JSON.parse(new TextDecoder().decode(decodeCompressedFrame(bytes, fflateCodec))) as LibraryOp);
  const pending: LibraryOp[] = JSON.parse(fx.files.get(`${LIB_DIR}/pending_ops.json`) ?? "[]");
  const ops = [...new Map([...posted, ...pending].map((op) => [op.id, op])).values()];
  return ops.flatMap((op) => (op.type === "media.upsert" ? [op.payload.details] : []));
};

const flushed = async (db: LibraryDbSeam) => {
  await vi.waitFor(() => expect(sentShows().length).toBeGreaterThan(0));
  await settle(db);
};

beforeEach(() => {
  resetFixture();
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => log("warning", args.map(String)));
});
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});

// @req LIB-SHOW-01[badger-mobile,badger-tv]
describe("a check on the phone or the TV (LIB-SHOW-01)", () => {
  it.each([3, 4] as const)("adds the new episode and sends the complete show once (op stream %i)", async (target) => {
    const db = await openDevice(target);
    expect(await db.catchUp()).toBe(true);
    const result = await db.refreshShowEpisodes(SHOW, THREE);
    await flushed(db);

    const sent = sentShows();
    log("after check", { target, result, rows: episodeRows(), sent });
    expect(result).toMatchObject({ changed: true, addedEpisodes: 1, notListed: [] });
    expect(episodeRows().map((row) => row.title)).toEqual(["Pilot", "Second", "Third"]);
    expect(episodeRows().slice(0, 2).map((row) => row.id), "stored ids never change").toEqual([EP1.id, EP2.id]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      title: "Running Show",
      overview: "Kept overview",
      totalEpisodes: 3,
      genres: [18],
      cast: [{ name: "Ada" }],
      files: [{ id: "file-1", filename: "s1e1.mkv", season: 1, episode: 1 }],
    });
    expect(sent[0].episodes.map((row) => row.id)).toEqual(episodeRows().map((row) => row.id));

    expect(await db.refreshShowEpisodes(SHOW, THREE), "the same answer again").toMatchObject({ changed: false });
    await settle(db);
    expect(sentShows()).toHaveLength(1);
  });

  it("gives the episode the same id on two devices that have not synced yet", async () => {
    const third = async () => {
      const db = await openDevice();
      await db.refreshShowEpisodes(SHOW, THREE);
      await flushed(db);
      const [sent] = sentShows();
      await db.close();
      opened.length = 0;
      return sent;
    };
    const first = await third();
    resetFixture();
    const db = await openDevice();
    await db.refreshShowEpisodes(SHOW, THREE);
    await flushed(db);
    const own = String(episodeRows()[2].id);
    log("both devices", { first: first.episodes[2], own });
    expect(first.episodes[2].id).toBe(own);

    // The first device's copy of the show then arrives: still one third episode.
    const arrived = {
      id: "op-other",
      type: "media.upsert",
      createdAt: "2099-01-01T00:00:00.000Z",
      payload: { details: { ...first, updatedAt: "2099-01-01T00:00:00.000Z" } },
    } as unknown as LibraryOp;
    setServer({ version: 9, snapshotVersion: 3, ops: [{ opId: arrived.id, version: 9, op: arrived }] });
    expect(await db.catchUp()).toBe(true);
    expect(episodeRows().map((row) => row.id)).toEqual([EP1.id, EP2.id, own]);
  });

  it("takes in another device's edit before it writes on an old copy", async () => {
    const db = await openDevice();
    const edited = showOp("op-5", [EP1, { ...EP2, name: "Second" }], { title: "Renamed elsewhere", updatedAt: "2026-11-02T00:00:00.000Z" });
    setServer({ version: 5, snapshotVersion: 3, ops: [{ opId: "op-5", version: 5, op: edited }] });
    fx.nextPutVersion = 6;

    expect(await db.catchUp()).toBe(true);
    await db.refreshShowEpisodes(SHOW, THREE);
    await flushed(db);
    const [sent] = sentShows();
    log("after check on an old copy", { sent });
    expect(sent).toMatchObject({ title: "Renamed elsewhere", totalEpisodes: 3 });
    expect(sqliteRows(CORE, "SELECT title FROM media_items WHERE id = ?;", SHOW)).toEqual([{ title: "Renamed elsewhere" }]);
  });

  it("never removes an episode the metadata service no longer lists", async () => {
    const db = await openDevice();
    const result = await db.refreshShowEpisodes(SHOW, catalogAnswer([listedEpisode(1, 1, "Pilot")]));
    await settle(db);
    log("after a shorter answer", { result, rows: episodeRows() });
    expect(result.notListed.map((row) => row.id)).toEqual([EP2.id]);
    expect(episodeRows().map((row) => row.id)).toEqual([EP1.id, EP2.id]);
  });

  it("is not caught up while another device's change cannot be read", async () => {
    const db = await openDevice();
    setServer({ version: 5, snapshotVersion: 3, ops: [{ opId: "op-5", version: 5, op: showOp("op-5", [EP1, EP2]) }] });
    fx.opsFailFrom = 0;
    const caughtUp = await db.catchUp().catch((error: unknown) => {
      log("sync threw", { error: String(error) });
      return false;
    });
    expect(caughtUp).toBe(false);
  });

  it.each([
    ["over its quota", { status: 413, payload: { error: "storage_quota_exceeded" } }],
    ["signed out by the server", { status: 401, payload: { error: "unauthorized" } }],
  ])("is not caught up for an account %s", async (_name, putOpError) => {
    const db = await openDevice();
    fx.putOpError = putOpError;
    await db.writeSetting("anything", "1");
    await db.flushOps();
    expect(fx.putOpCalls).toBeGreaterThan(0);
    await settle(db);
    expect(await db.catchUp()).toBe(false);
  });

  it("writes nothing for a film or after the library closed", async () => {
    const film = await openDevice(3, showOp("op-4", [EP1, EP2], { type: "movie" }));
    expect(await film.refreshShowEpisodes(SHOW, THREE)).toMatchObject({ changed: false });
    await film.close();
    opened.length = 0;
    resetFixture();

    const db = await openDevice();
    const refreshed = db.refreshShowEpisodes(SHOW, THREE);
    opened.length = 0;
    await db.close();
    log("closed during the check", { result: await refreshed.catch(String) });
    expect(sentShows()).toEqual([]);
  });
});
