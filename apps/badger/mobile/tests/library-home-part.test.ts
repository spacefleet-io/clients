/**
 * @test-id MOBILE-LIBRARY-HOME-PART-001
 * @level integration (real SQLite files and AES-GCM; native module, filesystem and server in node)
 * @req LIB-FMT-15[badger-mobile,badger-tv] LIB-SYNC-29[badger-mobile,badger-tv]
 * @why The phone and the TV store a small Home part with every full save, and a new device paints Home from it. The
 *   part lacks every title's playback: it must never leave a file behind that opens as the library, never be sealed as
 *   the library, and a save must not depend on it.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";
import type { HomePartUpload } from "@space/library-db-definition/homePart";
import type { LibraryOp } from "@space/shared/libraryOps";
import { MAIN_VIEWING_SCOPE } from "@space/shared/profileViewing";
import { createLibrarySqlite, mediaUpsertOp, settingOp, SqliteHandle } from "./library-db-fixture";

const h = vi.hoisted(() => ({
  root: "",
  /** The server: stored chunks, the Home part of its newest saved version, and the changes after it. */
  chunks: new Map<string, Uint8Array>(),
  part: null as { snapshotId: string; manifest: string } | null,
  ops: [] as unknown[],
  tooOld: false,
  uploadFails: false,
}));

const KEY = Buffer.alloc(32, 7);
const seal = (plain: Uint8Array) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  return new Uint8Array(Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
};
const unseal = (sealed: Uint8Array) => {
  const decipher = createDecipheriv("aes-256-gcm", KEY, sealed.subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(-16));
  return new Uint8Array(Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]));
};
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

vi.mock("react-native", async () => ({
  ...(await import("./setup/reactNativeMock")).reactNativeBase(),
  Platform: { OS: "ios", isTV: false },
}));
vi.mock("react-native-fs", async () => {
  const node = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  h.root = node.mkdtempSync(path.join(os.tmpdir(), "mobile-home-part-"));
  return {
    default: {
      DocumentDirectoryPath: h.root,
      LibraryDirectoryPath: h.root,
      CachesDirectoryPath: h.root,
      exists: async (file: string) => node.existsSync(file),
      unlink: async (file: string) => node.unlinkSync(file),
    },
  };
});
vi.mock("react-native-quick-crypto", async () => ({ default: await import("node:crypto") }));
vi.mock("react-native-sqlite-storage", () => ({
  default: {
    enablePromise: () => undefined,
    openDatabase: async ({ name }: { name: string }) => new SqliteHandle(name, new DatabaseSync(join(h.root, name))),
  },
}));
vi.mock("../src/native/LibrarySync", () => ({
  onLibrarySyncProgress: () => ({ remove: () => undefined }),
  encryptSnapshotFile: async (source: string, _key: string, target: string) => {
    const plain = fs.readFileSync(source);
    fs.writeFileSync(target, seal(plain));
    return { dbBytes: plain.length };
  },
  decryptSnapshotFile: async (source: string, _key: string, target: string) => {
    fs.writeFileSync(target, unseal(fs.readFileSync(source)));
    return {};
  },
  sha256File: async (source: string, chunkSize: number) => {
    const bytes = fs.readFileSync(source);
    const chunks: Array<{ hash: string; size: number }> = [];
    for (let at = 0; chunkSize && at < bytes.length; at += chunkSize) {
      const chunk = bytes.subarray(at, at + chunkSize);
      chunks.push({ hash: sha(chunk), size: chunk.length });
    }
    return { size: bytes.length, hash: sha(bytes), chunks };
  },
}));
vi.mock("../src/lib/crypto", () => ({
  encryptBytesToBytes: async (_key: string, bytes: Uint8Array) => seal(bytes),
  decryptBytesToBytes: async (_key: string, bytes: Uint8Array) => unseal(bytes),
}));
vi.mock("../src/lib/library/transport", () => ({
  CHUNK_SIZE_BYTES: 16 * 1024,
  readFileChunk: async (file: string, length: number, position: number) =>
    new Uint8Array(fs.readFileSync(file).subarray(position, position + length)),
  uploadChunksFromFile: async (_token: string, file: string, chunks: Array<{ hash: string; size: number; offset: number }>) => {
    if (h.uploadFails) throw new Error("STORAGE_UNAVAILABLE");
    const bytes = fs.readFileSync(file);
    for (const { hash, size, offset } of chunks) h.chunks.set(hash, new Uint8Array(bytes.subarray(offset, offset + size)));
  },
  downloadChunksToFile: async (_token: string, manifest: { chunks: Array<{ hash: string }> }, target: string) => {
    fs.writeFileSync(target, Buffer.concat(manifest.chunks.map(({ hash }) => h.chunks.get(hash)!)));
  },
}));
vi.mock("../src/lib/library/opsPage", () => ({
  fetchLibraryOpsPage: async (_token: string, _key: string, since: number) => {
    // One change per page, so the reader has to follow every page.
    const next = h.tooOld ? [] : h.ops.slice(since - 4, since - 3);
    return {
      version: h.tooOld ? 4 : since + next.length,
      hasMore: since + next.length < 4 + h.ops.length,
      tooOld: h.tooOld,
      opStreamVersion: 4,
      ops: next.map((op) => ({ version: since + 1, jsonBytes: 1, op })),
    };
  },
}));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  getLibraryHomePart: async () => ({
    exists: true,
    version: 4 + h.ops.length,
    snapshotVersion: 4,
    snapshotId: h.part?.snapshotId ?? null,
    manifest: h.part?.manifest ?? null,
    storageFormatVersion: 2,
    opStreamVersion: 4,
  }),
}));

import { storeHomePart } from "../src/lib/library/homePart";
import { readLibraryHome } from "../src/lib/library/homePartReader";
import { encryptDbToBinaryFile } from "../src/lib/library/snapshot";

const log = (phase: string, data?: unknown) =>
  console.info(`[MOBILE-LIBRARY-HOME-PART-001] ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const SNAPSHOT_FILE = "library.snapshot.sqlite";
const AT = "2026-10-01T00:00:00.000Z";

/** The combined copy a full save is sealed from: two titles, one playable, a playlist, and per-title synopses. */
const wholeLibrary = () => {
  for (const name of readdirSync(h.root)) rmSync(join(h.root, name), { recursive: true });
  const db = createLibrarySqlite(["core", "metadata", "playback", "ingest"], { foreignKeys: false, file: join(h.root, SNAPSHOT_FILE) });
  for (const id of ["m1", "m2"]) {
    db.prepare(
      "INSERT INTO media_items (id, type, title, overview, added_at, updated_at) VALUES (?, 'movie', ?, 'A synopsis', ?, ?);"
    ).run(id, `Title ${id}`, AT, AT);
  }
  db.prepare("INSERT INTO playlists (id, name, created_at) VALUES ('p1', 'Mine', ?);").run(AT);
  db.prepare("INSERT INTO playlist_items (id, playlist_id, media_id, added_at) VALUES ('i1', 'p1', 'm2', ?);").run(AT);
  db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('badger.home', 'layout', ?);").run(AT);
  db.prepare(
    "INSERT INTO media_chunk_lists (owner_id, owner_kind, placement_id, key_mode, key_data, count, sizes, updated_at) VALUES ('f1', 0, 'pl', 0, ?, 1, x'01', ?);"
  ).run(randomBytes(20_000), AT);
  return db;
};

const save = async (snapshotId: string): Promise<HomePartUpload | undefined> => {
  const db = wholeLibrary();
  const handle = new SqliteHandle(SNAPSHOT_FILE, db);
  const upload = await storeHomePart("token", "key", handle as never, snapshotId);
  db.close();
  h.part = upload ? { snapshotId, manifest: upload.manifest } : null;
  log("saved", { snapshotId, chunks: upload?.chunkRefs.length ?? null });
  return upload;
};
const read = () => readLibraryHome("token", "key", MAIN_VIEWING_SCOPE);
const files = () => readdirSync(h.root).sort();

beforeEach(() => {
  h.chunks.clear();
  h.part = null;
  h.ops = [];
  h.tooOld = false;
  h.uploadFails = false;
});
afterAll(() => rmSync(h.root, { recursive: true, force: true }));

describe("the Home part on the phone and the TV", () => {
  it("holds what Home shows and none of the heavy rows", async () => {
    const upload = await save("s1");
    expect(upload?.chunkRefs).toEqual([...h.chunks.keys()]);
    const part = join(h.root, "stored-part.sqlite");
    writeFileSync(part, unseal(Buffer.concat([...h.chunks.values()])));
    const db = new DatabaseSync(part);
    expect(db.prepare("SELECT id, overview FROM media_items ORDER BY id").all()).toEqual([
      { id: "m1", overview: null },
      { id: "m2", overview: null },
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM media_chunk_lists").get()).toEqual({ n: 0 });
    db.close();
  });

  it("a new device reads the saved lists with every later change on top, and keeps no file of it", async () => {
    await save("s1");
    h.ops = [mediaUpsertOp("o1", "m3"), settingOp("o2", "badger.home", "changed")] satisfies LibraryOp[];
    const before = files();
    const home = await read();
    log("read", { titles: home?.media.map((row) => row.id), version: home?.version });

    expect(home?.media.map((row) => row.id).sort()).toEqual(["m1", "m2", "m3"]);
    expect(home?.playlists.map((row) => row.id)).toContain("p1");
    expect(home?.playlistItems.get("p1")).toEqual(["m2"]);
    expect(home?.settings.get("badger.home")?.value).toBe("changed");
    expect(home?.version).toBe(6);
    expect(files(), "neither the part nor its database stays on the device").toEqual(before);
  });

  it("answers nothing when the saved version has no part, or its later changes are gone", async () => {
    expect(await read()).toBeNull();
    await save("s1");
    h.tooOld = true;
    const before = files();
    expect(await read()).toBeNull();
    expect(files()).toEqual(before);
  });

  it("refuses another version's part and a whole library handed over as a part, then reads the next one", async () => {
    await save("s1");
    const good = h.part!;
    h.part = { ...good, snapshotId: "s2" };
    await expect(read()).rejects.toThrow("HOME_PART_OTHER_VERSION");

    const db = wholeLibrary();
    db.close();
    const sealed = seal(readFileSync(join(h.root, SNAPSHOT_FILE)));
    const manifest = JSON.parse(Buffer.from(unseal(Buffer.from(good.manifest, "base64"))).toString("utf8"));
    h.chunks.set("whole", sealed);
    manifest.chunks = [{ index: 0, hash: "whole", size: sealed.length }];
    manifest.chunkCount = 1;
    h.part = { snapshotId: "s1", manifest: Buffer.from(seal(Buffer.from(JSON.stringify(manifest)))).toString("base64") };
    await expect(read()).rejects.toThrow("HOME_PART_MARKER_MISSING");

    h.part = good;
    expect((await read())?.media).toHaveLength(2);
  });

  it("is never sealed as the whole library", async () => {
    const db = wholeLibrary();
    const file = join(h.root, SNAPSHOT_FILE);
    const target = join(h.root, "sealed.blob");
    await encryptDbToBinaryFile(file, "key", target);
    rmSync(target);
    await storeHomePart("token", "key", new SqliteHandle(SNAPSHOT_FILE, db) as never, "s1");
    db.close();
    await expect(encryptDbToBinaryFile(file, "key", target)).rejects.toThrow("LIBRARY_HOME_PART_REFUSED: publish");
    expect(files()).not.toContain("sealed.blob");
  });

  it("a part that cannot be uploaded leaves the save without one, and no sealed copy on the device", async () => {
    h.uploadFails = true;
    expect(await save("s1")).toBeUndefined();
    expect(files()).toEqual([SNAPSHOT_FILE]);
  });
});
