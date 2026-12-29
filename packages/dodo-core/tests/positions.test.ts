/**
 * @test-id DODO-CORE-POSITIONS-001
 * @level unit
 * @req DODO-READ-05[dodo]
 * @why A reader never loses their place: a save that is late, sent twice, or never answered does not move them back,
 *   and one that could not be sent goes out later. Going back on purpose works.
 * @covers packages/dodo-core/src/positions.ts
 */
import { describe, expect, test } from "bun:test";
import type { DodoLibraryOp, ReadingPositionRow } from "@space/dodo-library-db-definition";
import { createReadingPlaces, mergeReadingPosition, type EditPositions } from "../src/positions";

/** The account's library on the server. `publish` stands between a device and it. */
const startServer = () => {
  const positions = new Map<string, ReadingPositionRow>();
  const bookIds = new Set(["b1", "b2"]);
  const state = { positions, bookIds, saves: 0, online: true, answerLost: false };
  const edit: EditPositions = async (plan) => {
    await null;
    if (!state.online) throw new Error("offline");
    const ops = plan({ positions: [...positions.values()], bookIds });
    if (ops.length === 0) return;
    state.saves += 1;
    for (const op of ops as Extract<DodoLibraryOp, { type: "reading_position.set" }>[]) positions.set(`${op.payload.profileId}/${op.payload.bookId}`, op.payload);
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
  };
};

const page = (n: number) => ({ cfi: `page-${n}`, fraction: n / 100 });

describe("the places of one account on several devices", () => {
  test("a book closed on one device opens there on another, and going back on purpose is kept", async () => {
    const server = startServer();
    const desk = await startDevice(server, "desk");
    const phone = await startDevice(server, "phone");
    expect(desk.open()).toBeNull();
    desk.turnTo(40);
    await desk.close();
    expect(phone.open()).toEqual(page(40));
    phone.turnTo(10);
    await phone.close();
    expect(desk.open()).toEqual(page(10));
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
    expect(desk.open("b1", "ann")).toEqual(page(40));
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
    expect(phone.open()).toEqual(page(50));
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
    expect(second.open()).toEqual(page(30));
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
    server.bookIds.delete("b1");
    desk.drop("u1", "ben");
    desk.signedIn.userId = "u2";
    await desk.flush("another account");
    expect(server.positions.size).toBe(0);
    desk.signedIn.userId = "u1";
    await desk.flush("back");
    expect([...server.positions.keys()]).toEqual(["ann/b2"]);
    await desk.writes.idle();
    expect(JSON.parse(desk.kept.text!)).toEqual({ device: "desk", unsent: [] });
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
