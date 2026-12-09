/**
 * @test-id PARROT-CORE-SHARED-SESSION-001
 * @level unit
 * @why Chris 2026-12-04: "If i was listening to some songs on my computer then pause and open my phone I want the
 *   resume button to pickup what was on my computer. Resume isn't device specific." The last session (queue, song,
 *   place, shuffle, repeat) is kept in the user's encrypted library per profile, and the newest one by `savedAt` is the
 *   one every device's "Jump back in" resumes. A slip resumes the phone's own older session, overwrites a newer one
 *   with an older one, shows one profile's session to another, or keeps a deleted profile's session in the library.
 * @covers packages/parrot-core/src/sharedSession.ts
 * @covers packages/parrot-core/src/profileScope.ts
 * @req PAR-HOME-01[parrot,parrot-web-player]
 * @req PAR-HOME-02[parrot,parrot-web-player]
 * @bugfix @regression-proof
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { createParrotOp, parrotLibraryMigrationStatements, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { viewingScopeFor } from "@space/shared/profileViewing";
import { parrotLibraryStatementsForOps } from "../src/librarySchema";
import {
  createHomePublisher,
  emptyHistory,
  homeJump,
  MAIN_VIEWING_SCOPE,
  newerSavedQueue,
  parrotOpStatements,
  planParrotHome,
  planParrotProfilePromotion,
  planParrotProfileWipe,
  readParrotLastSession,
  readParrotLastSessionNow,
  type ParrotLibraryQuery,
  type SavedQueue,
} from "../src";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-SHARED-SESSION-001] ${label}`, JSON.stringify(payload));

const KID = viewingScopeFor({ id: "kid", isMain: false });
let n = 0;
const ctx = (now: number) => ({ now, newId: () => `op-${++n}` });
// The session part of a Home save (the history has its own test, PARROT-CORE-SHARED-HISTORY-001).
const planSession = async (query: ParrotLibraryQuery, scope: typeof KID, saved: SavedQueue, c: ReturnType<typeof ctx>) =>
  (await planParrotHome(query, scope, { session: saved, history: null }, c))[0] ?? null;

const open = () => {
  const db = new Database(":memory:");
  for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
  return db;
};
const apply = (db: Database, ops: readonly (ParrotLibraryOp | null)[]) => {
  const real = ops.filter((op): op is ParrotLibraryOp => op !== null);
  const version = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (const sql of [...parrotLibraryStatementsForOps(version, real), ...parrotOpStatements(real)].map((s) => (typeof s === "string" ? { sql: s, params: [] } : s)))
    db.query(sql.sql).run(...((sql.params ?? []) as never[]));
};
const queryOf =
  (db: Database): ParrotLibraryQuery =>
  <Row,>(sql: string, params: readonly (string | number | null)[] = []) =>
    db.prepare(sql).all(...(params as never[])) as Row[];

const session = (songs: string[], position: number, positionMs: number, savedAt: number, extra: Partial<SavedQueue> = {}): SavedQueue => ({
  version: 1,
  songs,
  queued: songs.map((_, index) => index),
  position,
  shuffle: false,
  repeat: "off",
  positionMs,
  savedAt,
  ...extra,
});

const tracks = ["c1", "c2", "c3", "p1", "p2"].map((id, index) => ({ id, albumId: id.startsWith("c") ? "computer-album" : "phone-album", disc: 1, number: index + 1, title: `Song ${id}` }));

describe("PARROT-CORE-SHARED-SESSION-001 the last session follows the user across devices", () => {
  it("@req PAR-HOME-01 paused on the computer, the phone's Resume picks up the computer's song and place", async () => {
    const library = open();
    // The phone played its own queue yesterday.
    const phoneLocal = session(["p1", "p2"], 0, 30_000, 1_000);
    // The computer plays a shuffled queue with repeat on and pauses 1:18 into its second song, later.
    const computer = session(["c1", "c2", "c3"], 1, 78_000, 5_000, { shuffle: true, repeat: "all", queued: [2, 0, 1] });
    apply(library, [await planSession(queryOf(library), MAIN_VIEWING_SCOPE, computer, ctx(5_000))]);

    // The phone opens the same library.
    const synced = await readParrotLastSession(queryOf(library), MAIN_VIEWING_SCOPE);
    log("synced", synced);
    expect(synced).toEqual(computer);
    const merged = newerSavedQueue(phoneLocal, synced);
    const jump = homeJump({ jump: null }, merged, tracks, null);
    log("phone jump", jump);
    expect(jump?.kind).toBe("session");
    if (jump?.kind !== "session") return;
    expect(jump.track.id).toBe("c2");
    expect(jump.button).toEqual({ kind: "resume", trackId: "c2", positionMs: 78_000, live: false });
    expect(jump.restored?.queue.shuffle).toBe(true);
    expect(jump.restored?.queue.repeat).toBe("all");
    expect(jump.restored?.queue.queued.map((entry) => entry.track.id)).toEqual(["c3", "c1", "c2"]);
  });

  it("@req PAR-HOME-02 the newer session wins by savedAt; a tie keeps this device's", () => {
    const older = session(["p1"], 0, 1_000, 1_000);
    const newer = session(["c1"], 0, 2_000, 2_000);
    expect(newerSavedQueue(older, newer)).toBe(newer);
    expect(newerSavedQueue(newer, older)).toBe(newer);
    expect(newerSavedQueue(null, newer)).toBe(newer);
    expect(newerSavedQueue(older, null)).toBe(older);
    expect(newerSavedQueue(null, null)).toBeNull();
    const tie = session(["c2"], 0, 0, 1_000);
    expect(newerSavedQueue(older, tie)).toBe(older);
  });

  it("@req PAR-HOME-02 an older session never overwrites a newer one, and the same session is not saved again", async () => {
    const library = open();
    const newer = session(["c1", "c2"], 1, 10_000, 9_000);
    apply(library, [await planSession(queryOf(library), MAIN_VIEWING_SCOPE, newer, ctx(9_000))]);
    const older = session(["p1"], 0, 3_000, 4_000);
    expect(await planSession(queryOf(library), MAIN_VIEWING_SCOPE, older, ctx(9_500))).toBeNull();
    // Same songs and place, only a later savedAt: nothing to publish.
    expect(await planSession(queryOf(library), MAIN_VIEWING_SCOPE, { ...newer, savedAt: 9_800 }, ctx(9_800))).toBeNull();
    // A moved place is a change.
    const moved = await planSession(queryOf(library), MAIN_VIEWING_SCOPE, { ...newer, positionMs: 20_000, savedAt: 9_900 }, ctx(9_900));
    expect(moved?.type).toBe("setting.set");
    expect(await readParrotLastSession(queryOf(library), MAIN_VIEWING_SCOPE)).toEqual(newer);
  });

  it("@req ACCT-SQUAD-02 each profile has its own synced session; a deleted profile's goes with it, a promoted one's moves", async () => {
    const library = open();
    const mine = session(["c1"], 0, 5_000, 1_000);
    const kids = session(["p2"], 0, 7_000, 2_000);
    apply(library, [await planSession(queryOf(library), MAIN_VIEWING_SCOPE, mine, ctx(1_000))]);
    apply(library, [await planSession(queryOf(library), KID, kids, ctx(2_000))]);
    expect(await readParrotLastSession(queryOf(library), MAIN_VIEWING_SCOPE)).toEqual(mine);
    expect(await readParrotLastSession(queryOf(library), KID)).toEqual(kids);

    const promoted = open();
    apply(promoted, [await planSession(queryOf(promoted), MAIN_VIEWING_SCOPE, mine, ctx(1_000))]);
    apply(promoted, [await planSession(queryOf(promoted), KID, kids, ctx(2_000))]);
    const promote = await planParrotProfilePromotion(queryOf(promoted), "kid", ctx(3_000));
    log("promotion session ops", promote.filter((op) => op.type === "setting.set").map((op) => op.payload));
    apply(promoted, promote);
    expect(await readParrotLastSession(queryOf(promoted), MAIN_VIEWING_SCOPE)).toEqual(kids);
    expect(await readParrotLastSession(queryOf(promoted), KID)).toBeNull();

    const wipe = await planParrotProfileWipe(queryOf(library), "kid", ctx(3_000));
    apply(library, wipe);
    expect(await readParrotLastSession(queryOf(library), KID)).toBeNull();
    expect(await readParrotLastSession(queryOf(library), MAIN_VIEWING_SCOPE)).toEqual(mine);
  });

  it("@req PAR-HOME-02 a web page reads the synced session at once (no await)", async () => {
    const library = open();
    const computer = session(["c1", "c2"], 1, 61_000, 7_000);
    apply(library, [await planSession(queryOf(library), KID, computer, ctx(7_000))]);
    const all = <T,>(sql: string, params: unknown[]) => library.prepare(sql).all(...(params as never[])) as T[];
    expect(readParrotLastSessionNow(all, KID)).toEqual(computer);
    expect(readParrotLastSessionNow(all, MAIN_VIEWING_SCOPE)).toBeNull();
  });

  it("@req PAR-HOME-02 the session is published after a lasting pause or when the app goes away, never while playing", async () => {
    const due = new Map<number, () => void>();
    let handle = 0;
    const timers = { set: (run: () => void, _ms: number) => (due.set(++handle, run), handle), clear: (h: unknown) => void due.delete(h as number) };
    const fire = () => {
      const runs = [...due.values()];
      due.clear();
      for (const run of runs) run();
    };
    let current: SavedQueue | null = session(["c1", "c2"], 0, 10_000, 1_000);
    let synced: SavedQueue | null = null;
    const sent: { savedAt: number; why: string }[] = [];
    let fail = false;
    const publisher = createHomePublisher({
      current: () => current,
      synced: () => synced,
      history: () => emptyHistory(),
      syncedHistory: () => null,
      publish: async ({ session: saved }, why) => {
        if (fail) throw new Error("offline");
        if (saved) sent.push({ savedAt: saved.savedAt, why });
      },
      timers,
      log: (message, details) => log(message, details ?? {}),
    });
    const flushed = () => new Promise((resolve) => setTimeout(resolve, 0));

    publisher.playing(false);
    publisher.playing(true); // played again before the pause lasted: nothing is sent
    fire();
    expect(sent).toEqual([]);
    publisher.playing(false);
    fire();
    await flushed();
    expect(sent).toEqual([{ savedAt: 1_000, why: "paused" }]);

    publisher.flush("hidden"); // the same session again: not sent twice
    await flushed();
    expect(sent).toHaveLength(1);

    current = session(["c1", "c2"], 1, 3_000, 2_000);
    synced = session(["p1"], 0, 0, 2_500); // another device saved later: this one does not overwrite it
    publisher.flush("hidden");
    await flushed();
    expect(sent).toHaveLength(1);

    current = session(["c1", "c2"], 1, 9_000, 3_000);
    fail = true;
    publisher.flush("hidden");
    await flushed();
    fail = false;
    publisher.flush("quit"); // the failed save is tried again
    await flushed();
    expect(sent).toEqual([
      { savedAt: 1_000, why: "paused" },
      { savedAt: 3_000, why: "quit" },
    ]);

    publisher.playing(false);
    publisher.stop();
    expect(due.size).toBe(0);
    current = null;
    publisher.flush("hidden");
    await flushed();
    expect(sent).toHaveLength(2);
  });
});
