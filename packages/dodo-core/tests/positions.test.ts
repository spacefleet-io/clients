/**
 * @test-id DODO-CORE-POSITIONS-001
 * @level unit
 * @req DODO-READ-05[dodo]
 * @req DODO-READ-06[dodo]
 * @req DODO-READ-07[dodo]
 * @req DODO-LIB-07[dodo]
 * @req DODO-LIB-02[dodo]
 * @req DODO-LIB-13[dodo]
 * @why A reader never loses their place: a save that is late, sent twice, or never answered does not move them back,
 *   and one that could not be sent goes out later. Going back on purpose works. A profile's look follows it too, and so
 *   do its bookmarks and highlights: none is lost, none comes back once removed. How it reads a series of comics follows it as well.
 * @covers packages/dodo-core/src/positions.ts packages/dodo-core/src/look.ts packages/dodo-core/src/comicView.ts packages/dodo-core/src/marks.ts
 */
import { describe, expect, test } from "bun:test";
import type { ReadingLookRow, ReadingMarkRow, ReadingPositionRow } from "@space/dodo-library-db-definition";
import { comicViewOf, type ComicViewRow } from "../src/comicView";
import { DEFAULT_READING_LOOK, readingLookOf, type ReadingLook } from "../src/look";
import { createReadingPlaces, mergeReadingPosition, type EditReadingRecords } from "../src/positions";

/** The account's library on the server. `publish` stands between a device and it. */
const startServer = () => {
  const positions = new Map<string, ReadingPositionRow>();
  const looks = new Map<string, ReadingLookRow>();
  const marks = new Map<string, ReadingMarkRow>();
  const views = new Map<string, ComicViewRow>();
  const books = new Map([["b1", "b1"], ["b2", "b2"]]);
  const shelves = new Map([["b1", { ownerId: "series", kind: "comic" as const }], ["b2", { ownerId: "b2", kind: "manga" as const }]]);
  const state = { positions, looks, marks, views, books, shelves, saves: 0, online: true, answerLost: false };
  const edit: EditReadingRecords = async (plan) => {
    await null;
    if (!state.online) throw new Error("offline");
    const ops = plan({ positions: [...positions.values()], looks: [...looks.values()], marks: [...marks.values()], views: [...views.values()], books, shelves });
    if (ops.length === 0) return;
    state.saves += 1;
    for (const op of ops) {
      if (op.type === "reading_position.set") positions.set(`${op.payload.profileId}/${op.payload.bookId}`, op.payload);
      if (op.type === "reading_look.set") looks.set(op.payload.profileId, op.payload);
      if (op.type === "comic_view.set") {
        const key = `${op.payload.profileId}/${op.payload.ownerId}/${op.payload.kind}`;
        views.set(key, { ...views.get(key), ...op.payload });
      }
      if (op.type === "reading_mark.set") marks.set(op.payload.id, op.payload);
      if (op.type === "reading_mark.delete") marks.delete(op.payload.id);
    }
    if (state.answerLost) throw new Error("timed out");
  };
  return Object.assign(state, { edit, at: (profile = "ann", book = "b1") => positions.get(`${profile}/${book}`) ?? null });
};
type Server = ReturnType<typeof startServer>;

const startDevice = async (server: Server, name: string, kept: { text: string | null } = { text: null }) => {
  const failures: string[] = [];
  const signedIn = { userId: "u1" as string | null };
  const places = createReadingPlaces({
    storage: { read: async () => kept.text, write: async (text) => void (kept.text = text) },
    userId: () => signedIn.userId,
    newDeviceId: () => name,
    now: () => 0,
    edit: server.edit,
    publishEveryMs: 60_000,
    log: () => {},
    fail: (line) => failures.push(line),
  });
  await places.load();
  return {
    ...places,
    kept,
    failures,
    signedIn,
    open: (bookId = "b1", profileId = "ann") => places.open({ profileId, bookId, fileId: `file-${bookId}`, stored: server.at(profileId, bookId) }),
    /** Page `n` of a book of 100. */
    turnTo: (n: number) => places.move({ cfi: `page-${n}`, fraction: n / 100 }),
    lookOf: (profileId = "ann") => places.look({ profileId, stored: server.looks.get(profileId) ?? null }),
    viewOf: (profileId = "ann", shelf: { ownerId: string; kind: ComicViewRow["kind"] } = SERIES) => places.view({ profileId, ...shelf, stored: [...server.views.values()] }),
    latestOf: (profileId = "ann") => places.latest({ profileId, books: server.books, positions: [...server.positions.values()] }),
    marksOf: (profileId = "ann", bookId = "b1") => places.marks({ profileId, bookId, stored: [...server.marks.values()] }),
  };
};

const SERIES = { ownerId: "series", kind: "comic" as const };
const page = (n: number) => ({ cfi: `page-${n}`, fraction: n / 100 });
const opened = (n: number) => ({ ...page(n), fileId: "file-b1" });

describe("how far a profile is in each book", () => {
  const readOn = async (device: Awaited<ReturnType<typeof startDevice>>, bookId: string, n: number, profileId = "ann") => {
    device.open(bookId, profileId);
    device.turnTo(n);
    await device.close();
  };

  test("counts what this device has not sent yet, and only the profile's own reading", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    await readOn(desk, "b1", 30);
    await readOn(desk, "b2", 100, "ben");
    expect(desk.latestOf()).toEqual([{ bookId: "b1", fraction: 0.3, savedAt: 0 }]);
    server.online = false;
    await readOn(desk, "b1", 100);
    await readOn(desk, "b2", 50);
    expect(desk.latestOf()).toEqual([{ bookId: "b1", fraction: 1, savedAt: 0 }, { bookId: "b2", fraction: 0.5, savedAt: 0 }]);
    desk.signedIn.userId = "u2";
    expect(desk.latestOf().map(({ fraction }) => fraction)).toEqual([0.3]);
  });

  test("keeps the place of another device that this one may not move back", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    desk.open("b1");
    desk.turnTo(10);
    await readOn(await startDevice(server, "phone"), "b1", 60);
    expect(desk.latestOf()).toEqual([{ bookId: "b1", fraction: 0.6, savedAt: 0 }]);
  });

  test("gives an unsent place of a joined audiobook to its ebook, and none to a book that left the library", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    server.online = false;
    await readOn(desk, "b2", 100);
    server.books.set("b2", "b1");
    expect(desk.latestOf()).toEqual([{ bookId: "b1", fraction: 1, savedAt: 0 }]);
    server.books.delete("b2");
    expect(desk.latestOf()).toEqual([]);
  });
});

describe("the places of one account on several devices", () => {
  test("an unsent place of an audiobook joined to its ebook elsewhere becomes the ebook's, and only moves it forward", async () => {
    for (const [ebook, sent] of [[70, 70], [20, 40]] as const) {
      const server = startServer();
      const phone = await startDevice(server, "phone");
      server.online = false;
      phone.open("b2");
      phone.turnTo(40);
      await phone.close();
      server.online = true;
      const desk = await startDevice(server, "desk");
      desk.open("b1");
      desk.turnTo(ebook);
      await desk.close();
      server.books.set("b2", "b1");
      await phone.flush("back");
      expect(server.at("ann", "b1")).toMatchObject({ fraction: sent / 100, ...(sent === 40 ? { fileId: "file-b2" } : {}) });
      expect(server.at("ann", "b2")).toBeNull();
      await phone.writes.idle();
      expect(JSON.parse(phone.kept.text!).unsent).toEqual([]);
    }
  });

  test("a recording that plays while it is joined goes on at the ebook's place", async () => {
    const server = startServer();
    const phone = await startDevice(server, "phone");
    phone.open("b2");
    phone.turnTo(10);
    server.books.set("b2", "b1");
    await phone.flush("hidden");
    phone.turnTo(30);
    await phone.close();
    expect(server.at("ann", "b1")).toMatchObject({ fraction: 0.3, fileId: "file-b2" });
    expect(server.at("ann", "b2")).toBeNull();
  });

  test("a book closed on one device opens there on another, and going back on purpose is kept", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    expect(desk.open()).toBeNull();
    desk.turnTo(40);
    await desk.close();
    expect(phone.open()).toEqual(opened(40));
    phone.turnTo(10);
    await phone.close();
    expect(desk.open()).toEqual(opened(10));
    expect(server.at()).toMatchObject({ seq: 2, device: "phone" });
  });

  test("each profile has its own place in the same book", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    desk.open("b1", "ann");
    desk.turnTo(40);
    await desk.close();
    expect(desk.open("b1", "ben")).toBeNull();
    desk.turnTo(5);
    await desk.close();
    expect(desk.open("b1", "ann")).toEqual(opened(40));
  });

  test("a save that comes late does not move the reader back, but one that is further does count", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    desk.open();
    phone.open();
    server.online = false;
    phone.turnTo(20);
    await phone.close();
    server.online = true;
    desk.turnTo(50);
    await desk.close();

    await phone.flush("online again");
    expect(server.at()).toMatchObject(page(50));
    expect(phone.kept.text).not.toContain("page-20");

    desk.open();
    phone.open();
    desk.turnTo(55);
    phone.turnTo(70);
    await desk.close();
    await phone.close();
    expect(server.at()).toMatchObject(page(70));
  });

  test("a device whose place lost only moves forward until the book is opened again", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    desk.open();
    phone.open();
    desk.turnTo(50);
    await desk.close();
    phone.turnTo(20);
    await phone.flush("hidden");
    phone.turnTo(21);
    await phone.flush("hidden");
    expect(server.at()).toMatchObject(page(50));
    phone.turnTo(51);
    await phone.close();
    expect(server.at()).toMatchObject(page(51));
  });

  test("an unsent place of an earlier opening gives way to one read further elsewhere", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    phone.open();
    phone.turnTo(20);
    server.online = false;
    await phone.close();
    server.online = true;
    desk.open();
    desk.turnTo(50);
    await desk.close();
    expect(phone.open()).toEqual(opened(50));
    phone.turnTo(45);
    await phone.close();
    expect(server.at()).toMatchObject(page(45));
  });
});

describe("a save that goes wrong", () => {
  test("stays on the disk, shows at the next opening and goes out from the next run", async () => {
    const server = startServer();
    const first = await startDevice(server, "desk");
    server.online = false;
    first.open();
    first.turnTo(30);
    await first.close();
    expect(first.failures).toHaveLength(1);
    await first.writes.idle();

    const second = await startDevice(server, "another id", first.kept);
    expect(second.open()).toEqual(opened(30));
    server.online = true;
    await second.flush("started");
    expect(server.at()).toMatchObject({ ...page(30), device: "desk" });
  });

  test("whose answer was lost is not a place of another device: going back still works", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    desk.open();
    desk.turnTo(30);
    server.answerLost = true;
    await desk.flush("hidden");
    server.answerLost = false;
    await desk.flush("shown");
    expect(server.saves).toBe(1);
    desk.turnTo(12);
    await desk.close();
    expect(server.at()).toMatchObject(page(12));
  });

  test("leaves the pages turned while it was under way for the next save, back or forward", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    desk.open();
    desk.turnTo(30);
    const [hold, reached] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const slow = await startDevice(
      { ...server, edit: (plan) => server.edit(plan).then(() => (reached.resolve(), hold.promise)) },
      "slow",
    );
    slow.open();
    slow.turnTo(30);
    const saving = slow.flush("hidden");
    await reached.promise;
    slow.turnTo(25);
    hold.resolve();
    await saving;
    expect(server.at()).toMatchObject(page(30));
    await slow.close();
    expect(server.at()).toMatchObject(page(25));
  });

  test("lets go of a deleted book and a deleted profile, and keeps another account's places for its next sign-in", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    server.online = false;
    for (const [book, profile] of [["b1", "ann"], ["b2", "ann"], ["b2", "ben"]] as const) {
      desk.open(book, profile);
      desk.turnTo(30);
      await desk.close();
    }
    server.online = true;
    server.books.delete("b1");
    desk.drop("u1", "ben");
    desk.signedIn.userId = "u2";
    await desk.flush("another account");
    expect(server.positions.size).toBe(0);
    desk.signedIn.userId = "u1";
    await desk.flush("back");
    expect([...server.positions.keys()]).toEqual(["ann/b2"]);
    await desk.writes.idle();
    expect(JSON.parse(desk.kept.text!)).toEqual({ device: "desk", unsent: [], looks: [], marks: [], views: [] });
  });

  test("a damaged file of kept places does not stop the reading", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk", { text: '{"device":"desk","unsent":[{}]}' });
    expect(desk.failures).toHaveLength(1);
    desk.open();
    desk.turnTo(3);
    await desk.close();
    expect(server.at()).toMatchObject(page(3));
  });
});

describe("the look a profile chose", () => {
  const dark: ReadingLook = { font: "serif", textSize: 130, lineSpacing: 1.6, margins: "wide", page: "dark" };

  test("shows on its other devices, and for no other profile", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    expect(desk.lookOf()).toEqual(DEFAULT_READING_LOOK);
    desk.setLook("ann", dark);
    await desk.flush("hidden");
    expect(phone.lookOf("ann")).toEqual(dark);
    expect(phone.lookOf("ben")).toEqual(DEFAULT_READING_LOOK);
  });

  test("offline, it lasts through a restart and goes out later", async () => {
    const server = startServer();
    const first = await startDevice(server, "desk");
    server.online = false;
    first.setLook("ann", dark);
    await first.flush("hidden");
    await first.writes.idle();
    const second = await startDevice(server, "desk", first.kept);
    expect(second.lookOf()).toEqual(dark);
    server.online = true;
    await second.flush("started");
    expect(server.looks.get("ann")).toEqual({ profileId: "ann", ...dark });
  });

  test("changed again while it was being sent, the later one goes out next", async () => {
    const server = startServer();
    const [hold, reached] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const slow = await startDevice(
      { ...server, edit: (plan) => server.edit(plan).then(() => (reached.resolve(), hold.promise)) },
      "slow",
    );
    slow.setLook("ann", dark);
    const saving = slow.flush("hidden");
    await reached.promise;
    slow.setLook("ann", { ...dark, page: "sepia" });
    hold.resolve();
    await saving;
    await slow.flush("hidden");
    expect(server.looks.get("ann")?.page).toBe("sepia");
  });

  test("of a deleted profile is not sent", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    desk.setLook("ann", dark);
    desk.drop("u1", "ann");
    await desk.flush("hidden");
    expect(server.looks.size).toBe(0);
  });

  test("written by a later version, only what this one knows is used", () => {
    expect(readingLookOf({ ...dark, font: "handwriting", textSize: 900, lineSpacing: 7 })).toEqual({
      ...dark,
      font: "book",
      textSize: 100,
      lineSpacing: null,
    });
  });
});

describe("how a profile reads a series of comics", () => {
  const ann = { profileId: "ann", ...SERIES };

  test("shows on its other devices, for no other profile, series or type", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    expect(desk.viewOf()).toEqual({});
    desk.setView(ann, { direction: "rtl" });
    expect(desk.viewOf()).toEqual({ direction: "rtl" });
    await desk.flush("hidden");
    expect(phone.viewOf()).toEqual({ direction: "rtl" });
    expect(phone.viewOf("ben")).toEqual({});
    expect(phone.viewOf("ann", { ownerId: "b2", kind: "manga" })).toEqual({});
    expect(phone.viewOf("ann", { ...SERIES, kind: "manga" })).toEqual({});
  });

  test("offline, it lasts through a restart, and what is chosen next is added to it", async () => {
    const server = startServer();
    const first = await startDevice(server, "phone");
    server.online = false;
    first.setView(ann, { direction: "rtl" });
    first.setView(ann, { layout: "spread" });
    await first.flush("hidden");
    await first.writes.idle();
    const second = await startDevice(server, "phone", first.kept);
    expect(second.viewOf()).toEqual({ direction: "rtl", layout: "spread" });
    server.online = true;
    await second.flush("started");
    expect([...server.views.values()]).toEqual([{ ...ann, direction: "rtl", layout: "spread" }]);
    await second.writes.idle();
    expect(JSON.parse(second.kept.text!).views).toEqual([]);
  });

  test("a device that changes one thing leaves what another device chose for the rest", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    phone.setView(ann, { direction: "rtl" });
    desk.setView(ann, { layout: "spread" });
    await desk.flush("hidden");
    expect(phone.viewOf()).toEqual({ direction: "rtl", layout: "spread" });
    await phone.flush("hidden");
    expect(desk.viewOf()).toEqual({ direction: "rtl", layout: "spread" });
    const saves = server.saves;
    desk.setView(ann, { direction: "rtl" });
    await desk.flush("hidden");
    expect(server.saves).toBe(saves);
  });

  test("changed again while it was being sent, the later one goes out next", async () => {
    const server = startServer();
    const [hold, reached] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const slow = await startDevice({ ...server, edit: (plan) => server.edit(plan).then(() => (reached.resolve(), hold.promise)) }, "slow");
    slow.setView(ann, { direction: "rtl" });
    const saving = slow.flush("hidden");
    await reached.promise;
    slow.setView(ann, { direction: "ltr" });
    hold.resolve();
    await saving;
    await slow.flush("hidden");
    expect([...server.views.values()]).toEqual([{ ...ann, direction: "ltr" }]);
  });

  test("of a deleted profile, or of a series that is gone, is not sent", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    desk.setView({ profileId: "ben", ...SERIES }, { direction: "rtl" });
    desk.drop("u1", "ben");
    desk.setView({ ...ann, ownerId: "gone" }, { direction: "rtl" });
    await desk.flush("hidden");
    expect(server.views.size).toBe(0);
    await desk.writes.idle();
    expect(JSON.parse(desk.kept.text!).views).toEqual([]);
  });

  test("written by a later version, only what this one knows is used", () => {
    expect(comicViewOf({ direction: "up", layout: "spread", zoom: 2 })).toEqual({ layout: "spread" });
    expect([comicViewOf(null), comicViewOf({ direction: null, layout: null })]).toEqual([{}, {}]);
  });
});

describe("the bookmarks and highlights of a profile", () => {
  const mark = (id: string, more: Partial<ReadingMarkRow> = {}): ReadingMarkRow => ({
    id, profileId: "ann", bookId: "b1", fileId: "file-b1", kind: "highlight", cfi: `at-${id}`, fraction: 0.5, text: id, chapter: null, colour: "yellow", createdAt: 1, ...more,
  });

  test("show on its other devices, for no other profile and in no other book", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    desk.changeMark(mark("m1"), "new");
    expect(desk.marksOf()).toEqual([mark("m1")]);
    await desk.flush("hidden");
    expect(phone.marksOf()).toEqual([mark("m1")]);
    expect([phone.marksOf("ben"), phone.marksOf("ann", "b2")]).toEqual([[], []]);
  });

  test("made, recoloured and removed offline, they last through a restart and go out later", async () => {
    const server = startServer();
    const first = await startDevice(server, "desk");
    for (const id of ["m1", "m2"]) first.changeMark(mark(id), "new");
    await first.flush("hidden");
    server.online = false;
    first.changeMark(mark("m1", { colour: "blue" }), "changed");
    first.changeMark(mark("m2"), "removed");
    first.changeMark(mark("m3"), "new");
    first.changeMark(mark("m3", { colour: "pink" }), "changed");
    first.changeMark(mark("m4"), "new");
    first.changeMark(mark("m4"), "removed");
    await first.flush("hidden");
    await first.writes.idle();
    const second = await startDevice(server, "another id", first.kept);
    const expected = [mark("m1", { colour: "blue" }), mark("m3", { colour: "pink" })];
    expect(second.marksOf()).toEqual(expected);
    server.online = true;
    await second.flush("started");
    expect([...server.marks.values()]).toEqual(expected);
  });

  test("removed on one device, do not come back from another that changed their colour meanwhile", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    desk.changeMark(mark("m1"), "new");
    await desk.flush("hidden");
    phone.changeMark(mark("m1", { colour: "green" }), "changed");
    desk.changeMark(mark("m1"), "removed");
    await desk.flush("hidden");
    expect(phone.marksOf()).toEqual([]);
    await phone.flush("hidden");
    expect(server.marks.size).toBe(0);
  });

  test("of a deleted book or profile are not sent", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    desk.changeMark(mark("m1"), "new");
    desk.changeMark(mark("m2", { profileId: "ben", bookId: "b2" }), "new");
    server.books.delete("b1");
    desk.drop("u1", "ben");
    await desk.flush("hidden");
    expect(server.marks.size).toBe(0);
    await desk.writes.idle();
    expect(JSON.parse(desk.kept.text!).marks).toEqual([]);
  });
});

test("asking twice sends once, and a quit sees the save as pending at once", async () => {
  const server = startServer();
  const desk = await startDevice(server, "desk");
  await desk.writes.idle();
  desk.open();
  desk.turnTo(8);
  const both = [desk.flush("hidden"), desk.close()];
  expect(desk.writes.pending()).toBeGreaterThan(0);
  await desk.writes.idle();
  await Promise.all(both);
  expect(server.saves).toBe(1);
  expect(desk.writes.pending()).toBe(0);
});

test("the same exact spot in another file of the book counts as another place", () => {
  const stored: ReadingPositionRow = { profileId: "p", bookId: "b", fileId: "old", ...page(10), seq: 3, device: "a", savedAt: 0 };
  const { seq: _, ...place } = stored;
  expect(mergeReadingPosition(stored, { ...place, base: 0 })).toBe(stored);
  expect(mergeReadingPosition(stored, { ...place, fileId: "new", base: 3 })).toMatchObject({ fileId: "new", seq: 4 });
});
