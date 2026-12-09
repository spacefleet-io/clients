/**
 * @test-id PARROT-CORE-SHARED-HISTORY-001
 * @level unit
 * @why Chris 2026-12-08: "the app shows this as recently played — that's what I recently played on this specific
 *   computer where I've just installed Parrot, but the content of the sections should be account wide, not client
 *   specific." Home's "Jump back in", "Recently played" and "Your artists" come from the profile's listening history,
 *   which is now kept in the user's encrypted library and merged with each device's own. A slip shows only this
 *   device's plays, lets an older device's copy hide a newer play, double-counts artist plays, publishes at every song,
 *   shows one profile's history to another, or keeps a deleted profile's history in the library.
 * @covers packages/parrot-core/src/history.ts
 * @covers packages/parrot-core/src/sharedSession.ts
 * @covers packages/parrot-core/src/profileScope.ts
 * @req PAR-HOME-01[parrot,parrot-web-player]
 * @req PAR-HOME-02[parrot,parrot-web-player]
 * @bugfix @regression-proof
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { parrotLibraryMigrationStatements, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { viewingScopeFor } from "@space/shared/profileViewing";
import { parrotLibraryStatementsForOps } from "../src/librarySchema";
import {
  createHomePublisher,
  emptyHistory,
  HISTORY_ALBUM_LIMIT,
  homeView,
  listeningHistoryOp,
  MAIN_VIEWING_SCOPE,
  mergeHistories,
  parrotOpStatements,
  planParrotHome,
  planParrotProfilePromotion,
  planParrotProfileWipe,
  readParrotListeningHistory,
  readParrotListeningHistoryNow,
  recordPlay,
  sameHistory,
  type ListeningHistory,
  type ParrotHome,
  type ParrotLibraryQuery,
  type SavedQueue,
} from "../src";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-SHARED-HISTORY-001] ${label}`, JSON.stringify(payload));

const KID = viewingScopeFor({ id: "kid", isMain: false });
let n = 0;
const ctx = (now: number) => ({ now, newId: () => `op-${++n}` });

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

const song = (id: string, albumId: string, artistId: string) => ({ id, albumId, artistId });
const played = (...plays: [string, string, string, number][]): ListeningHistory =>
  plays.reduce((history, [id, albumId, artistId, at]) => recordPlay(history, song(id, albumId, artistId), at), emptyHistory());

const ALBUMS = ["alb-new-pc", "alb-old", "alb-phone", "alb-seekers"].map((id) => ({ id }));
const ARTISTS = [
  { id: "art-a", name: "A" },
  { id: "art-b", name: "B" },
  { id: "art-seekers", name: "The Seekers" },
];
const TRACKS = [{ id: "t-phone" }, { id: "t-seekers" }, { id: "t-old" }];

const session = (savedAt: number): SavedQueue => ({
  version: 1,
  songs: ["t-phone"],
  queued: [0],
  position: 0,
  positionMs: 1_000,
  shuffle: false,
  repeat: "off",
  savedAt,
});

describe("the listening history is the account's, on every device (PAR-HOME-02)", () => {
  it("@req PAR-HOME-01 what the phone played shows in Recently played, Jump back in and Your artists on a newly installed computer", async () => {
    const library = open();
    // The phone played The Seekers, then something older; the account's library gets it on a pause.
    const phone = played(["t-old", "alb-old", "art-a", 100], ["t-seekers", "alb-seekers", "art-seekers", 200], ["t-phone", "alb-phone", "art-seekers", 300]);
    apply(library, await planParrotHome(queryOf(library), MAIN_VIEWING_SCOPE, { session: null, history: phone }, ctx(300)));
    const synced = await readParrotListeningHistory(queryOf(library), MAIN_VIEWING_SCOPE);
    log("synced history", synced);
    expect(synced?.albums.map((entry) => entry.albumId)).toEqual(["alb-phone", "alb-seekers", "alb-old"]);

    // The new computer has played nothing yet: Home shows the phone's plays, not the library's albums.
    const computer = emptyHistory();
    const home = homeView(mergeHistories(computer, synced), ALBUMS, ARTISTS, TRACKS);
    log("computer home", { jump: home.jump?.album.id, played: home.played, albums: home.albums.map((a) => a.id), artists: home.artists.map((a) => a.id) });
    expect(home.played).toBe(true);
    expect(home.jump?.album.id).toBe("alb-phone");
    expect(home.jumpTrack?.id).toBe("t-phone");
    expect(home.albums.map((album) => album.id)).toEqual(["alb-phone", "alb-seekers", "alb-old"]);
    expect(home.artists[0]?.id).toBe("art-seekers");

    // The computer then plays one album: it goes first, the phone's plays follow.
    const later = recordPlay(computer, song("t-new", "alb-new-pc", "art-b"), 400);
    expect(homeView(mergeHistories(later, synced), ALBUMS, ARTISTS, TRACKS).albums.map((album) => album.id)).toEqual(["alb-new-pc", "alb-phone", "alb-seekers", "alb-old"]);
  });

  it("@req PAR-HOME-02 merging keeps each album's newest play, caps the list and never double-counts artists", () => {
    const local = played(["t1", "alb-1", "art-a", 10], ["t2", "alb-2", "art-a", 50]);
    const synced = played(["t3", "alb-1", "art-a", 40], ["t4", "alb-3", "art-b", 30]);
    const merged = mergeHistories(local, synced);
    log("merged", merged);
    expect(merged.albums.map((entry) => [entry.albumId, entry.trackId, entry.playedAt])).toEqual([
      ["alb-2", "t2", 50],
      ["alb-1", "t3", 40],
      ["alb-3", "t4", 30],
    ]);
    // A device that already merged the synced counts must not add them twice: the larger count per artist stays.
    expect(merged.artistPlays).toEqual({ "art-a": 2, "art-b": 1 });
    expect(mergeHistories(merged, synced)).toEqual(merged);
    expect(sameHistory(mergeHistories(merged, synced), merged)).toBe(true);
    expect(mergeHistories(local, null)).toBe(local);

    let many = emptyHistory();
    for (let i = 0; i < HISTORY_ALBUM_LIMIT; i += 1) many = recordPlay(many, song(`a${i}`, `a-${i}`, "art-a"), 1_000 + i);
    let other = emptyHistory();
    for (let i = 0; i < HISTORY_ALBUM_LIMIT; i += 1) other = recordPlay(other, song(`b${i}`, `b-${i}`, "art-b"), i);
    const capped = mergeHistories(other, many);
    expect(capped.albums).toHaveLength(HISTORY_ALBUM_LIMIT);
    expect(capped.albums.every((entry) => entry.albumId.startsWith("a-"))).toBe(true);
  });

  it("@req PAR-HOME-02 a device's copy adds to the library's without dropping another device's newer plays", async () => {
    const library = open();
    const phone = played(["t1", "alb-phone", "art-a", 500]);
    const computer = played(["t2", "alb-pc", "art-b", 300]);
    apply(library, await planParrotHome(queryOf(library), MAIN_VIEWING_SCOPE, { session: null, history: phone }, ctx(500)));
    apply(library, await planParrotHome(queryOf(library), MAIN_VIEWING_SCOPE, { session: null, history: computer }, ctx(600)));
    const stored = await readParrotListeningHistory(queryOf(library), MAIN_VIEWING_SCOPE);
    log("after two devices", stored);
    expect(stored?.albums.map((entry) => entry.albumId)).toEqual(["alb-phone", "alb-pc"]);
    // Publishing a copy that adds nothing saves nothing.
    expect(listeningHistoryOp(stored, MAIN_VIEWING_SCOPE, computer, ctx(700))).toBeNull();
    expect(await planParrotHome(queryOf(library), MAIN_VIEWING_SCOPE, { session: null, history: phone }, ctx(700))).toEqual([]);
    // The session and the history go in one save.
    const both = await planParrotHome(queryOf(library), MAIN_VIEWING_SCOPE, { session: session(800), history: played(["t3", "alb-3", "art-a", 800]) }, ctx(800));
    expect(both.map((op) => (op.payload as { key: string }).key)).toEqual(["last_session", "listening_history"]);
  });

  it("@req ACCT-SQUAD-02 each profile has its own synced history; a deleted profile's goes with it, a promoted one's moves", async () => {
    const mine = played(["t1", "alb-1", "art-a", 1_000]);
    const kids = played(["t2", "alb-2", "art-b", 2_000]);
    const fill = async (db: Database) => {
      apply(db, await planParrotHome(queryOf(db), MAIN_VIEWING_SCOPE, { session: null, history: mine }, ctx(1_000)));
      apply(db, await planParrotHome(queryOf(db), KID, { session: null, history: kids }, ctx(2_000)));
    };
    const library = open();
    await fill(library);
    expect(await readParrotListeningHistory(queryOf(library), MAIN_VIEWING_SCOPE)).toEqual(mine);
    expect(await readParrotListeningHistory(queryOf(library), KID)).toEqual(kids);
    const all = <T,>(sql: string, params: unknown[]) => library.prepare(sql).all(...(params as never[])) as T[];
    expect(readParrotListeningHistoryNow(all, KID)).toEqual(kids);

    const promoted = open();
    await fill(promoted);
    const promote = await planParrotProfilePromotion(queryOf(promoted), "kid", ctx(3_000));
    log("promotion setting ops", promote.filter((op) => op.type === "setting.set").map((op) => op.payload));
    apply(promoted, promote);
    expect(await readParrotListeningHistory(queryOf(promoted), MAIN_VIEWING_SCOPE)).toEqual(kids);
    expect(await readParrotListeningHistory(queryOf(promoted), KID)).toBeNull();

    apply(library, await planParrotProfileWipe(queryOf(library), "kid", ctx(3_000)));
    expect(await readParrotListeningHistory(queryOf(library), KID)).toBeNull();
    expect(await readParrotListeningHistory(queryOf(library), MAIN_VIEWING_SCOPE)).toEqual(mine);
  });

  it("@req PAR-HOME-02 the history is published on a lasting pause even when the session is not newer, and only once", async () => {
    const due = new Map<number, () => void>();
    let handle = 0;
    const timers = { set: (run: () => void, _ms: number) => (due.set(++handle, run), handle), clear: (h: unknown) => void due.delete(h as number) };
    const fire = () => {
      const runs = [...due.values()];
      due.clear();
      for (const run of runs) run();
    };
    let history = played(["t1", "alb-1", "art-a", 1_000]);
    let synced: ListeningHistory | null = null;
    const syncedSession = session(5_000); // another device paused later: the session is not sent
    const sent: { home: ParrotHome; why: string }[] = [];
    const publisher = createHomePublisher({
      current: () => session(1_000),
      synced: () => syncedSession,
      history: () => history,
      syncedHistory: () => synced,
      publish: async (home, why) => {
        sent.push({ home, why });
      },
      timers,
      log: (message, details) => log(message, details ?? {}),
    });
    const flushed = () => new Promise((resolve) => setTimeout(resolve, 0));

    publisher.playing(false);
    fire();
    await flushed();
    expect(sent.map(({ home, why }) => ({ session: home.session, albums: home.history?.albums.map((entry) => entry.albumId), why }))).toEqual([
      { session: null, albums: ["alb-1"], why: "paused" },
    ]);

    publisher.flush("hidden"); // nothing new: not sent twice
    await flushed();
    expect(sent).toHaveLength(1);

    synced = mergeHistories(history, played(["t9", "alb-9", "art-b", 1_500])); // the library already holds it all
    history = recordPlay(history, song("t9", "alb-9", "art-b"), 1_500);
    history = { ...history, artistPlays: synced.artistPlays };
    publisher.flush("hidden");
    await flushed();
    expect(sent).toHaveLength(1);

    history = recordPlay(history, song("t2", "alb-2", "art-a"), 2_000);
    publisher.flush("quit");
    await flushed();
    expect(sent).toHaveLength(2);
    expect(sent[1]?.home.history?.albums.map((entry) => entry.albumId)).toEqual(["alb-2", "alb-9", "alb-1"]);
  });
});
