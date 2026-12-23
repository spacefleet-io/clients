/**
 * @test-id MOBILE-LIBRARY-MEDIA-DELETE-STORAGE-001
 * @level unit
 * @bugfix @regression-proof
 *
 * STOR-PLACE-10 on the phone and TV apps: deleting a title removes every stored piece it owns at once. Before
 * 2026-12-23 the phone's title delete only removed the library rows and left all its pieces (a 3 GB film kept its
 * 3 GB) for a clean-up that only the desktop app runs. The stored pieces go first: when that fails, the title stays
 * and the user can try again.
 *
 * Drives the real LibraryDb over real in-memory SQLite dbs (node:sqlite) and a fake storage delete.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadItem } from "@space/mobile-media-proxy/downloads";
import type * as SharedApi from "@space/shared/api";
import type { LibraryOp } from "@space/shared/libraryOps";
import { titleEditKey, titleSetsKey } from "@space/shared/titleSets";
import { serializeTitleVariants, titleVariantsKey } from "@space/shared/titleLanguage";
import { decodeCompressedFrame } from "@space/library-db-definition/payloadCompression";
import { PACKED_PLAYBACK_DDL } from "@space/library-db-definition/packedPlayback";
import { fflateCodec } from "@space/mobile-shell/libraryOps";
import { LibraryDb } from "../src/lib/libraryDb";
import { fx, resetFixture, seedSplitCache, setServer, settle, sqliteFile, sqliteRows } from "./library-db-fixture";

const TAG = "[library-media-delete-storage]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const native = vi.hoisted(() => ({
  items: [] as Array<Pick<DownloadItem, "id" | "mediaId">>,
  removed: [] as string[][],
}));

const storage = vi.hoisted(() => ({
  deleted: [] as string[][],
  stored: [] as Array<{ key: string; updatedAt: string | null; countedBytes?: number }>,
  error: null as Error | null,
}));

vi.mock("react-native", async () => ({ ...(await import("./setup/reactNativeMock")).reactNativeBase(), Platform: { OS: "ios" } }));
vi.mock("react-native-fs", async () => ({ default: (await import("./library-db-fixture")).fakeRnfs }));
vi.mock("react-native-sqlite-storage", () => ({ default: { enablePromise: () => undefined } }));
vi.mock("react-native-quick-crypto", async () => (await import("./library-db-fixture")).quickCryptoMock());
vi.mock("../src/lib/library/opsPage", async (importOriginal) => (await import("./library-db-fixture")).opsPageMock(await importOriginal()));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await import("./library-db-fixture")).sharedApiMock(await importOriginal<typeof SharedApi>()),
  listStorageObjectsByApp: async () => ({ objects: storage.stored }),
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
const GONE = "show-gone";
const KEPT = "show-kept";
const AT = "2026-10-01T00:00:00.000Z";

type LibraryDbSeam = Pick<LibraryDb, keyof LibraryDb> & { secondaryOpsInFlight: Promise<void> | null };

const asset = (key: string) => `asset:image/jpeg::${key}`;

const subtitlePieces = (id: string) =>
  JSON.stringify({
    version: 1,
    pieceSeconds: 300,
    sourceKey: `sub-${id}`,
    format: "srt",
    pieces: [{ index: 0, objectKey: `sub-piece-${id}`, sizeBytes: 10 }],
  });

const settingRows = (mediaId: string): Array<[string, string]> => [
  [
    titleSetsKey(mediaId),
    JSON.stringify({
      v: 2,
      fetchedAt: AT,
      sets: {
        en: { title: "Show", posterPath: asset(`set-en-poster-${mediaId}`), backdropPath: asset(`set-en-backdrop-${mediaId}`) },
        fr: { title: "Série", posterPath: "/catalog-fr.jpg", backdropPath: null },
      },
    }),
  ],
  [titleEditKey(mediaId), JSON.stringify({ v: 2, title: "My show", posterPath: asset(`edit-poster-${mediaId}`), backdropPath: null })],
];

/** Every stored key one title owns alone. The shared actor's photo is not in it. */
const ownKeys = (id: string) => [
  `init-${id}`,
  `sheet-${id}`,
  `audio-init-${id}`,
  `sub-${id}`,
  `sub-piece-${id}`,
  `poster-${id}`,
  `backdrop-${id}`,
  `season-poster-${id}`,
  `still-${id}`,
  `photo-own-${id}`,
  `set-en-poster-${id}`,
  `set-en-backdrop-${id}`,
  `edit-poster-${id}`,
];

const seedLibrary = () => {
  seedSplitCache({ version: 3 });
  const core = sqliteFile(CORE);
  const metadata = sqliteFile(METADATA);
  const playback = sqliteFile(PLAYBACK);
  playback.exec("PRAGMA user_version = 6;");
  for (const statement of PACKED_PLAYBACK_DDL) playback.exec(statement);
  metadata.prepare("INSERT INTO people (id, name, profile_path) VALUES ('p-shared', 'Shared', ?);").run(asset("photo-shared"));
  for (const id of [GONE, KEPT]) {
    core
      .prepare(
        "INSERT INTO media_items (id, type, title, poster_path, backdrop_path, added_at, updated_at, has_files) VALUES (?, 'tv', ?, ?, ?, ?, ?, 1);"
      )
      .run(id, id, asset(`poster-${id}`), asset(`backdrop-${id}`), AT, AT);
    for (const [key, value] of settingRows(id)) {
      core.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?);").run(key, value, AT);
    }
    metadata.prepare("INSERT INTO people (id, name, profile_path) VALUES (?, 'Own', ?);").run(`p-${id}`, asset(`photo-own-${id}`));
    for (const person of ["p-shared", `p-${id}`]) {
      metadata
        .prepare("INSERT INTO media_roles (id, media_id, person_id, role, order_index) VALUES (?, ?, ?, 'Role', 0);")
        .run(`role-${id}-${person}`, id, person);
    }
    metadata
      .prepare("INSERT INTO media_seasons (id, media_id, season_number, title, poster_path) VALUES (?, ?, 1, 'Season 1', ?);")
      .run(`season-${id}`, id, asset(`season-poster-${id}`));
    metadata
      .prepare(
        "INSERT INTO media_episodes (id, media_id, season_number, episode_number, title, still_path) VALUES (?, ?, 1, 1, 'Episode', ?);"
      )
      .run(`ep-${id}`, id, asset(`still-${id}`));
    metadata
      .prepare("INSERT INTO media_files (id, media_id, filename, season, episode, added_at) VALUES (?, ?, 'e.mkv', 1, 1, ?);")
      .run(`file-${id}`, id, AT);
    playback
      .prepare(
        "INSERT INTO media_formats (id, media_id, file_id, quality, codec, init_key, size_mb, preview_sheets) VALUES (?, ?, ?, '1080p', 'h264', ?, 100, ?);"
      )
      .run(
        `format-${id}`,
        id,
        `file-${id}`,
        `init-${id}`,
        JSON.stringify({
          version: 1,
          intervalSeconds: 10,
          pictureWidth: 160,
          pictureHeight: 90,
          columns: 10,
          rows: 10,
          pictureCount: 100,
          sheets: [{ objectKey: `sheet-${id}`, sizeBytes: 1000, firstPicture: 0, pictureCount: 100 }],
        })
      );
    playback
      .prepare(
        "INSERT INTO media_audio_tracks (id, media_id, file_id, episode_id, language, label, source, init_key, created_at) VALUES (?, ?, ?, ?, 'fr', 'French', 'upload', ?, ?);"
      )
      .run(`audio-${id}`, id, `file-${id}`, `ep-${id}`, `audio-init-${id}`, AT);
    playback
      .prepare(
        "INSERT INTO media_subtitles (id, media_id, file_id, episode_id, language, label, object_key, source, created_at, pieces) VALUES (?, ?, ?, ?, 'en', 'English', ?, 'upload', ?, ?);"
      )
      .run(`subtitle-${id}`, id, `file-${id}`, `ep-${id}`, `sub-${id}`, AT, subtitlePieces(id));
  }
  setServer({ version: 3, snapshotVersion: 3 });
  if (fx.meta) fx.meta.targetOpStreamVersion = 4;
};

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

const rows = () => ({
  titles: sqliteRows(CORE, "SELECT id FROM media_items ORDER BY id;"),
  settings: sqliteRows(CORE, "SELECT key, value FROM app_settings WHERE key LIKE 'title!_%' ESCAPE '!' ORDER BY key;"),
  files: sqliteRows(METADATA, "SELECT id FROM media_files ORDER BY id;"),
  formats: sqliteRows(PLAYBACK, "SELECT id FROM media_formats ORDER BY id;"),
});

afterEach(async () => {
  await Promise.all(opened.splice(0).map((db) => db.close()));
});

beforeEach(() => {
  resetFixture();
  native.items = [];
  native.removed = [];
  storage.deleted = [];
  storage.stored = [];
  storage.error = null;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("STOR-PLACE-10: deleting a title on the phone or TV frees everything it stored", () => {
  // @req STOR-PLACE-10[badger-mobile,badger-tv]
  it("deletes every stored piece of the title at once, and only those @bugfix @regression-proof", async () => {
    seedLibrary();
    const db = await openLibrary();
    await db.deleteMedia(GONE);
    await settle(db);
    const deleted = storage.deleted.flat();
    log("storage deletes", deleted);
    expect([...deleted].sort()).toEqual(ownKeys(GONE).sort());
    expect(deleted, "the other title still shows this actor").not.toContain("photo-shared");
    expect(rows().titles).toEqual([{ id: KEPT }]);
  });

  // @req STOR-PLACE-10[badger-mobile,badger-tv]
  it("clears the title's own picture settings here and on the other devices, and keeps the other title's @bugfix @regression-proof", async () => {
    seedLibrary();
    sqliteFile(CORE)
      .prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?);")
      .run(
        titleVariantsKey(GONE),
        serializeTitleVariants({
          rowLanguage: "en",
          rowTitle: "Show",
          original: { language: "ja", title: "Original", posterPath: asset("variant-poster"), backdropPath: null },
          fetchedAt: AT,
        }),
        AT
      );
    const db = await openLibrary();
    await db.deleteMedia(GONE);
    await settle(db);
    log("settings after", rows().settings);
    const values = new Map(rows().settings.map((row) => [String(row.key), row.value]));
    for (const key of [titleSetsKey(GONE), titleEditKey(GONE), titleVariantsKey(GONE)]) expect(values.get(key)).toBe("");
    for (const [key, value] of settingRows(KEPT)) expect(values.get(key)).toBe(value);
    const blanked = sentOps().flatMap((op) => (op.type === "setting.set" && op.payload.value === "" ? [op.payload.key] : []));
    expect(blanked.sort()).toEqual([titleSetsKey(GONE), titleEditKey(GONE), titleVariantsKey(GONE)].sort());
  });

  // @req STOR-PLACE-10[badger-mobile,badger-tv]
  it("removes nothing and queues nothing when the stored pieces cannot be deleted, and a retry works @bugfix @regression-proof", async () => {
    seedLibrary();
    const db = await openLibrary();
    const before = rows();
    const opsBefore = sentOps().length;
    storage.error = new Error("storage down");
    await expect(db.deleteMedia(GONE)).rejects.toThrow("storage down");
    await settle(db);
    log("after failed delete", rows());
    expect(rows()).toEqual(before);
    expect(sentOps()).toHaveLength(opsBefore);

    storage.error = null;
    await db.deleteMedia(GONE);
    expect(rows().titles).toEqual([{ id: KEPT }]);
  });
});

describe("STOR-USE-01: what each title takes, read from the library on the phone or TV", () => {
  // @req STOR-USE-01[badger-mobile,badger-tv]
  it("counts every piece a title owns to it, shared pieces apart, and adds up to the total", async () => {
    seedLibrary();
    storage.stored = [
      ...ownKeys(GONE).map((key) => ({ key, updatedAt: AT, countedBytes: 10 })),
      ...ownKeys(KEPT).map((key) => ({ key, updatedAt: AT, countedBytes: 100 })),
      { key: "photo-shared", updatedAt: AT, countedBytes: 7 },
      { key: "uploading-now", updatedAt: AT, countedBytes: 2 },
    ];
    const db = await openLibrary();
    const byTitle = await db.getStorageByTitle();
    log("storage by title", byTitle);
    const [kept, gone] = [ownKeys(KEPT).length * 100, ownKeys(GONE).length * 10];
    expect(byTitle.titles.map(({ id, usedBytes }) => [id, usedBytes])).toEqual([[KEPT, kept], [GONE, gone]]);
    expect(byTitle.otherBytes).toBe(9);
    expect(byTitle.totalBytes).toBe(kept + gone + 9);
  });
});

describe("STOR-PLACE-06/08: the phone cleans up pieces no title uses", () => {
  const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const placed = (n: number, name: string) => `media/0000000${n}-0000-4000-8000-000000000000/${name}`;

  /** Both titles with a readable first piece, everything they own stored a month ago, plus three unused uploads. */
  const seedStored = () => {
    seedLibrary();
    const playback = sqliteFile(PLAYBACK);
    [GONE, KEPT].forEach((id, index) => {
      playback.prepare("UPDATE media_formats SET init_key = ? WHERE media_id = ?;").run(placed(index + 1, "init"), id);
      playback.prepare("UPDATE media_audio_tracks SET init_key = ? WHERE media_id = ?;").run(placed(index + 1, "audio"), id);
    });
    const used = [...ownKeys(GONE), ...ownKeys(KEPT), "photo-shared", placed(1, "init"), placed(2, "init")];
    storage.stored = [
      ...used.map((key) => ({ key, updatedAt: ago(30) })),
      { key: placed(8, "old"), updatedAt: ago(8) },
      { key: placed(9, "started"), updatedAt: ago(8) },
      { key: placed(9, "still-uploading"), updatedAt: ago(0) },
      { key: "assets/old-picture", updatedAt: ago(2) },
    ];
    // No row names these two any more once the seed's plain keys were replaced.
    storage.stored = storage.stored.filter(({ key }) => !key.startsWith("init-") && !key.startsWith("audio-init-"));
  };

  // @req STOR-PLACE-06[badger-mobile]
  // @req STOR-PLACE-08[badger-mobile]
  it("deletes old unused pieces and keeps every used piece and a recent upload", async () => {
    seedStored();
    const db = await openLibrary();
    const result = await db.deleteLeftovers();
    log("clean-up", { result, deleted: storage.deleted });
    expect(storage.deleted.flat().sort()).toEqual(["assets/old-picture", placed(8, "old")].sort());
    expect(result).toMatchObject({ deleted: 2, protectedCount: 2 });
  });

  // @req STOR-PLACE-06[badger-mobile]
  it("frees the pieces of a title that is gone from the library, pictures of its settings included", async () => {
    seedStored();
    const db = await openLibrary();
    for (const [file, sql] of [
      [CORE, "DELETE FROM media_items WHERE id = ?;"],
      [METADATA, "DELETE FROM media_seasons WHERE media_id = ?;"],
    ] as const) {
      sqliteFile(file).prepare(sql).run(GONE);
    }
    await db.deleteLeftovers();
    const deleted = storage.deleted.flat();
    log("after a past delete", deleted);
    expect(deleted).toContain(`set-en-poster-${GONE}`);
    expect(deleted).toContain(placed(1, "init"));
    for (const key of [...ownKeys(KEPT), "photo-shared", placed(2, "init")]) expect(deleted).not.toContain(key);
  });

  // @req STOR-PLACE-08[badger-mobile]
  it("deletes nothing when this copy is behind the server or sync is off", async () => {
    seedStored();
    const db = await openLibrary();
    const meta = fx.meta;
    if (!meta) throw new Error("no server meta");
    fx.meta = { ...meta, exists: false };
    expect(await db.deleteLeftovers()).toBeNull();
    fx.meta = meta;
    db.setSyncEnabled(false);
    expect(await db.deleteLeftovers()).toBeNull();
    expect(storage.deleted).toEqual([]);
  });

  // @req STOR-PLACE-08[badger-mobile]
  it("deletes nothing when a title's pieces cannot be read", async () => {
    seedStored();
    sqliteFile(PLAYBACK).prepare("UPDATE media_formats SET init_key = 'unplaced' WHERE media_id = ?;").run(KEPT);
    const db = await openLibrary();
    await expect(db.deleteLeftovers()).rejects.toThrow("cannot be read");
    expect(storage.deleted).toEqual([]);
  });

  // @req STOR-PLACE-08[badger-mobile]
  it("deletes nothing when the server moves on while the titles are read", async () => {
    seedStored();
    const db = await openLibrary();
    const read = db.getMediaDetails;
    db.getMediaDetails = async (...args) => {
      Object.assign(db, { remoteVersion: 4 });
      return read(...args);
    };
    expect(await db.deleteLeftovers()).toBeNull();
    expect(storage.deleted).toEqual([]);
  });
});
