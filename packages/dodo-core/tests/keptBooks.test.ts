/**
 * @test-id DODO-CORE-KEPT-001
 * @level unit
 * @req DODO-OFFL-02[dodo]
 * @req DODO-OFFL-03[dodo]
 * @req DODO-OFFL-04[dodo]
 * @why An opened book stays on the device while a profile still holds it: 30 days after it was last open, or until it is
 *   finished. A book is listed only once all its pieces are here, a piece two books share outlives the first of them,
 *   and leftovers, a damaged list and an account that signed out leave nothing behind. The app hears which books are
 *   here each time one comes or goes, and only then: that is what it keeps in colour offline. A book saved by hand stays
 *   until it is removed by hand or leaves the library, and one still to download is remembered through a restart.
 * @covers packages/dodo-core/src/keptBooks.ts
 */
import { beforeEach, expect, test } from "bun:test";
import { createKeptBooks, keepOf } from "../src/keptBooks";

const DAY = 24 * 60 * 60_000;

let disk: Map<string, Uint8Array>;
let text: string | null;
let now: number;
let full: boolean;

beforeEach(() => {
  disk = new Map();
  text = null;
  now = 100 * DAY;
  full = false;
});

/** One run of the app on the same disk. */
const start = async () => {
  const kept = createKeptBooks({
    list: { read: async () => text, write: async (next) => void (text = next) },
    pieces: {
      read: async (key) => disk.get(key) ?? null,
      write: async (key, sealed) => {
        if (full) throw new Error("ENOSPC");
        disk.set(key, sealed);
      },
      remove: async (keys) => keys.forEach((key) => disk.delete(key)),
      sweep: async (keys) => {
        for (const key of [...disk.keys()]) if (!keys.has(key)) disk.delete(key);
      },
    },
    now: () => now,
    log: () => {},
    fail: () => {},
  });
  await kept.load();
  const openBook = async (bookId: string, profileId: string | null, keys: string[], fileId = `${bookId}-file`) => {
    const keeping = kept.begin({ fileId, chunks: keys.map((objectKey) => ({ objectKey })) });
    for (const key of keys) if (!(await keeping.read(key))) await keeping.write(key, new Uint8Array(3));
    keeping.done(bookId, profileId);
    keeping.end();
    await kept.writes.idle();
  };
  /** The download of a book saved by hand, which no profile has open. */
  const fetchSaved = (bookId: string, keys: string[], fileId?: string) => openBook(bookId, null, keys, fileId);
  const closeBook = async (bookId: string, profileId: string, finished: boolean) => {
    kept.closed(bookId, profileId, finished);
    await kept.writes.idle();
  };
  return { ...kept, openBook, closeBook, fetchSaved };
};

const here = () => [...disk.keys()].sort();
const sameFiles = async (bookId: string) => `${bookId}-file`;
const NOTHING = { books: [], waiting: [] };

test("a book stays through a restart, until 30 days after it was last open", async () => {
  const first = await start();
  await first.openBook("moon", "ana", ["a", "b"]);
  now += 10 * DAY;
  await first.closeBook("moon", "ana", false);

  const second = await start();
  now += 30 * DAY;
  await second.tidy(sameFiles);
  expect(here()).toEqual(["a", "b"]);
  now += 1;
  await second.tidy(sameFiles);
  expect(here()).toEqual([]);
  expect(JSON.parse(text!)).toEqual(NOTHING);
});

test("a finished book leaves once no other profile holds it", async () => {
  const kept = await start();
  await kept.openBook("moon", "ana", ["a"]);
  await kept.openBook("moon", "ben", ["a"]);
  await kept.openBook("earth", "ana", ["c"]);
  await kept.closeBook("moon", "ana", true);
  expect(here()).toEqual(["a", "c"]);
  await kept.closeBook("moon", "ben", true);
  expect(here()).toEqual(["c"]);
  kept.dropProfile("ana");
  await kept.writes.idle();
  expect(here()).toEqual([]);
});

test("a piece two books share, or one being opened needs, is not removed with the other book", async () => {
  const kept = await start();
  await kept.openBook("moon", "ana", ["a", "shared"]);
  await kept.openBook("copy", "ana", ["b", "shared"]);
  await kept.closeBook("moon", "ana", true);
  expect(here()).toEqual(["b", "shared"]);
  const opening = kept.begin({ fileId: "third", chunks: [{ objectKey: "b" }] });
  await kept.closeBook("copy", "ana", true);
  expect(here()).toEqual(["b"]);
  opening.end();
});

test("a book the library dropped or gave another file is removed; a library that cannot answer removes nothing", async () => {
  const kept = await start();
  await kept.openBook("moon", "ana", ["a"]);
  await kept.openBook("earth", "ana", ["b"]);
  await kept.tidy(() => Promise.reject(new Error("closed")));
  expect(here()).toEqual(["a", "b"]);
  await kept.tidy(async (id) => (id === "moon" ? "another-file" : `${id}-file`));
  expect(here()).toEqual(["b"]);
  await kept.tidy(async () => null);
  expect(here()).toEqual([]);
});

test("an opening cut short and a damaged list leave nothing after the next start", async () => {
  const kept = await start();
  const cut = kept.begin({ fileId: "f", chunks: [{ objectKey: "a" }, { objectKey: "b" }] });
  await cut.write("a", new Uint8Array(3));
  expect(here()).toEqual(["a"]);
  const second = await start();
  expect(here()).toEqual([]);
  await second.openBook("moon", "ana", ["a"]);
  text = "{not json";
  await start();
  expect(here()).toEqual([]);
});

test("the app hears of a book that comes or goes, not of one opened or closed again", async () => {
  await (await start()).openBook("moon", "ana", ["a"]);
  const kept = await start();
  const ids = () => kept.view().books.map(({ bookId }) => bookId);
  expect(ids()).toEqual(["moon"]);
  const heard: string[][] = [];
  kept.watch(() => heard.push(ids()));
  const before = kept.view();
  await kept.openBook("moon", "ben", ["a"]);
  await kept.closeBook("moon", "ana", true);
  expect(heard).toEqual([]);
  expect(kept.view()).toBe(before);
  await kept.openBook("earth", "ben", ["b"]);
  await kept.closeBook("moon", "ben", true);
  await kept.clear();
  expect(heard).toEqual([["moon", "earth"], ["earth"], []]);
});

test("a book whose pieces do not all fit is not kept", async () => {
  const kept = await start();
  const opening = kept.begin({ fileId: "f", chunks: [{ objectKey: "a" }, { objectKey: "b" }] });
  await opening.write("a", new Uint8Array(3));
  full = true;
  await opening.write("b", new Uint8Array(3));
  opening.done("moon", "ana");
  opening.end();
  await kept.writes.idle();
  expect(here()).toEqual([]);
  expect(kept.view()).toEqual(NOTHING);
});

test("a book saved by hand stays after it is finished, left closed or its reader deleted, until it is removed by hand", async () => {
  const kept = await start();
  await kept.save(["moon"]);
  expect(kept.view()).toEqual({ books: [], waiting: ["moon"] });
  await kept.fetchSaved("moon", ["a"]);
  expect(kept.view()).toEqual({ books: [{ bookId: "moon", bytes: 3, saved: true }], waiting: [] });
  await kept.openBook("moon", "ana", ["a"]);
  await kept.closeBook("moon", "ana", true);
  await kept.openBook("moon", "ben", ["a"]);
  kept.dropProfile("ben");
  now += 31 * DAY;
  await kept.tidy(sameFiles);
  expect(here()).toEqual(["a"]);
  await kept.remove(["moon"]);
  expect(here()).toEqual([]);
  expect(JSON.parse(text!)).toEqual(NOTHING);
});

test("saving a book already here downloads nothing, and removing it takes it from its readers too", async () => {
  const kept = await start();
  await kept.openBook("moon", "ana", ["a"]);
  await kept.save(["moon", "earth", "earth"]);
  expect(kept.view()).toEqual({ books: [{ bookId: "moon", bytes: 3, saved: true }], waiting: ["earth"] });
  await kept.remove(["moon"]);
  expect(kept.view()).toEqual({ books: [], waiting: ["earth"] });
  expect(here()).toEqual([]);
});

test("a book still to download is remembered through a restart, and opening it counts as the download", async () => {
  await (await start()).save(["moon"]);
  const kept = await start();
  expect(kept.view().waiting).toEqual(["moon"]);
  await kept.openBook("moon", "ana", ["a"]);
  await kept.closeBook("moon", "ana", true);
  expect(kept.view()).toEqual({ books: [{ bookId: "moon", bytes: 3, saved: true }], waiting: [] });
});

test("a book removed while it downloads leaves nothing, finished or dropped", async () => {
  const kept = await start();
  await kept.save(["moon", "earth"]);
  const whole = kept.begin({ fileId: "f", chunks: [{ objectKey: "a" }] });
  const half = kept.begin({ fileId: "g", chunks: [{ objectKey: "b" }, { objectKey: "c" }] });
  await whole.write("a", new Uint8Array(3));
  await half.write("b", new Uint8Array(3));
  await kept.remove(["moon", "earth"]);
  whole.done("moon", null);
  whole.end();
  half.drop();
  half.end();
  await kept.writes.idle();
  expect(here()).toEqual([]);
  expect(kept.view()).toEqual(NOTHING);
});

test("a saved book whose file was replaced is downloaded again, and one that left the library is forgotten", async () => {
  const kept = await start();
  await kept.save(["moon", "earth", "mars"]);
  await kept.fetchSaved("moon", ["a"]);
  await kept.fetchSaved("earth", ["b"]);
  await kept.tidy(() => Promise.reject(new Error("closed")));
  expect(kept.view().waiting).toEqual(["mars"]);
  await kept.tidy(async (id) => (id === "moon" ? "another-file" : null));
  expect(kept.view()).toEqual({ books: [], waiting: ["moon"] });
  expect(here()).toEqual([]);
});

test("a saved book that does not fit still waits", async () => {
  const kept = await start();
  await kept.save(["moon"]);
  full = true;
  const saving = kept.begin({ fileId: "f", chunks: [{ objectKey: "a" }] });
  await saving.write("a", new Uint8Array(3));
  saving.done("moon", null);
  saving.end();
  await kept.writes.idle();
  expect(kept.view()).toEqual({ books: [], waiting: ["moon"] });
});

test("a series is saved once every book of it is, and offers itself again for a new volume", () => {
  const opened = { bookId: "one", bytes: 10, saved: false };
  const one = { ...opened, saved: true };
  const two = { bookId: "two", bytes: 5, saved: true };
  const other = { bookId: "other", bytes: 100, saved: true };
  expect(keepOf({ books: [opened, other], waiting: [] }, ["one"])).toMatchObject({ state: "off", bytes: 0 });
  expect(keepOf({ books: [one, other], waiting: ["two"] }, ["one", "two"])).toMatchObject({ state: "downloading", done: 1, total: 2 });
  expect(keepOf({ books: [one, two, other], waiting: ["elsewhere"] }, ["one", "two"])).toEqual({ state: "kept", done: 2, total: 2, bytes: 15 });
  expect(keepOf({ books: [one, two], waiting: [] }, ["one", "two", "three"]).state).toBe("off");
});

test("a book still opening when the account leaves is not kept for the next one", async () => {
  const kept = await start();
  await kept.openBook("moon", "ana", ["a"]);
  const opening = kept.begin({ fileId: "f", chunks: [{ objectKey: "b" }] });
  await kept.clear();
  await opening.write("b", new Uint8Array(3));
  opening.done("earth", "ana");
  opening.end();
  await kept.writes.idle();
  expect(here()).toEqual([]);
  expect(JSON.parse(text!)).toEqual(NOTHING);
});
