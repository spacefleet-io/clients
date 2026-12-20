/**
 * @test-id MPV-SUBPIECE-001
 * @level unit
 * @req PLAY-TRACK-07[badger-mobile,badger-tv]
 * @req PLAY-TRACK-10[badger-mobile,badger-tv]
 * @why Every stored subtitle is cut into 5-minute pieces (PLAY-TRACK-10). The phone and TV players must load only the
 *   piece for the current moment and the next one, show the next piece as playback crosses into it, drop the pieces
 *   they have passed, and after a seek show the subtitle once its piece arrives, instead of fetching a whole PGS track
 *   (tens of MB) before showing anything. A track without pieces, or an OCR twin, still loads whole.
 */
import { describe, expect, it } from "vitest";
import type { SubtitlePieces } from "@space/shared/subtitlePieces";
import { PIECE_RETRY_MS, SubtitlePieceFollower, type SubtitleFollowerPlayer } from "../src/subtitlePieceFollower";
import type { SubtitleTrack } from "../src/types";

const BASE = "http://127.0.0.1:9/playback/object";
const KEY = "media/m1/subs/fr.sup";
const pieceKey = (index: number) => `media/m1/subs/fr.sup.pieces/${String(index).padStart(4, "0")}.sup`;

const PIECES: SubtitlePieces = {
  version: 1,
  pieceSeconds: 300,
  sourceKey: KEY,
  format: "sup",
  // Window 3 (900-1200 s) has no cue, so it has no piece.
  pieces: [0, 1, 2, 4, 5].map((index) => ({ index, objectKey: pieceKey(index), sizeBytes: 1000 })),
};

const PIECED: SubtitleTrack = {
  id: "fr", language: "fr", label: "Français", isDefault: false, format: "pgs", encrypted: true, url: KEY, pieces: PIECES,
};
const WHOLE: SubtitleTrack = { ...PIECED, id: "en", language: "en", label: "English", format: "vtt", url: "media/m1/subs/en.vtt", pieces: undefined };
const urlFor = (sub: SubtitleTrack) => `${BASE}/${encodeURIComponent(sub.url)}`;
const pieceUrl = (index: number) => `${BASE}/${encodeURIComponent(pieceKey(index))}`;

/** A fake mpv: every external track gets the next id; `failing` URLs reject like a dead proxy object. */
const fakeMpv = (startSeconds = 0) => {
  const calls: string[] = [];
  const failing = new Set<string>();
  const tracks = new Map<number, string>();
  let nextId = 1;
  let timePos = startSeconds;
  const player: SubtitleFollowerPlayer = {
    addSubtitle: async (url) => {
      calls.push(`add ${url}`);
      if (failing.has(url)) throw Object.assign(new Error("sub-add did not add a track"), { code: "subtitle_load_failed" });
      tracks.set(nextId++, url);
      return true;
    },
    addSubtitlePiece: async (url, _language, _title, select) => {
      calls.push(`piece ${url.slice(BASE.length + 1)} ${select ? "select" : "auto"}`);
      if (failing.has(url)) throw Object.assign(new Error("sub-add did not add a track"), { code: "subtitle_load_failed" });
      const id = nextId++;
      tracks.set(id, url);
      return id;
    },
    removeSubtitle: async (id) => {
      calls.push(`remove ${id}`);
      tracks.delete(id);
      return true;
    },
    removeAllSubtitles: async () => {
      calls.push("removeAll");
      tracks.clear();
      return true;
    },
    setSubtitleTrack: async (id) => {
      calls.push(`select ${id}`);
      return true;
    },
    getTimePos: async () => timePos,
  };
  return {
    player,
    calls,
    failing,
    tracks,
    seekTo: (seconds: number) => { timePos = seconds; },
    take: () => calls.splice(0, calls.length),
  };
};

/** Lets every queued follower step run, without waiting on the clock. */
const drain = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

/** The object keys of the subtitle tracks mpv holds now. */
const loadedPieces = (mpv: { tracks: Map<number, string> }) =>
  [...mpv.tracks.values()].map((url) => decodeURIComponent(url.slice(BASE.length + 1)));

describe("SubtitlePieceFollower (PLAY-TRACK-07)", () => {
  it("starts on the current piece, shown, and loads the next one without showing it", async () => {
    console.info("[MPV-SUBPIECE-001] phase=start");
    const mpv = fakeMpv(320);
    const follower = new SubtitlePieceFollower(mpv.player);
    await follower.show(PIECED, urlFor(PIECED));
    console.info("[MPV-SUBPIECE-001] start.calls", JSON.stringify(mpv.calls));
    expect(mpv.take()).toEqual([`piece ${encodeURIComponent(pieceKey(1))} select`, `piece ${encodeURIComponent(pieceKey(2))} auto`]);
    expect(follower.active()?.id).toBe("fr");

    console.info("[MPV-SUBPIECE-001] phase=same-window");
    follower.follow(400);
    await drain();
    expect(mpv.take()).toEqual([]);
  });

  it("shows the next piece as playback crosses into it, loads the one after, and drops the passed one", async () => {
    const mpv = fakeMpv(10);
    const follower = new SubtitlePieceFollower(mpv.player);
    await follower.show(PIECED, urlFor(PIECED));
    mpv.take();

    console.info("[MPV-SUBPIECE-001] phase=cross-edge");
    follower.follow(300.2);
    await drain();
    console.info("[MPV-SUBPIECE-001] cross.calls", JSON.stringify(mpv.calls));
    // Piece 1 (id 2) is selected first, then piece 2 loads behind it, then piece 0 (id 1) goes.
    expect(mpv.take()).toEqual([`piece ${encodeURIComponent(pieceKey(2))} auto`, "select 2", "remove 1"]);
    expect(loadedPieces(mpv)).toEqual([pieceKey(1), pieceKey(2)]);
  });

  it("after a seek, shows the subtitle once its piece arrives and drops the pieces left behind", async () => {
    const mpv = fakeMpv(10);
    const follower = new SubtitlePieceFollower(mpv.player);
    await follower.show(PIECED, urlFor(PIECED));
    mpv.take();

    console.info("[MPV-SUBPIECE-001] phase=seek-forward");
    follower.follow(1250);
    await drain();
    console.info("[MPV-SUBPIECE-001] seek.calls", JSON.stringify(mpv.calls));
    expect(mpv.take()).toEqual([
      `piece ${encodeURIComponent(pieceKey(4))} select`,
      `piece ${encodeURIComponent(pieceKey(5))} auto`,
      "remove 1",
      "remove 2",
    ]);
    expect(loadedPieces(mpv)).toEqual([pieceKey(4), pieceKey(5)]);

    console.info("[MPV-SUBPIECE-001] phase=seek-into-empty-window");
    // Window 3 has no piece: the next one (4) is shown early, nothing else is held.
    follower.follow(1000);
    await drain();
    expect(mpv.take()).toEqual(["remove 4"]);
    expect(loadedPieces(mpv)).toEqual([pieceKey(4)]);
  });

  it("coalesces a burst of positions into one step on the latest one", async () => {
    const mpv = fakeMpv(10);
    const follower = new SubtitlePieceFollower(mpv.player);
    await follower.show(PIECED, urlFor(PIECED));
    mpv.take();
    follower.follow(310);
    follower.follow(620);
    follower.follow(1250);
    await drain();
    console.info("[MPV-SUBPIECE-001] burst.calls", JSON.stringify(mpv.calls));
    expect(mpv.calls.filter((call) => call.startsWith("piece"))).toEqual([
      `piece ${encodeURIComponent(pieceKey(4))} select`,
      `piece ${encodeURIComponent(pieceKey(5))} auto`,
    ]);
  });

  it("rejects when the shown piece cannot load, leaving nothing of the track loaded (PLAY-TRACK-06)", async () => {
    const mpv = fakeMpv(320);
    mpv.failing.add(pieceUrl(1));
    const follower = new SubtitlePieceFollower(mpv.player);
    await expect(follower.show(PIECED, urlFor(PIECED))).rejects.toMatchObject({ code: "subtitle_load_failed" });
    console.info("[MPV-SUBPIECE-001] shown-failed.calls", JSON.stringify(mpv.calls));
    expect(mpv.tracks.size).toBe(0);
    expect(follower.active()).toBeNull();
    follower.follow(400);
    await drain();
    expect(mpv.calls.filter((call) => call.startsWith("piece"))).toHaveLength(1);
  });

  it("asks again for a next piece that failed, once the retry wait has passed", async () => {
    const mpv = fakeMpv(10);
    mpv.failing.add(pieceUrl(1));
    let now = 1_000;
    const follower = new SubtitlePieceFollower(mpv.player, () => now);
    await follower.show(PIECED, urlFor(PIECED));
    expect(mpv.take()).toEqual([`piece ${encodeURIComponent(pieceKey(0))} select`, `piece ${encodeURIComponent(pieceKey(1))} auto`]);

    follower.follow(20);
    await drain();
    expect(mpv.take()).toEqual([]);

    console.info("[MPV-SUBPIECE-001] phase=retry");
    mpv.failing.clear();
    now += PIECE_RETRY_MS;
    follower.follow(30);
    await drain();
    expect(mpv.take()).toEqual([`piece ${encodeURIComponent(pieceKey(1))} auto`]);
    expect(loadedPieces(mpv)).toEqual([pieceKey(0), pieceKey(1)]);
  });

  it("loads a track without pieces, and an OCR twin's own SRT, as one whole file", async () => {
    const mpv = fakeMpv(320);
    const follower = new SubtitlePieceFollower(mpv.player);
    await follower.show(WHOLE, urlFor(WHOLE));
    const twinUrl = `${BASE}/${encodeURIComponent("media/m1/subs/fr.ocr.srt")}`;
    await follower.show(PIECED, twinUrl);
    follower.follow(700);
    await drain();
    console.info("[MPV-SUBPIECE-001] whole.calls", JSON.stringify(mpv.calls));
    expect(mpv.take()).toEqual([`add ${urlFor(WHOLE)}`, `add ${twinUrl}`]);
    expect(follower.active()?.id).toBe("fr");
  });

  it("clear turns subtitles off; forget keeps the track for the restore after mpv replaced its file", async () => {
    const mpv = fakeMpv(10);
    const follower = new SubtitlePieceFollower(mpv.player);
    await follower.show(PIECED, urlFor(PIECED));
    mpv.take();

    console.info("[MPV-SUBPIECE-001] phase=forget");
    mpv.tracks.clear();
    follower.forget();
    expect(follower.active()?.id).toBe("fr");
    follower.follow(320);
    await drain();
    expect(mpv.take()).toEqual([]);
    await follower.show(PIECED, urlFor(PIECED));
    expect(mpv.take()).toEqual([`piece ${encodeURIComponent(pieceKey(0))} select`, `piece ${encodeURIComponent(pieceKey(1))} auto`]);

    console.info("[MPV-SUBPIECE-001] phase=clear");
    await follower.clear();
    expect(mpv.take()).toEqual(["removeAll"]);
    expect(follower.active()).toBeNull();
    follower.follow(700);
    await drain();
    expect(mpv.take()).toEqual([]);
  });
});
