/**
 * @test-id DODO-INGEST-AUDIOBOOKS-001
 * @level unit (real recordings from packages/dodo-core/testing/fixtures/audio)
 * @req DODO-FMT-01[dodo]
 * @req DODO-FMT-08[dodo]
 * @req DODO-ADD-02[dodo]
 * @req DODO-ADD-05[dodo]
 * @why An audiobook picked on a computer, one M4B or a folder of MP3 files, is one book whose sound reads back whole,
 *   with its parts, length and chapters. One bad file refuses the whole audiobook, is named, and does not stop the
 *   other books. Runs against an in-memory server.
 * @covers packages/dodo-ingest/src/audiobooks.ts, packages/dodo-ingest/src/importer.ts
 */
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { audiobookHash } from "@space/dodo-core/audio";
import { openCover } from "@space/library-import/covers";
import { decryptMediaObject } from "@space/media-crypto";
import { storedFileNames } from "@space/shared/storedNames";
import jpeg from "jpeg-js";
import { audiobookFailure, groupPickedAudio, type PickedAudiobook } from "../src/audiobooks";
import { importDodoFiles } from "../src/importJobs";
import { openDodoLibrary, serializeDodoLibrary } from "../src/library";
import { createFakeServer, epub, picture } from "../testing/fakeImport";

const libraryKeyBase64 = randomBytes(32).toString("base64");
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const recording = (name: string) => fs.readFile(path.join(import.meta.dir, "../../dodo-core/testing/fixtures/audio", name));
/** `bytes` marked as Audible's, of the same length. */
const audible = (bytes: Buffer) => Buffer.from(bytes.toString("latin1").replaceAll("M4A ", "aax "), "latin1");

let root: string;
let folders = 0;
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "dodo-audiobooks-test-"));
});
afterAll(() => fs.rm(root, { recursive: true, force: true }));

/** A new folder with these files; returns their paths in the same order. */
const put = async (files: Record<string, Uint8Array>) => {
  const dir = path.join(root, String(folders++));
  const paths = Object.keys(files).map((name) => path.join(dir, name));
  for (const [index, bytes] of Object.values(files).entries()) {
    await fs.mkdir(path.dirname(paths[index]!), { recursive: true });
    await fs.writeFile(paths[index]!, bytes);
  }
  return { dir, paths };
};
const group = (files: string[], { named = [], pictures = [] }: { named?: string[]; pictures?: string[] } = {}) =>
  groupPickedAudio(files, { named: new Set(named), pictures });
const run = (server: ReturnType<typeof createFakeServer>, files: string[], audiobooks: PickedAudiobook[] = [], transport = server.transport) =>
  importDodoFiles(files, {
    token: "t",
    userId: "u1",
    libraryKeyBase64,
    clientType: "dodo-desktop",
    transport,
    describeInPage: () => Promise.reject(new Error("no PDF expected")),
    drawCover: () => Promise.reject(new Error("no drawing expected")),
    audiobooks,
  });
const stored = (server: ReturnType<typeof createFakeServer>) =>
  server.library().chunks.map(({ object_key }) => decryptMediaObject(server.objects.get(String(object_key))!, libraryKeyBase64));

describe("which picked files make an audiobook", () => {
  test("a folder is one book in the order it plays, its disc folders with it and the picture beside them", async () => {
    const [one, two] = [await recording("part-1.mp3"), await recording("part-2.mp3")];
    const { dir, paths } = await put({ "Moon/CD 2/a.mp3": two, "Moon/CD 1/b.mp3": one, "Moon/front.png": picture(), "Moon/Cover.JPG": picture() });
    expect(await group(paths.slice(0, 2), { pictures: paths.slice(2) })).toEqual([
      { files: [paths[1]!, paths[0]!], folder: "Moon", picture: paths[3]!, sources: [path.join(dir, "Moon/CD 1"), path.join(dir, "Moon/CD 2")] },
    ]);
  });

  test("files picked by themselves have no folder; an M4B is a book of its own; an unreadable file stays with its book", async () => {
    const { dir, paths } = await put({
      "x/1.mp3": await recording("part-1.mp3"),
      "x/2.mp3": new Uint8Array(20),
      "x/3.mp3": await recording("book.m4b"),
      "x/cover.jpg": picture(),
    });
    const [one, two, m4b, cover] = paths as [string, string, string, string];
    expect(await group([one, two, m4b], { named: [one, two, m4b], pictures: [cover] })).toEqual([{ files: [one, two], folder: null, picture: null, sources: [one, two] }]);
    expect(await group([one, two, m4b], { pictures: [cover] })).toEqual([{ files: [one, two], folder: "x", picture: cover, sources: [path.join(dir, "x")] }]);
  });

  test("a picture beside two audiobooks belongs to neither", async () => {
    const one = await recording("part-1.mp3");
    const other = Buffer.from(one.toString("latin1").replaceAll("the Moon", "the Mars"), "latin1");
    const { paths } = await put({ "x/1.mp3": one, "x/2.mp3": other, "x/cover.jpg": picture() });
    const books = await group(paths.slice(0, 2), { pictures: paths.slice(2) });
    expect(books.map((book) => [book.files.length, book.picture])).toEqual([
      [1, null],
      [1, null],
    ]);
  });
});

describe("importing audiobooks on a computer", () => {
  test("an M4B goes in with its narrator, length, chapters and cover", async () => {
    const server = createFakeServer();
    const bytes = await recording("book.m4b");
    const [file] = (await put({ "moon.m4b": bytes })).paths as [string];
    expect(await run(server, [file])).toMatchObject({ imported: [file], failed: [] });
    const { books, files, audiobooks } = server.library();
    expect(books).toMatchObject([{ title: "Around the Moon", kind: "book" }]);
    expect(files).toMatchObject([{ name: "moon.m4b", format: "m4b", size_bytes: bytes.length, sha256: sha256(bytes) }]);
    expect(audiobooks).toMatchObject([{ book_file_id: files[0]!.id, narrators: `["Ann Reader"]` }]);
    expect(JSON.parse(String(audiobooks[0]!.chapters))).toEqual([
      { title: "Preliminary", startMs: 0 },
      { title: "The First Half-hour", startMs: 1500 },
    ]);
    expect(sha256(Buffer.concat(stored(server)))).toBe(sha256(bytes));
    const cover = jpeg.decode(await openCover(server.objects.get(String(books[0]!.cover_object_key))!, libraryKeyBase64));
    expect([cover.width, cover.height]).toEqual([60, 90]);
  });

  test("a folder of MP3 files is one book: its files end to end, each from a piece of its own, and the folder's picture", async () => {
    const server = createFakeServer();
    const one = await recording("part-1.mp3");
    // Sound files end with whatever a program added: this one takes three pieces.
    const two = Buffer.concat([await recording("part-2.mp3"), randomBytes(2 * 1024 * 1024)]);
    const { paths } = await put({ "Moon/2.mp3": two, "Moon/1.mp3": one, "Moon/cover.jpg": picture() });
    const audiobooks = await group(paths.slice(0, 2), { pictures: paths.slice(2) });
    const key = paths[1]!;
    expect(await run(server, [key], audiobooks)).toMatchObject({ imported: [key], failed: [] });
    const library = server.library();
    const hash = audiobookHash([sha256(one), sha256(two)]);
    expect(library.books).toMatchObject([{ title: "Around the Moon" }]);
    expect(library.files).toMatchObject([{ name: "Moon", format: "mp3", size_bytes: one.length + two.length, sha256: hash }]);
    expect(JSON.parse(String(library.audiobooks[0]!.parts))).toMatchObject([
      { name: "1.mp3", sizeBytes: one.length },
      { name: "2.mp3", sizeBytes: two.length },
    ]);
    expect(library.chunks.map(({ plain_offset }) => plain_offset)).toEqual([0, one.length, one.length + 1024 * 1024, one.length + 2 * 1024 * 1024]);
    const names = storedFileNames({ libraryKey: Buffer.from(libraryKeyBase64, "base64"), appId: "dodo", fileHash: hash });
    expect(library.chunks.map(({ object_key }) => object_key)).toEqual([0, 1, 2, 3].map((idx) => `media/${names.placementId}/${names.piece("whole", idx)}`));
    expect(sha256(Buffer.concat(stored(server)))).toBe(sha256(Buffer.concat([one, two])));
    expect(library.books[0]!.cover_object_key).not.toBeNull();

    const objects = server.objects.size;
    expect(await run(server, [key], audiobooks)).toMatchObject({ skipped: [key] });
    expect(server.objects.size).toBe(objects);
  });

  test("one locked or broken file refuses its whole audiobook and is named; the other books go in", async () => {
    const server = createFakeServer();
    const one = await recording("part-1.mp3");
    const { dir, paths } = await put({
      "Locked/1.mp3": one,
      "Locked/2.mp3": audible(await recording("book.m4b")),
      "Broken/1.mp3": one,
      "Broken/2.mp3": new Uint8Array(500),
      "alone.aax": audible(await recording("book.m4b")),
      "good.epub": epub("Good"),
    });
    const audiobooks = await group(paths.slice(0, 4));
    const files = [...audiobooks.map((book) => book.files[0]!), paths[4]!, paths[5]!];
    const result = await run(server, files, audiobooks);
    expect(result.imported).toEqual([paths[5]!]);
    const failures = result.failed.map((failure) => audiobookFailure(failure, audiobooks));
    expect(failures).toHaveLength(3);
    expect(failures).toContainEqual({ file: paths[1]!, error: "locked_book: audible", sources: [path.join(dir, "Locked")] });
    expect(failures).toContainEqual({ file: paths[3]!, error: "not an audiobook file: it is no sound file", sources: [path.join(dir, "Broken")] });
    expect(failures).toContainEqual({ file: paths[4]!, error: "locked_book: audible" });
  });

  test("a file that changes while it is sent is not added", async () => {
    const server = createFakeServer();
    const { paths } = await put({ "Moon/1.mp3": await recording("part-1.mp3"), "Moon/2.mp3": await recording("part-2.mp3") });
    const audiobooks = await group(paths);
    let changes = 0;
    server.state.beforeUpload = () => fs.utimes(paths[1]!, 1, ++changes);
    const result = await run(server, [paths[0]!], audiobooks);
    expect(result.failed.map((failure) => audiobookFailure(failure, audiobooks))).toMatchObject([{ file: paths[1]!, error: "2.mp3 changed on disk during the import" }]);
    expect(server.library().books).toEqual([]);
  });
});

describe("importing the ebook and the audiobook of one book @req DODO-SYNC-01[dodo]", () => {
  const joinsIn = (server: ReturnType<typeof createFakeServer>) => {
    const books = server.library().books as { id: string; title: string; joined_to: string | null }[];
    return books.map(({ title, joined_to }) => [title, books.find(({ id }) => id === joined_to)?.title ?? null]);
  };
  const moon = async (title = "Around the Moon!") => (await put({ "moon.epub": epub(title), "moon.m4b": await recording("book.m4b") })).paths as [string, string];

  test("makes them one book, whichever comes first, in one import or two", async () => {
    const [text, sound] = await moon();
    for (const imports of [[[text, sound]], [[sound, text]], [[text], [sound]], [[sound], [text]]]) {
      const server = createFakeServer();
      for (const files of imports) expect((await run(server, files)).failed).toEqual([]);
      expect(joinsIn(server)).toHaveLength(2);
      expect(joinsIn(server)).toEqual(expect.arrayContaining([["Around the Moon!", null], ["Around the Moon", "Around the Moon!"]]));
    }
  });

  test("leaves another title apart, and does not join again what was separated", async () => {
    const server = createFakeServer();
    const [other, sound] = await moon("Around the Moon: Notes");
    await run(server, [other, sound]);
    expect(joinsIn(server).map(([, joinedTo]) => joinedTo)).toEqual([null, null]);
    const [text] = await moon();
    await run(server, [text]);
    expect(joinsIn(server)).toContainEqual(["Around the Moon", "Around the Moon!"]);

    const db = openDodoLibrary(server.state.dbBytes);
    db.exec("UPDATE books SET joined_to = NULL");
    Object.assign(server.state, { version: server.state.version + 1, dbBytes: serializeDodoLibrary(db) });
    db.close();
    await run(server, [text, sound]);
    expect(joinsIn(server).map(([, joinedTo]) => joinedTo)).toEqual([null, null, null]);
  });

  test("does not join what another device added and separated while this one imported", async () => {
    const [text, sound] = await moon();
    const device = createFakeServer();
    await run(device, [text, sound]);
    const db = openDodoLibrary(device.state.dbBytes);
    db.exec("UPDATE books SET joined_to = NULL");
    const theirs = serializeDodoLibrary(db);
    db.close();
    const server = createFakeServer();
    server.state.beforePublish = () => Object.assign(server.state, { version: 1, dbBytes: theirs });
    expect((await run(server, [text, sound])).failed).toEqual([]);
    expect(joinsIn(server).map(([, joinedTo]) => joinedTo)).toEqual([null, null]);
  });
});
