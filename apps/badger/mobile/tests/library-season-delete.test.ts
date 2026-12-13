/**
 * @test-id MOBILE-LIBRARY-SEASON-DELETE-001
 * @level unit
 *
 * LIB-OPS-05 on the TV app: "Delete season" deletes the files of every episode of one season that has a file, as
 * deleting one episode does: the file's versions (formats), the episode's audio and subtitle tracks and their stored
 * pieces. The show, its other seasons and the season's episode rows stay. The other devices get the title's details
 * without those files plus one `media.file.playback.delete` per deleted file. The stored pieces are deleted first: a
 * failing storage delete removes nothing.
 *
 * Drives the real LibraryDb over real in-memory SQLite dbs (node:sqlite), a fake storage delete and a fake native
 * download queue.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";
import type { LibraryOp } from "@space/shared/libraryOps";
import type { DownloadItem } from "@space/mobile-media-proxy/downloads";
import { decodeCompressedFrame } from "@space/library-db-definition/payloadCompression";
import { PACKED_PLAYBACK_DDL } from "@space/library-db-definition/packedPlayback";
import { fflateCodec } from "@space/mobile-shell/libraryOps";
import { LibraryDb } from "../src/lib/libraryDb";
import { fx, resetFixture, seedSplitCache, setServer, settle, sqliteFile, sqliteRows } from "./library-db-fixture";

const TAG = "[library-season-delete]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const native = vi.hoisted(() => ({
  items: [] as Array<Pick<DownloadItem, "id" | "mediaId">>,
  removed: [] as string[][],
}));

const storage = vi.hoisted(() => ({
  deleted: [] as string[][],
  error: null as Error | null,
}));

vi.mock("react-native", async () => ({ ...(await import("./setup/reactNativeMock")).reactNativeBase(), Platform: { OS: "ios" } }));
vi.mock("react-native-fs", async () => ({ default: (await import("./library-db-fixture")).fakeRnfs }));
vi.mock("react-native-sqlite-storage", () => ({ default: { enablePromise: () => undefined } }));
vi.mock("react-native-quick-crypto", async () => (await import("./library-db-fixture")).quickCryptoMock());
vi.mock("../src/lib/library/opsPage", async (importOriginal) => (await import("./library-db-fixture")).opsPageMock(await importOriginal()));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await import("./library-db-fixture")).sharedApiMock(await importOriginal<typeof SharedApi>()),
  deleteStorageObjects: async (_token: string, keys: string[]) => {
    storage.deleted.push(keys);
    if (storage.error) throw storage.error;
    return { deleted: keys.length };
  },
}));
vi.mock("../src/lib/library/transport", async () => {
  const fixture = await import("./library-db-fixture");
  return {
    ...fixture.transportMock(),
    fetchRemoteManifestWithRetry: async () => ({
      remote: {
        exists: true,
        version: fixture.fx.serverVersion,
        snapshotVersion: fixture.fx.serverSnapshotVersion,
        updatedAt: "2026-10-15T00:00:00.000Z",
        manifestKey: "library/manifest",
      },
      manifestBytes: new Uint8Array(),
    }),
  };
});
vi.mock("../src/lib/library/dbFiles", async () => (await import("./library-db-fixture")).sqliteDbFilesMock());
vi.mock("../src/lib/library/snapshot", async () => {
  const fixture = await import("./library-db-fixture");
  return {
    ...fixture.snapshotMock(),
    decodeStoredManifest: async () => new TextEncoder().encode("{}"),
    decryptFileToDb: async (_key: string, _source: string, target: string) => {
      fixture.fx.files.set(target, "db");
    },
  };
});
vi.mock("../src/lib/crypto", async () => (await import("./library-db-fixture")).cryptoMock());
vi.mock("../src/lib/librarySchema", () => ({}));
vi.mock("@space/mobile-media-proxy/downloads", () => ({
  nativeGetState: async () => ({ items: native.items, networkAllowed: true, wifiOnly: true }),
  nativeRemove: async (ids: string[]) => {
    native.removed.push(ids);
    return true;
  },
}));

const CORE = "library.core.sqlite";
const METADATA = "library.metadata.sqlite";
const PLAYBACK = "library.playback.sqlite";
const SHOW = "show-1";
const OTHER = "show-2";
const AT = "2026-10-01T00:00:00.000Z";

type LibraryDbSeam = Pick<LibraryDb, keyof LibraryDb> & { secondaryOpsInFlight: Promise<void> | null };

/** One episode with a file: its file, a version (format) with a preview sheet, an audio track and two subtitles. */
type SeedEpisode = { mediaId: string; season: number; episode: number; withFile: boolean };

const EPISODES: SeedEpisode[] = [
  { mediaId: SHOW, season: 1, episode: 1, withFile: true },
  { mediaId: SHOW, season: 1, episode: 2, withFile: true },
  { mediaId: SHOW, season: 1, episode: 3, withFile: false },
  { mediaId: SHOW, season: 2, episode: 1, withFile: true },
  { mediaId: SHOW, season: 3, episode: 1, withFile: false },
  { mediaId: OTHER, season: 1, episode: 1, withFile: true },
];

const tag = ({ mediaId, season, episode }: SeedEpisode) => `${mediaId}-s${season}e${episode}`;
const fileId = (episode: SeedEpisode) => `file-${tag(episode)}`;

/** Every stored key one episode's file and tracks own. */
const keysOf = (episode: SeedEpisode) => [
  `init-${tag(episode)}`,
  `sheet-${tag(episode)}`,
  `audio-init-${tag(episode)}`,
  `sub-file-${tag(episode)}`,
  `sub-episode-${tag(episode)}`,
];

/** A TV library on op stream 4 (packed playback) holding two shows, at the server's version. */
const seedLibrary = () => {
  seedSplitCache({ version: 3 });
  const core = sqliteFile(CORE);
  const metadata = sqliteFile(METADATA);
  const playback = sqliteFile(PLAYBACK);
  playback.exec("PRAGMA user_version = 6;");
  for (const statement of PACKED_PLAYBACK_DDL) playback.exec(statement);
  for (const mediaId of [SHOW, OTHER]) {
    core
      .prepare("INSERT INTO media_items (id, type, title, added_at, updated_at, has_files) VALUES (?, 'tv', ?, ?, ?, 1);")
      .run(mediaId, mediaId === SHOW ? "The Show" : "Other Show", AT, AT);
    for (const season of [1, 2, 3]) {
      metadata
        .prepare("INSERT INTO media_seasons (id, media_id, season_number, title) VALUES (?, ?, ?, ?);")
        .run(`season-${mediaId}-${season}`, mediaId, season, `Season ${season}`);
    }
  }
  for (const entry of EPISODES) {
    const episodeId = `ep-${tag(entry)}`;
    metadata
      .prepare("INSERT INTO media_episodes (id, media_id, season_number, episode_number, title) VALUES (?, ?, ?, ?, 'Episode');")
      .run(episodeId, entry.mediaId, entry.season, entry.episode);
    if (!entry.withFile) continue;
    const file = fileId(entry);
    metadata
      .prepare("INSERT INTO media_files (id, media_id, filename, season, episode, added_at) VALUES (?, ?, ?, ?, ?, ?);")
      .run(file, entry.mediaId, `${tag(entry)}.mkv`, entry.season, entry.episode, AT);
    metadata
      .prepare("INSERT INTO media_file_desired_formats (id, media_id, file_id, quality, codec) VALUES (?, ?, ?, '1080p', 'h264');")
      .run(`desired-${tag(entry)}`, entry.mediaId, file);
    playback
      .prepare(
        "INSERT INTO media_formats (id, media_id, file_id, quality, codec, init_key, size_mb, preview_sheets) VALUES (?, ?, ?, '1080p', 'h264', ?, 100, ?);"
      )
      .run(
        `format-${tag(entry)}`,
        entry.mediaId,
        file,
        `init-${tag(entry)}`,
        JSON.stringify({
          version: 1,
          intervalSeconds: 10,
          pictureWidth: 160,
          pictureHeight: 90,
          columns: 10,
          rows: 10,
          pictureCount: 100,
          sheets: [{ objectKey: `sheet-${tag(entry)}`, sizeBytes: 1000, firstPicture: 0, pictureCount: 100 }],
        })
      );
    playback
      .prepare("INSERT INTO media_chapters (id, format_id, title, start_seconds) VALUES (?, ?, 'Intro', 0);")
      .run(`chapter-${tag(entry)}`, `format-${tag(entry)}`);
    playback
      .prepare(
        "INSERT INTO media_audio_tracks (id, media_id, file_id, episode_id, language, label, source, init_key, created_at) VALUES (?, ?, ?, ?, 'fr', 'French', 'upload', ?, ?);"
      )
      .run(`audio-${tag(entry)}`, entry.mediaId, file, episodeId, `audio-init-${tag(entry)}`, AT);
    playback
      .prepare(
        "INSERT INTO media_subtitles (id, media_id, file_id, episode_id, language, label, object_key, source, created_at) VALUES (?, ?, ?, ?, 'en', 'English', ?, 'upload', ?);"
      )
      .run(`sub-file-${tag(entry)}`, entry.mediaId, file, episodeId, `sub-file-${tag(entry)}`, AT);
    playback
      .prepare(
        "INSERT INTO media_subtitles (id, media_id, file_id, episode_id, language, label, object_key, source, created_at) VALUES (?, ?, NULL, ?, 'de', 'German', ?, 'upload', ?);"
      )
      .run(`sub-episode-${tag(entry)}`, entry.mediaId, episodeId, `sub-episode-${tag(entry)}`, AT);
    playback.prepare("INSERT INTO media_file_playback (media_id, file_id, updated_at) VALUES (?, ?, ?);").run(entry.mediaId, file, AT);
  }
  core.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?);").run(
    `p:kids:episode_resume_v1:ep-${SHOW}-s1e1`,
    "{\"positionSeconds\":60}",
    AT
  );
  setServer({ version: 3, snapshotVersion: 3 });
  if (fx.meta) fx.meta.targetOpStreamVersion = 4;
};

// Every library a test opens is closed after it: a left-open one kept flushing its queued ops into the next test's
// fake server and pending_ops.json on a loaded CI host.
const opened: LibraryDbSeam[] = [];

const openLibrary = async () => {
  const db = (await LibraryDb.open("token", "key")) as unknown as LibraryDbSeam;
  opened.push(db);
  await db.syncFromRemoteIfNewer(fx.meta ?? undefined);
  await settle(db);
  return db;
};

/** What the other devices get: the ops this device uploaded or still queues, by op id. */
const sentOps = (): LibraryOp[] => {
  const posted = fx.postedOps.map((bytes) => JSON.parse(new TextDecoder().decode(decodeCompressedFrame(bytes, fflateCodec))) as LibraryOp);
  const pending: LibraryOp[] = JSON.parse(fx.files.get("/docs/library/pending_ops.json") ?? "[]");
  return [...new Map([...posted, ...pending].map((op) => [op.id, op])).values()];
};

const ids = (name: string, sql: string) => sqliteRows(name, sql).map((row) => String(row.id));

/** Every row the seed wrote that a season delete may touch. */
const snapshotRows = () => ({
  files: ids(METADATA, "SELECT id FROM media_files ORDER BY id;"),
  desired: ids(METADATA, "SELECT id FROM media_file_desired_formats ORDER BY id;"),
  episodes: ids(METADATA, "SELECT id FROM media_episodes ORDER BY id;"),
  seasons: ids(METADATA, "SELECT id FROM media_seasons ORDER BY id;"),
  formats: ids(PLAYBACK, "SELECT id FROM media_formats ORDER BY id;"),
  chapters: ids(PLAYBACK, "SELECT id FROM media_chapters ORDER BY id;"),
  audio: ids(PLAYBACK, "SELECT id FROM media_audio_tracks ORDER BY id;"),
  subtitles: ids(PLAYBACK, "SELECT id FROM media_subtitles ORDER BY id;"),
  shows: ids(CORE, "SELECT id FROM media_items ORDER BY id;"),
});

const S1E1 = EPISODES[0];
const S1E2 = EPISODES[1];
const KEPT_WITH_FILES = EPISODES.filter((entry) => entry.withFile && !(entry.mediaId === SHOW && entry.season === 1));

afterEach(async () => {
  await Promise.all(opened.splice(0).map((db) => db.close()));
});

beforeEach(() => {
  resetFixture();
  native.items = [];
  native.removed = [];
  storage.deleted = [];
  storage.error = null;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("Delete season on the TV deletes the season's episode files, as deleting each episode does", () => {
  // @req LIB-OPS-05[badger-tv]
  it("removes the season's files, versions and tracks, and keeps the show, its seasons, episodes and other files", async () => {
    seedLibrary();
    const db = await openLibrary();
    const before = snapshotRows();
    log("before", before);

    const result = await db.deleteSeason(SHOW, 1);
    await settle(db);
    const after = snapshotRows();
    log("after", { result, after });

    expect(result).toEqual({ deletedFiles: 2 });
    expect(after.files).toEqual(KEPT_WITH_FILES.map(fileId).sort());
    expect(after.desired).toEqual(KEPT_WITH_FILES.map((entry) => `desired-${tag(entry)}`).sort());
    expect(after.formats).toEqual(KEPT_WITH_FILES.map((entry) => `format-${tag(entry)}`).sort());
    expect(after.chapters).toEqual(KEPT_WITH_FILES.map((entry) => `chapter-${tag(entry)}`).sort());
    expect(after.audio).toEqual(KEPT_WITH_FILES.map((entry) => `audio-${tag(entry)}`).sort());
    expect(after.subtitles).toEqual(KEPT_WITH_FILES.flatMap((entry) => [`sub-episode-${tag(entry)}`, `sub-file-${tag(entry)}`]).sort());
    expect(after.episodes, "every episode row stays, the deleted ones shown as missing their file").toEqual(before.episodes);
    expect(after.seasons).toEqual(before.seasons);
    expect(after.shows).toEqual([SHOW, OTHER]);
    expect(sqliteRows(CORE, "SELECT has_files FROM media_items WHERE id = ?;", SHOW)).toEqual([{ has_files: 1 }]);
    expect(
      sqliteRows(CORE, "SELECT value FROM app_settings WHERE key = ?;", `p:kids:episode_resume_v1:ep-${SHOW}-s1e1`),
      "the episodes keep their resume spots"
    ).toEqual([{ value: "{\"positionSeconds\":60}" }]);
  });

  // @req LIB-OPS-05[badger-tv]
  it("deletes every stored piece of the season's files from storage, in one call, and nothing else", async () => {
    seedLibrary();
    const db = await openLibrary();
    await db.deleteSeason(SHOW, 1);
    log("storage deletes", storage.deleted);
    expect(storage.deleted).toHaveLength(1);
    expect([...storage.deleted[0]].sort()).toEqual([...keysOf(S1E1), ...keysOf(S1E2)].sort());
  });

  // @req LIB-OPS-05[badger-tv]
  it("sends the title without the deleted files and one media.file.playback.delete per deleted file", async () => {
    seedLibrary();
    const db = await openLibrary();
    await db.deleteSeason(SHOW, 1);
    await settle(db);
    const ops = sentOps();
    log("sent ops", ops.map((op) => ({ type: op.type, payload: op.type === "media.upsert" ? "(details)" : op.payload })));

    const upserts = ops.flatMap((op) => (op.type === "media.upsert" && op.payload.details.id === SHOW ? [op.payload.details] : []));
    expect(upserts, "one media.upsert of the show").toHaveLength(1);
    expect((upserts[0].files ?? []).map((file) => file.id)).toEqual([fileId(EPISODES[3])]);
    const playbackDeletes = ops.flatMap((op) => (op.type === "media.file.playback.delete" ? [op.payload] : []));
    expect(playbackDeletes.map((payload) => payload.fileId).sort()).toEqual([fileId(S1E1), fileId(S1E2)].sort());
    expect(playbackDeletes.every((payload) => payload.mediaId === SHOW)).toBe(true);
    expect(ops.some((op) => op.type === "media.delete" || op.type === "media.episode.delete"), "the show and its episodes stay").toBe(
      false
    );
    expect(sqliteRows(PLAYBACK, "SELECT file_id FROM media_file_playback WHERE media_id = ? ORDER BY file_id;", SHOW).map((row) => row.file_id)).not.toContain(
      fileId(S1E1)
    );
  });

  // @req LIB-OPS-05[badger-tv]
  it("drops this device's offline downloads of the deleted files, and only those", async () => {
    seedLibrary();
    native.items = [
      { id: fileId(S1E1), mediaId: SHOW },
      { id: fileId(EPISODES[3]), mediaId: SHOW },
      { id: fileId(EPISODES[5]), mediaId: OTHER },
    ];
    const db = await openLibrary();
    await db.deleteSeason(SHOW, 1);
    log("native remove calls", native.removed);
    expect(native.removed.flat()).toEqual([fileId(S1E1)]);
  });

  // @req LIB-OPS-05[badger-tv]
  it("a failing storage delete rejects and removes nothing, queues nothing", async () => {
    seedLibrary();
    native.items = [{ id: fileId(S1E1), mediaId: SHOW }];
    const db = await openLibrary();
    const before = snapshotRows();
    const opsBefore = sentOps().length;
    storage.error = new Error("storage down");

    await expect(db.deleteSeason(SHOW, 1)).rejects.toThrow("storage down");
    await settle(db);
    log("after failed delete", { rows: snapshotRows(), ops: sentOps().length });

    expect(snapshotRows()).toEqual(before);
    expect(sentOps()).toHaveLength(opsBefore);
    expect(native.removed).toEqual([]);
  });

  // @req LIB-OPS-05[badger-tv]
  it("a season without any episode file deletes nothing", async () => {
    seedLibrary();
    const db = await openLibrary();
    const before = snapshotRows();
    const result = await db.deleteSeason(SHOW, 3);
    log("season without files", { result });
    expect(result).toEqual({ deletedFiles: 0 });
    expect(storage.deleted).toEqual([]);
    expect(snapshotRows()).toEqual(before);
  });

  // @req LIB-OPS-05[badger-tv]
  it("an episode holding two files (a second edition) loses both", async () => {
    seedLibrary();
    sqliteFile(METADATA)
      .prepare("INSERT INTO media_files (id, media_id, filename, season, episode, added_at) VALUES ('file-extended', ?, 'extended.mkv', 1, 1, ?);")
      .run(SHOW, AT);
    sqliteFile(PLAYBACK)
      .prepare(
        "INSERT INTO media_formats (id, media_id, file_id, quality, codec, init_key, size_mb) VALUES ('format-extended', ?, 'file-extended', '720p', 'h264', 'init-extended', 50);"
      )
      .run(SHOW);
    const db = await openLibrary();

    const result = await db.deleteSeason(SHOW, 1);
    await settle(db);
    log("after two-file delete", { result, files: snapshotRows().files, storage: storage.deleted });

    expect(result).toEqual({ deletedFiles: 3 });
    expect(snapshotRows().files).toEqual(KEPT_WITH_FILES.map(fileId).sort());
    expect(snapshotRows().formats).not.toContain("format-extended");
    expect(storage.deleted[0]).toContain("init-extended");
  });
});
