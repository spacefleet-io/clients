// @req PLAY-TRACK-07[badger-desktop]
// @req PLAY-TRACK-10[badger-desktop]
// The desktop player keeps only the shown subtitle's current and next 5-minute pieces in mpv, each as its own track,
// shows the next piece when its window starts, drops the passed ones, and lists each subtitle once in the menu.
import { describe, expect, it } from "vitest";
import { LUA_CHANNELS, type MpvCommand, type MpvTrack } from "@space/mpv-protocol";
import type { SubtitlePieces } from "@space/shared/subtitlePieces";
import {
  launchSubtitlePiece,
  PIECE_RETRY_MS,
  planPiecedSubtitles,
  SubtitlePieceFollower,
  type PieceCacheEntry,
  type PieceFollowerReading,
  type SubtitlePieceSlot,
} from "../src/renderer/src/lib/subtitlePieceSlots";

const LOG = "[subtitle-piece-slots]";
const phase = (name: string, data: Record<string, unknown> = {}) => console.info(`${LOG} ${name}`, JSON.stringify(data));

const FRENCH: SubtitlePieces = {
  version: 1,
  pieceSeconds: 300,
  sourceKey: "subs/fr.srt",
  format: "srt",
  pieces: [0, 1, 2, 3].map((index) => ({ index, objectKey: `subs/fr.srt.pieces/${index}.srt`, sizeBytes: 900 })),
};
const slotAt = (seconds: number): SubtitlePieceSlot => ({
  trackId: "sub-fr",
  title: "Français",
  lang: "fra",
  pieces: FRENCH,
  launchPiece: launchSubtitlePiece(FRENCH, seconds)!,
});
const path = (index: number) => `/cache/fr-${index}.srt`;
const pathsFor = (...indexes: number[]) => new Map(indexes.map((index) => [FRENCH.pieces[index].objectKey, path(index)]));
const piece = (id: number, index: number, selected = false): MpvTrack => ({
  id,
  type: "sub",
  external: true,
  "external-filename": path(index),
  title: "Français",
  lang: "fra",
  selected,
});
const ENGLISH: MpvTrack = { id: 2, type: "sub", external: true, "external-filename": "/cache/en.srt", title: "English", lang: "eng" };
const VIDEO: MpvTrack = { id: 1, type: "video" };

describe("launchSubtitlePiece", () => {
  it("picks the piece for the start moment, the next one in an empty window, the last one past the end", () => {
    phase("launch.start");
    expect(launchSubtitlePiece(FRENCH, 0)?.index).toBe(0);
    expect(launchSubtitlePiece(FRENCH, 905)?.index).toBe(3);
    const gap: SubtitlePieces = { ...FRENCH, pieces: [FRENCH.pieces[0], FRENCH.pieces[3]] };
    expect(launchSubtitlePiece(gap, 610)?.index).toBe(3);
    expect(launchSubtitlePiece(gap, 400)?.index).toBe(0);
    expect(launchSubtitlePiece(FRENCH, 5000)?.index).toBe(3);
    expect(launchSubtitlePiece({ ...FRENCH, pieces: [] }, 10)).toBeNull();
    phase("launch.done");
  });
});

describe("planPiecedSubtitles", () => {
  const base = { slots: [slotAt(0)], firstIds: new Map<string, number>() };

  it("adds the next piece ahead, then shows it when its window starts and drops the passed one", () => {
    phase("plan.ahead");
    const ahead = planPiecedSubtitles({ ...base, tracks: [piece(3, 0, true), ENGLISH], sid: 3, seconds: 291, paths: pathsFor(0, 1) });
    expect(ahead.add.map((add) => [add.piece.index, add.select, add.path])).toEqual([[1, false, path(1)]]);
    expect(ahead.menu, "the piece about to be added is already named").toEqual({ files: { [path(0)]: 3, [path(1)]: 3 } });
    expect(ahead.select).toBeNull();
    expect(ahead.remove).toEqual([]);
    expect(ahead.fetch).toEqual([]);

    phase("plan.window_starts");
    const next = planPiecedSubtitles({
      ...base,
      tracks: [piece(3, 0, true), ENGLISH, piece(4, 1)],
      sid: 3,
      seconds: 305,
      paths: pathsFor(0, 1),
    });
    expect(next.select).toBe(4);
    expect(next.remove).toEqual([3]);
    expect(next.add).toEqual([]);
    expect(next.fetch.map((ref) => ref.piece.index)).toEqual([2]);
    expect(next.menu).toEqual({ files: { [path(0)]: 3, [path(1)]: 3 } });
  });

  it("after a seek keeps the shown track until the new piece is in mpv, removing the other passed ones", () => {
    phase("plan.seek");
    const plan = planPiecedSubtitles({
      ...base,
      tracks: [piece(3, 0), piece(4, 1, true), piece(5, 2)],
      sid: 4,
      seconds: 902,
      paths: pathsFor(0, 1, 2),
    });
    expect(plan.fetch.map((ref) => ref.piece.index)).toEqual([3]);
    expect(plan.select).toBeNull();
    expect(plan.remove).toEqual([3, 5]);
    expect(plan.menu).toEqual({ files: { [path(0)]: 3, [path(1)]: 3, [path(2)]: 3 } });
  });

  it("keeps one track of a subtitle not shown, and the English whole file is left alone", () => {
    phase("plan.off");
    const plan = planPiecedSubtitles({
      ...base,
      tracks: [VIDEO, ENGLISH, piece(3, 0), piece(4, 1)],
      sid: null,
      seconds: 305,
      paths: pathsFor(0, 1),
    });
    expect(plan.remove).toEqual([4]);
    expect(plan.add).toEqual([]);
    expect(plan.fetch).toEqual([]);
    expect(plan.menu).toEqual({ files: { [path(0)]: 3, [path(1)]: 3 } });

    phase("plan.english_shown");
    const english = planPiecedSubtitles({ ...base, tracks: [ENGLISH, piece(3, 0)], sid: 2, seconds: 305, paths: pathsFor(0) });
    expect(english.remove).toEqual([]);
    expect(english.fetch).toEqual([]);
  });

  it("removes a duplicate of a piece, keeping the shown one", () => {
    phase("plan.duplicate");
    const plan = planPiecedSubtitles({
      ...base,
      tracks: [piece(3, 0), piece(4, 1), piece(6, 0, true)],
      sid: 6,
      seconds: 10,
      paths: pathsFor(0, 1),
    });
    expect(plan.remove).toEqual([3]);
    expect(plan.select).toBeNull();
    expect(plan.menu).toEqual({ files: { [path(0)]: 3, [path(1)]: 3 } });
  });

  it("lists the subtitle at its first place in the file, even once that track is gone", () => {
    phase("plan.first_ids");
    const plan = planPiecedSubtitles({
      ...base,
      tracks: [piece(7, 1, true), piece(8, 2)],
      sid: 7,
      seconds: 320,
      paths: pathsFor(1, 2),
      firstIds: new Map([["sub-fr", 3]]),
    });
    expect(plan.menu).toEqual({ files: { [path(1)]: 3, [path(2)]: 3 } });
    expect(plan.firstIds.get("sub-fr")).toBe(3);
  });
});

/** A fake mpv: sub-add appends a track (selected with "select"), sub-remove drops it, `sid` moves the selection. */
class FakeMpv {
  tracks: MpvTrack[] = [VIDEO];
  sid: number | null = null;
  seconds = 0;
  nextId = 2;
  sent: MpvCommand[] = [];

  addLaunch(index: number): void {
    const id = this.nextId++;
    this.tracks.push(piece(id, index));
    this.sid = id;
  }

  async send(command: MpvCommand): Promise<boolean> {
    this.sent.push(command);
    const [name, ...args] = command.command as unknown[];
    if (name === "sub-add") {
      const id = this.nextId++;
      this.tracks.push({ id, type: "sub", external: true, "external-filename": String(args[0]), title: String(args[2]), lang: String(args[3]) });
      if (args[1] === "select") this.sid = id;
    } else if (name === "sub-remove") {
      this.tracks = this.tracks.filter((track) => track.id !== args[0]);
      if (this.sid === args[0]) this.sid = null;
    } else if (name === "set_property" && args[0] === "sid") {
      this.sid = Number(args[1]);
    }
    return true;
  }

  heldIndexes(): number[] {
    return this.tracks
      .filter((track) => track.type === "sub")
      .map((track) => Number(/fr-(\d+)/.exec(track["external-filename"] ?? "")?.[1]))
      .sort((a, b) => a - b);
  }

  shownIndex(): number | null {
    const shown = this.tracks.find((track) => track.id === this.sid);
    return shown ? Number(/fr-(\d+)/.exec(shown["external-filename"] ?? "")?.[1]) : null;
  }

  menus(): unknown[] {
    return this.sent
      .filter((command) => command.command[0] === "script-message" && command.command[1] === LUA_CHANNELS.SUBTITLE_PIECES_JSON)
      .map((command) => JSON.parse(String(command.command[2])));
  }
}

type Harness = {
  mpv: FakeMpv;
  follower: SubtitlePieceFollower;
  fetched: string[];
  clock: { now: number };
  failing: Set<string>;
  /** Runs right before the follower's pre-change sid check: where a user's pick can land mid-pass. */
  beforeSidCheck: { run: () => void };
};

const harness = (startSeconds: number): Harness => {
  const mpv = new FakeMpv();
  const slot = slotAt(startSeconds);
  mpv.seconds = startSeconds;
  mpv.addLaunch(slot.launchPiece.index);
  const onDisk = new Set([slot.launchPiece.objectKey]);
  const fetched: string[] = [];
  const failing = new Set<string>();
  const clock = { now: 1_000_000 };
  const beforeSidCheck = { run: () => {} };
  const follower = new SubtitlePieceFollower({
    slots: () => [slot],
    read: async (): Promise<PieceFollowerReading> => ({ tracks: [...mpv.tracks], sid: mpv.sid, seconds: mpv.seconds }),
    readSid: async () => {
      beforeSidCheck.run();
      return mpv.sid;
    },
    send: (command) => mpv.send(command),
    objectUrl: async (objectKey) => `http://127.0.0.1:9/playback/object/${encodeURIComponent(objectKey)}`,
    cache: async (entry: PieceCacheEntry, cachedOnly: boolean) => {
      const objectKey = decodeURIComponent(entry.url.split("/").at(-1)!);
      const index = FRENCH.pieces.find((p) => p.objectKey === objectKey)!.index;
      if (!onDisk.has(objectKey)) {
        if (cachedOnly) return null;
        fetched.push(objectKey);
        if (failing.has(objectKey)) return null;
        onDisk.add(objectKey);
      }
      expect(entry.format).toBe("srt");
      return path(index);
    },
    now: () => clock.now,
    log: (event, data) => phase(`follower.${event}`, data),
  });
  return { mpv, follower, fetched, clock, failing, beforeSidCheck };
};

describe("SubtitlePieceFollower", () => {
  it("follows playback through the windows without ever loading the whole file", async () => {
    const { mpv, follower, fetched } = harness(10);
    phase("follow.launch", { held: mpv.heldIndexes() });
    await follower.tick();
    await follower.settled();
    expect(mpv.heldIndexes()).toEqual([0, 1]);
    expect(mpv.shownIndex()).toBe(0);
    expect(mpv.menus().at(-1)).toEqual({ files: { [path(0)]: 2, [path(1)]: 2 } });

    phase("follow.window_1");
    mpv.seconds = 301;
    await follower.tick();
    await follower.settled();
    expect(mpv.heldIndexes()).toEqual([1, 2]);
    expect(mpv.shownIndex()).toBe(1);

    phase("follow.seek_end");
    mpv.seconds = 910;
    await follower.tick();
    await follower.settled();
    expect(mpv.heldIndexes()).toEqual([3]);
    expect(mpv.shownIndex()).toBe(3);
    expect(fetched).toEqual(["subs/fr.srt.pieces/1.srt", "subs/fr.srt.pieces/2.srt", "subs/fr.srt.pieces/3.srt"]);
    expect(fetched).not.toContain(FRENCH.sourceKey);
    expect(mpv.menus().at(-1)).toEqual({ files: { [path(3)]: 2 } });
  });

  // @bugfix osc-subtitle-listed-twice-as-piece-lands @regression-proof
  // macos-ultimate c060 (run 98029, #8061): the subtitle menu opened 1 ms after the piece ahead was added listed the
  // subtitle twice, because the menu list left only once the new track's id was known.
  it("names every piece file to the menu before adding it to mpv", async () => {
    const { mpv, follower } = harness(10);
    for (const seconds of [10, 301, 910]) {
      mpv.seconds = seconds;
      await follower.tick();
      await follower.settled();
    }
    const adds: string[] = [];
    let named: string[] = [];
    for (const { command } of mpv.sent) {
      if (command[0] === "script-message") named = Object.keys(JSON.parse(String(command[2])).files ?? {});
      if (command[0] !== "sub-add") continue;
      phase("menu.before_add", { adding: command[1], named });
      adds.push(String(command[1]));
      expect(named).toContain(command[1]);
    }
    expect(adds).toEqual([path(1), path(2), path(3)]);
  });

  it("sends the menu list only when it changes, and again after a new file", async () => {
    const { mpv, follower } = harness(10);
    await follower.tick();
    await follower.settled();
    const sent = mpv.menus().length;
    phase("menu.unchanged", { sent });
    await follower.tick();
    expect(mpv.menus()).toHaveLength(sent);
    follower.newFile();
    await follower.tick();
    expect(mpv.menus()).toHaveLength(sent + 1);
  });

  it("asks again for a piece that failed only after the retry wait", async () => {
    const { mpv, follower, fetched, clock, failing } = harness(10);
    failing.add("subs/fr.srt.pieces/1.srt");
    await follower.tick();
    await follower.settled();
    expect(fetched).toEqual(["subs/fr.srt.pieces/1.srt"]);
    expect(mpv.heldIndexes()).toEqual([0]);

    phase("retry.too_soon");
    clock.now += 5_000;
    await follower.tick();
    await follower.settled();
    expect(fetched).toHaveLength(1);

    phase("retry.after_wait");
    failing.clear();
    clock.now += PIECE_RETRY_MS;
    await follower.tick();
    await follower.settled();
    expect(fetched).toHaveLength(2);
    expect(mpv.heldIndexes()).toEqual([0, 1]);
  });

  it("changes nothing when the user picks another subtitle during a pass", async () => {
    const { mpv, follower, beforeSidCheck } = harness(10);
    await follower.tick();
    await follower.settled();
    mpv.seconds = 301;
    const english = mpv.nextId++;
    mpv.tracks.push({ ...ENGLISH, id: english });
    const before = mpv.sent.length;
    // The pick lands between the follower's read and its pre-change sid check.
    beforeSidCheck.run = () => {
      mpv.sid = english;
      beforeSidCheck.run = () => {};
    };
    phase("race.pick");
    await follower.tick();
    await follower.settled();
    const changes = mpv.sent.slice(before).filter((command) => command.command[0] !== "script-message");
    // After the pick, French is not shown: only the extra piece is trimmed, nothing is selected.
    expect(changes).toEqual([{ command: ["sub-remove", 3] }]);
    expect(mpv.sid).toBe(english);
  });
});
