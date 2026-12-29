/**
 * @test-id DODO-INGEST-IMPORTER-001
 * @level unit
 * @req DODO-ADD-01[dodo]
 * @req DODO-ADD-02[dodo]
 * @why Books picked on a computer go into the account's encrypted library: each file as sealed pieces on the book's own
 *   placement, its cover, one published library; the same file adds nothing twice (INGS-RESUME-01), a locked or broken
 *   file does not stop the others (DODO-FMT-03), and another device's save meanwhile is kept. Runs against an in-memory server.
 * @covers packages/dodo-ingest/src/importer.ts, packages/dodo-ingest/src/importJobs.ts, packages/dodo-ingest/src/publish.ts, packages/dodo-ingest/src/library.ts
 */
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dodoBookIds } from "@space/dodo-core/bookOps";
import { openCover } from "@space/library-import/covers";
import { decryptMediaObject } from "@space/media-crypto";
import { contentPlacementId } from "@space/shared/contentId";
import { strToU8 } from "fflate";
import jpeg from "jpeg-js";
import { importDodoFiles } from "../src/importJobs";
import { applyDodoOps, openDodoLibrary, serializeDodoLibrary } from "../src/library";
import { createFakeServer, epub, LOCKED_EPUB, picture } from "../testing/fakeImport";

const MIB = 1024 * 1024;
const libraryKeyBase64 = randomBytes(32).toString("base64");
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

describe("importing books on a computer @req DODO-ADD-02[dodo]", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "dodo-ingest-test-"));
  });
  afterAll(() => fs.rm(dir, { recursive: true, force: true }));

  const put = async (name: string, bytes: Uint8Array) => {
    const file = path.join(dir, name);
    await fs.writeFile(file, bytes);
    return file;
  };
  const run = (server: ReturnType<typeof createFakeServer>, files: string[], log?: (message: string) => void) =>
    importDodoFiles(files, { token: "t", userId: "u1", libraryKeyBase64, clientType: "dodo-desktop", transport: server.transport, log });

  test("the file and its cover are stored sealed, and read back whole", async () => {
    const server = createFakeServer();
    // Incompressible, so the file takes three pieces.
    const bytes = epub("Around the Moon", { "c.jpg": picture(), "pad.bin": [new Uint8Array(randomBytes(2 * MIB + 77)), { level: 0 }] });
    const file = await put("moon.epub", bytes);
    expect(await run(server, [file])).toMatchObject({ imported: [file], skipped: [], failed: [], snapshotVersion: 1 });

    const { books, files, chunks } = server.library();
    expect(books).toMatchObject([{ title: "Around the Moon", authors: `["Jules Verne"]`, kind: "book" }]);
    expect(files).toMatchObject([{ name: "moon.epub", format: "epub", size_bytes: bytes.length, sha256: sha256(bytes) }]);
    expect(chunks).toHaveLength(3);
    const placement = `media/${contentPlacementId("dodo", "u1", sha256(bytes))}/`;
    expect(chunks.every(({ object_key }) => String(object_key).startsWith(placement))).toBe(true);
    const stored = Buffer.concat(chunks.map(({ object_key }) => decryptMediaObject(server.objects.get(String(object_key))!, libraryKeyBase64)));
    expect(sha256(stored)).toBe(sha256(bytes));
    const cover = jpeg.decode(await openCover(server.objects.get(String(books[0]!.cover_object_key))!, libraryKeyBase64));
    expect([cover.width, cover.height]).toEqual([60, 90]);
  });

  test("the same file twice in one import, then again later, is one book stored once", async () => {
    const server = createFakeServer();
    const bytes = epub("Twice");
    const files = [await put("one.epub", bytes), await put("two.epub", bytes)];
    const first = await run(server, files);
    expect([first.imported.length, first.skipped.length, first.failed.length]).toEqual([1, 1, 0]);
    const objects = server.objects.size;
    expect(await run(server, files)).toMatchObject({ imported: [], failed: [] });
    expect(server.library().books).toHaveLength(1);
    expect([server.objects.size, server.state.publishes]).toEqual([objects, 1]);
  });

  test("a locked file and a file that is no EPUB fail alone; a bad cover does not fail its book", async () => {
    const server = createFakeServer();
    const good = await put("good.epub", epub("Good", { "c.jpg": strToU8("not a picture") }));
    const locked = await put("locked.epub", LOCKED_EPUB);
    const text = await put("text.epub", strToU8("hello"));
    const result = await run(server, [locked, good, text]);
    expect(result.imported).toEqual([good]);
    expect(result.failed.map(({ file }) => file)).toEqual([locked, text]);
    expect(result.failed[0]!.error).toContain("locked_book: ");
    expect(result.failed[1]!.error).toContain("not an EPUB file");
    expect(server.library().books).toMatchObject([{ title: "Good", cover_object_key: null }]);
  });

  test("a cut while the cover is stored fails the file instead of adding a book without its cover", async () => {
    const server = createFakeServer();
    server.state.failUploadOnce = (_size, placed) => !placed;
    const file = await put("cut.epub", epub("Cut", { "c.jpg": picture() }));
    expect(await run(server, [file])).toMatchObject({ imported: [], failed: [{ file, error: "fetch failed" }] });
    expect(server.library().books).toEqual([]);
    expect((await run(server, [file])).imported).toEqual([file]);
    expect(server.library().books[0]!.cover_object_key).not.toBeNull();
  });

  test("a publish that fails goes out again with its book", async () => {
    const server = createFakeServer();
    server.state.failPublishes = 1;
    const file = await put("again.epub", epub("Again"));
    expect((await run(server, [file])).imported).toEqual([file]);
    expect(server.library().books).toMatchObject([{ title: "Again" }]);
  });

  test("another device's save meanwhile is kept, with its own words for the same book and series", async () => {
    const server = createFakeServer();
    const series = `<meta property="belongs-to-collection" id="s">Voyages</meta>`;
    const shared = epub("Shared", {}, series);
    const mine = await put("shared.epub", shared);
    const other = await put("other.epub", epub("Other", {}, series));

    // The other device imported the same file and renamed the book and its series there.
    const device = createFakeServer();
    await run(device, [mine]);
    const db = openDodoLibrary(device.state.dbBytes);
    db.exec("UPDATE books SET title = 'Renamed there'; UPDATE series SET title = 'My Voyages'");
    const theirs = serializeDodoLibrary(db);
    db.close();
    server.state.beforePublish = () => Object.assign(server.state, { version: 1, dbBytes: theirs });

    const result = await run(server, [mine, other]);
    expect(result.failed).toEqual([]);
    const { books, series: kept, files } = server.library();
    expect(books.map(({ title }) => title)).toEqual(["Other", "Renamed there"]);
    expect(kept).toMatchObject([{ title: "My Voyages" }]);
    expect(files).toHaveLength(2);
    expect(books.map(({ id }) => id)).toContain(dodoBookIds(sha256(shared)).bookId);
  });

  test("a library a newer Dodo wrote is refused, never written over", async () => {
    const server = createFakeServer();
    const db = openDodoLibrary(null);
    db.exec("PRAGMA user_version = 99");
    Object.assign(server.state, { version: 4, dbBytes: serializeDodoLibrary(db) });
    db.close();
    await expect(run(server, [await put("new.epub", epub("New"))])).rejects.toThrow();
    expect(server.state.publishes).toBe(0);
  });

  test("ops that fail half way leave the library as it was", () => {
    const db = openDodoLibrary(null);
    const row = { id: "se-1", title: "Voyages" };
    expect(() => applyDodoOps(db, [{ type: "series.upsert", payload: row } as never, { type: "nonsense" } as never])).toThrow();
    expect(db.prepare("SELECT count(*) AS n FROM series").get()).toEqual({ n: 0 });
    db.close();
  });
});
