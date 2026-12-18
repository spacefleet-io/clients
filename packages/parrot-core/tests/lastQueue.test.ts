/**
 * @test-id PARROT-CORE-LASTQUEUE-001
 * @level unit
 * @why Home's "Jump back in" is the last listening session on this device (PAR-HOME-01): Resume puts the whole queue
 *   back (songs, order, song playing, place in it, shuffle, repeat), saved next to the history (PAR-HOME-02). A slip
 *   resumes the wrong song, loses Up next, plays songs no longer in the library, or forgets the session on a stop.
 * @covers packages/parrot-core/src/lastQueue.ts
 */
import { describe, expect, it } from "bun:test";
import {
  addToQueue,
  advance,
  currentEntry,
  emptyHistory,
  emptyQueue,
  homeJump,
  homeJumpHeading,
  playerQueueOf,
  homeView,
  parseSavedQueue,
  profileQueueStorageKey,
  queueStorageKey,
  recordPlay,
  recordPosition,
  rememberPlayerQueue,
  rememberPosition,
  rememberQueue,
  restoreQueue,
  setRepeat,
  setShuffle,
  startQueue,
  upcoming,
  type PlayQueue,
} from "../src";

type Song = { id: string; albumId: string; artistId: string; disc: number; number: number | null; title: string };
const song = (id: string, albumId: string, number = 1): Song => ({ id, albumId, artistId: `art-${albumId}`, disc: 1, number, title: id.toUpperCase() });
const library = [song("a1", "alb-a", 1), song("a2", "alb-a", 2), song("b1", "alb-b", 1), song("c1", "alb-c", 1), song("c2", "alb-c", 2)];
const idOf = (track: Song) => track.id;
const ids = (queue: PlayQueue<Song>) => queue.entries.map((entry) => entry.track.id);

/** Add to queue three songs from different albums, then play the second: the acceptance scenario. */
const threeSongs = () => {
  let queue = addToQueue(emptyQueue<Song>(), [library[0]!, library[2]!, library[3]!], idOf);
  queue = advance(queue, "skip")!;
  return queue;
};

describe("the last queue", () => {
  // @req PAR-HOME-02
  it("is kept per account and per phone profile next to the history", () => {
    console.info("[PARROT-CORE-LASTQUEUE-001] phase=keys");
    expect(queueStorageKey("u1")).toBe("parrot.queue.u1");
    expect(profileQueueStorageKey("u1", "p2")).toBe("parrot.queue.u1.p2");
  });

  // @req PAR-HOME-01
  it("saves the queue as it stands and restores the same songs, order, song and place", () => {
    console.info("[PARROT-CORE-LASTQUEUE-001] phase=save-restore start");
    const queue = threeSongs();
    expect(currentEntry(queue)?.track.id).toBe("b1");
    let saved = rememberQueue(null, queue, idOf, 10);
    saved = rememberPosition(saved, "b1", 61_234.6, 11);
    console.info("[PARROT-CORE-LASTQUEUE-001] saved", saved);
    expect(saved).toMatchObject({ songs: ["a1", "b1", "c1"], position: 1, positionMs: 61_235, shuffle: false, repeat: "off" });
    const raw = JSON.stringify(saved);
    const restored = restoreQueue(parseSavedQueue(raw), library);
    expect(restored).not.toBeNull();
    expect(ids(restored!.queue)).toEqual(["a1", "b1", "c1"]);
    expect(restored!.track.id).toBe("b1");
    expect(restored!.startMs).toBe(61_235);
    expect(upcoming(restored!.queue).map((entry) => entry.track.id)).toEqual(["c1"]);
    // The restored queue plays on like the saved one: the next song is the third one.
    expect(currentEntry(advance(restored!.queue, "ended")!)?.track.id).toBe("c1");
    console.info("[PARROT-CORE-LASTQUEUE-001] phase=save-restore done");
  });

  // @req PAR-HOME-01
  it("keeps shuffle, repeat and the queued order, so shuffle off goes back to it", () => {
    let queue = startQueue(library, 0, emptyQueue<Song>());
    let step = 0;
    queue = setShuffle(queue, true, () => [0.1, 0.9, 0.4, 0.7][step++ % 4]!);
    queue = setRepeat(queue, "all");
    const saved = rememberQueue(null, queue, idOf, 1);
    const restored = restoreQueue(saved, library)!;
    console.info("[PARROT-CORE-LASTQUEUE-001] shuffled", ids(queue), "restored", ids(restored.queue));
    expect(ids(restored.queue)).toEqual(ids(queue));
    expect(restored.queue.shuffle).toBe(true);
    expect(restored.queue.repeat).toBe("all");
    expect(setShuffle(restored.queue, false).entries.map((entry) => entry.track.id)).toEqual(setShuffle(queue, false).entries.map((entry) => entry.track.id));
  });

  // @req PAR-HOME-01
  it("leaves out songs no longer in the library, and moves on when the playing song is gone", () => {
    const saved = rememberPosition(rememberQueue(null, threeSongs(), idOf, 1), "b1", 30_000, 2);
    const withoutFirst = restoreQueue(saved, library.filter((track) => track.id !== "a1"))!;
    expect(ids(withoutFirst.queue)).toEqual(["b1", "c1"]);
    expect([withoutFirst.track.id, withoutFirst.startMs]).toEqual(["b1", 30_000]);
    // The playing song was deleted: the next one still there plays, from its start.
    const withoutPlaying = restoreQueue(saved, library.filter((track) => track.id !== "b1"))!;
    console.info("[PARROT-CORE-LASTQUEUE-001] playing song gone", ids(withoutPlaying.queue), withoutPlaying.track.id);
    expect(ids(withoutPlaying.queue)).toEqual(["a1", "c1"]);
    expect([withoutPlaying.track.id, withoutPlaying.startMs]).toEqual(["c1", 0]);
    // Nothing after it is left: the one before it.
    const onlyBefore = restoreQueue(saved, library.filter((track) => track.id === "a1"))!;
    expect([onlyBefore.track.id, onlyBefore.startMs]).toEqual(["a1", 0]);
  });

  // @req PAR-HOME-01
  it("restores nothing when no song is left, so Home falls back to Start listening", () => {
    const saved = rememberQueue(null, threeSongs(), idOf, 1);
    const left = [song("z1", "alb-z")];
    expect(restoreQueue(saved, left)).toBeNull();
    const card = homeJump(homeView(emptyHistory(), [{ id: "alb-z" }], [], left), saved, left, null);
    console.info("[PARROT-CORE-LASTQUEUE-001] fallback", card);
    expect(card).toEqual({ kind: "start", album: { id: "alb-z" } });
  });

  // @req PAR-HOME-02
  it("keeps the session saved before when the queue empties (stop, a refused stream)", () => {
    const saved = rememberQueue(null, threeSongs(), idOf, 1);
    expect(rememberQueue(saved, emptyQueue<Song>(), idOf, 2)).toBe(saved);
    expect(rememberQueue(null, emptyQueue<Song>(), idOf, 2)).toBeNull();
  });

  // @req PAR-HOME-02
  it("keeps the place while the same song plays on, and starts the next song at 0", () => {
    const queue = threeSongs();
    const saved = rememberPosition(rememberQueue(null, queue, idOf, 1), "b1", 12_000, 2)!;
    // A song added to the end leaves the song playing where it stands.
    const added = rememberQueue(saved, addToQueue(queue, [library[4]!], idOf), idOf, 3)!;
    expect([added.songs, added.positionMs]).toEqual([["a1", "b1", "c1", "c2"], 12_000]);
    // The same queue again changes nothing.
    expect(rememberQueue(added, addToQueue(queue, [library[4]!], idOf), idOf, 4)).toBe(added);
    const next = rememberQueue(added, advance(addToQueue(queue, [library[4]!], idOf), "ended")!, idOf, 5)!;
    expect([next.position, next.positionMs]).toEqual([2, 0]);
    // A position for another song than the one saved is ignored.
    expect(rememberPosition(next, "a1", 5_000, 6)).toBe(next);
  });

  // @req PAR-HOME-02
  it("keeps the place across shuffle and a restore with songs left out, and starts the same song afresh in a new queue at 0", () => {
    const queue = threeSongs();
    const saved = rememberPosition(rememberQueue(null, queue, idOf, 1), "b1", 12_000, 2)!;
    // Shuffle reorders the songs around the one playing: same session, same place.
    const shuffled = rememberQueue(saved, setShuffle(queue, true, () => 0.5), idOf, 3)!;
    expect(shuffled.positionMs).toBe(12_000);
    // Resume on a library that lost a1: the restored queue keeps the place.
    const restored = restoreQueue(saved, library.filter((track) => track.id !== "a1"))!;
    expect(rememberQueue(saved, restored.queue, idOf, 4)!.positionMs).toBe(12_000);
    // The same song started again from its album (a new queue): it plays from 0:00, so it is saved at 0.
    const albumB = startQueue(library.filter((track) => track.albumId === "alb-b" || track.albumId === "alb-c"), 0, emptyQueue<Song>());
    expect(currentEntry(albumB)?.track.id).toBe("b1");
    const fresh = rememberQueue(saved, albumB, idOf, 5)!;
    console.info("[PARROT-CORE-LASTQUEUE-001] same song, new queue", fresh);
    expect([fresh.songs, fresh.positionMs]).toEqual([["b1", "c1", "c2"], 0]);
  });

  // @req PAR-HOME-02
  it("reads nothing from unreadable or foreign data", () => {
    for (const raw of [null, "", "{", "null", '{"version":2,"songs":["a"],"position":0}', '{"version":1,"songs":[],"position":0}', '{"version":1,"songs":["a"],"position":3}']) {
      expect(parseSavedQueue(raw)).toBeNull();
    }
    // A broken queued order falls back to the play order; an unknown repeat mode to off.
    const parsed = parseSavedQueue('{"version":1,"songs":["a","b"],"queued":[0,0],"position":1,"repeat":"twice","positionMs":-4}');
    expect(parsed).toMatchObject({ queued: [0, 1], repeat: "off", positionMs: 0, shuffle: false });
  });

  // @req PAR-HOME-01 @req PAR-HOME-02
  it("saves the phone player's whole queue: the songs played before, the shuffled order, the song playing", () => {
    // The native list is a1 b1 c1 c2 (queued order); shuffle plays c1 a1 c2 b1 and c2 is playing.
    const player = { ids: ["a1", "b1", "c1", "c2"], order: [2, 0, 3, 1], index: 3, shuffle: true, repeat: "all" as const, positionMs: 4_000 };
    const saved = rememberPlayerQueue(null, player, 1)!;
    console.info("[PARROT-CORE-LASTQUEUE-001] phone saved", saved);
    expect(saved).toMatchObject({ songs: ["c1", "a1", "c2", "b1"], queued: [1, 3, 0, 2], position: 2, shuffle: true, repeat: "all", positionMs: 4_000 });
    // Nothing in the player keeps the session saved before; the same queue again is the same object.
    expect(rememberPlayerQueue(saved, { ...player, ids: [], order: [], index: -1 }, 2)).toBe(saved);
    expect(rememberPlayerQueue(saved, player, 3)).toBe(saved);
    expect(rememberPosition(saved, "c2", 9_000, 3)?.positionMs).toBe(9_000);
    // Put back on the phone: the same list, c2 to start on, the same play order, so Previous goes to a1 then c1.
    const back = playerQueueOf(restoreQueue(saved, library)!);
    console.info("[PARROT-CORE-LASTQUEUE-001] phone restore", back.tracks.map(idOf), back.start, back.order);
    expect([back.tracks.map(idOf), back.start, back.order]).toEqual([["a1", "b1", "c1", "c2"], 3, [2, 0, 3, 1]]);
    expect(back.order!.slice(0, back.order!.indexOf(back.start)).map((index) => back.tracks[index]!.id)).toEqual(["c1", "a1"]);
  });

  // @req PAR-HOME-01 @req PAR-HOME-02
  it("saves an unshuffled phone queue in list order and restores it with no order, from the song playing", () => {
    const saved = rememberPlayerQueue(null, { ids: ["a1", "a2", "b1"], order: [0, 1, 2], index: 1, shuffle: false, repeat: "off", positionMs: 12_000 }, 1)!;
    expect(saved).toMatchObject({ songs: ["a1", "a2", "b1"], queued: [0, 1, 2], position: 1, shuffle: false });
    const back = playerQueueOf(restoreQueue(saved, library)!);
    expect([back.tracks.map(idOf), back.start, back.order]).toEqual([["a1", "a2", "b1"], 1, undefined]);
    // A player order that does not fit its songs is saved in list order.
    const misfit = rememberPlayerQueue(null, { ids: ["a1", "a2"], order: [1, 1], index: 1, shuffle: true, repeat: "off", positionMs: 0 }, 1)!;
    expect(misfit).toMatchObject({ songs: ["a1", "a2"], queued: [0, 1], position: 1 });
  });

  // @req PAR-HOME-01
  it("restores a shuffled phone queue with songs gone from the library: the order of the ones left", () => {
    const saved = rememberPlayerQueue(null, { ids: ["a1", "gone", "c1", "c2"], order: [2, 1, 3, 0], index: 3, shuffle: true, repeat: "off", positionMs: 5_000 }, 1)!;
    const back = playerQueueOf(restoreQueue(saved, library)!);
    console.info("[PARROT-CORE-LASTQUEUE-001] phone restore, a song gone", back.tracks.map(idOf), back.start, back.order);
    expect([back.tracks.map(idOf), back.start, back.order]).toEqual([["a1", "c1", "c2"], 2, [1, 2, 0]]);
  });
});

describe("Home's Jump back in card", () => {
  const albums = [{ id: "alb-a" }, { id: "alb-b" }, { id: "alb-c" }];

  // @req PAR-HOME-01
  it("follows the song the player holds: Pause while it plays, Resume where it stands", () => {
    const view = homeView(emptyHistory(), albums, [], library);
    const playing = homeJump(view, null, library, { albumId: "alb-b", trackId: "b1", positionMs: 42_000, playing: true });
    expect(playing).toMatchObject({ kind: "session", track: { id: "b1" }, button: { kind: "pause", live: true, positionMs: 42_000 } });
    const paused = homeJump(view, null, library, { albumId: "alb-b", trackId: "b1", positionMs: 42_000, playing: false });
    expect(paused).toMatchObject({ button: { kind: "resume", live: true } });
  });

  // @req PAR-HOME-01
  // @bugfix @regression-proof Chris 2026-12-18: during playback the card was still called "Jump back in" on his phone.
  it("is headed Now playing while its song plays, Jump back in once paused or with nothing loaded, Start listening before any play", () => {
    const view = homeView(emptyHistory(), albums, [], library);
    const saved = rememberPosition(rememberQueue(null, threeSongs(), idOf, 1), "b1", 78_000, 2);
    const heading = (now: Parameters<typeof homeJump>[3], queue = saved) => {
      const jump = homeJump(view, queue, library, now);
      return jump ? homeJumpHeading(jump) : null;
    };
    const headings = {
      playing: heading({ albumId: "alb-b", trackId: "b1", positionMs: 42_000, playing: true }),
      paused: heading({ albumId: "alb-b", trackId: "b1", positionMs: 80_000, playing: false }),
      pausedAtStart: heading({ albumId: "alb-b", trackId: "b1", positionMs: 0, playing: false }, null),
      saved: heading(null),
      start: heading(null, null),
    };
    console.info("[PARROT-CORE-LASTQUEUE-001] headings", headings);
    expect(headings).toEqual({ playing: "nowPlaying", paused: "jumpBackIn", pausedAtStart: "jumpBackIn", saved: "jumpBackIn", start: "startListening" });
  });

  // @req PAR-HOME-01
  it("gives the card to a session saved later on another device while the player here is paused", () => {
    const view = homeView(emptyHistory(), albums, [], library);
    // Another device played the three songs after this one paused on c2: the merged saved session is theirs.
    const saved = rememberPosition(rememberQueue(null, threeSongs(), idOf, 1), "b1", 78_000, 2);
    const other = homeJump(view, saved, library, { albumId: "alb-c", trackId: "c2", positionMs: 42_000, playing: false });
    console.info("[PARROT-CORE-LASTQUEUE-001] paused vs newer", other?.kind === "session" ? [other.track.id, other.button] : other);
    expect(other).toMatchObject({ kind: "session", track: { id: "b1" }, button: { kind: "resume", positionMs: 78_000, live: false } });
    expect(other?.kind === "session" && other.restored ? ids(other.restored.queue) : []).toEqual(["a1", "b1", "c1"]);
    // The same song, further on elsewhere: theirs too.
    const further = homeJump(view, saved, library, { albumId: "alb-b", trackId: "b1", positionMs: 12_000, playing: false });
    expect(further).toMatchObject({ track: { id: "b1" }, button: { kind: "resume", positionMs: 78_000, live: false } });
  });

  // @req PAR-HOME-01
  it("keeps the card on the player when the saved session is its own, or while it plays", () => {
    const view = homeView(emptyHistory(), albums, [], library);
    const saved = rememberPosition(rememberQueue(null, threeSongs(), idOf, 1), "b1", 78_000, 2);
    // This device's own save, behind the player by a short seek while paused (not saved on the desktop and the web).
    const own = homeJump(view, saved, library, { albumId: "alb-b", trackId: "b1", positionMs: 82_000, playing: false });
    expect(own).toMatchObject({ track: { id: "b1" }, button: { kind: "resume", positionMs: 82_000, live: true }, restored: null });
    // Playing: Pause stays on the card whatever was saved elsewhere.
    const playing = homeJump(view, saved, library, { albumId: "alb-c", trackId: "c2", positionMs: 42_000, playing: true });
    expect(playing).toMatchObject({ track: { id: "c2" }, button: { kind: "pause", live: true } });
  });

  // @req PAR-HOME-01
  it("offers the saved session's song when nothing is loaded, Resume putting its queue back", () => {
    const saved = rememberPosition(rememberQueue(null, threeSongs(), idOf, 1), "b1", 78_000, 2);
    // The history names another album last: the saved queue wins, it is the last session.
    const history = recordPosition(recordPlay(emptyHistory(), library[0]!, 1), library[0]!, 5_000);
    const card = homeJump(homeView(history, albums, [], library), saved, library, null);
    console.info("[PARROT-CORE-LASTQUEUE-001] saved card", card?.kind, card?.kind === "session" ? card.track.id : null);
    expect(card).toMatchObject({ kind: "session", track: { id: "b1" }, button: { kind: "resume", positionMs: 78_000, live: false } });
    expect(card?.kind === "session" && card.restored ? ids(card.restored.queue) : []).toEqual(["a1", "b1", "c1"]);
  });

  // @req PAR-HOME-01
  it("offers the history's last song on a device that has no saved queue yet", () => {
    const history = recordPosition(recordPlay(emptyHistory(), library[4]!, 1), library[4]!, 9_000);
    const card = homeJump(homeView(history, albums, [], library), null, library, null);
    expect(card).toMatchObject({ kind: "session", track: { id: "c2" }, restored: null, entry: { albumId: "alb-c", trackId: "c2" }, button: { kind: "resume", positionMs: 9_000 } });
  });

  // @req PAR-HOME-01
  it("says Start listening with the library's first album when nothing was played here", () => {
    expect(homeJump(homeView(emptyHistory(), albums, [], library), null, library, null)).toEqual({ kind: "start", album: { id: "alb-a" } });
    expect(homeJump(homeView(emptyHistory(), [], [], []), null, [], null)).toBeNull();
  });
});
