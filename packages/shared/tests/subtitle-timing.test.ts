/**
 * @req PLAY-SUBGET-26[badger-desktop,badger-mobile,badger-tv,badger-web-player]
 *
 * A subtitle fetched before retiming existed is retimed when it is played (Chris 2026-12-11: Nadège had already added
 * her Brooklyn Nine-Nine subtitles, so playing them must check and fix their speed too). The retimed copy replaces the
 * stored one like "Try another version", and its recorded timing keeps it from ever being retimed twice.
 */
import { describe, expect, it } from "vitest";
import { subtitleTimingKey } from "../src/subtitleRetime";
import { checkStoredSubtitleTiming, subtitleSearchFps, type StoredFetchedSubtitle, type StoredSubtitleTimingDeps } from "../src/subtitleTiming";

const FILM_SRT = ["1", "00:00:10,000 --> 00:00:12,500", "Previously...", "", "2", "00:20:49,400 --> 00:20:51,900", "Nine-Nine!", ""].join("\n");
const PAL_SRT = ["1", "00:00:09,590 --> 00:00:11,988", "Previously...", "", "2", "00:19:58,226 --> 00:20:00,623", "Nine-Nine!", ""].join("\n");
const PAL_EPISODE = { frameRate: 25, durationSeconds: 1206 };

let keys = 0;
/** A fetched track with its own stored file: the dedupe is per stored file, so no two tests share one. */
const storedTrack = (over: Partial<StoredFetchedSubtitle> = {}): StoredFetchedSubtitle => {
  keys += 1;
  return { id: `track-${keys}`, language: "en", label: "English", source: "fetched:4242", objectKey: `obj/stored-${keys}`, format: "srt", ...over };
};

const host = ({ timing = {}, search = { reachable: true, fps: 23.976 } }: { timing?: Record<string, string>; search?: { reachable: boolean; fps: number | null } } = {}) => {
  const calls: unknown[][] = [];
  const timings = new Map(Object.entries(timing));
  let uploads = 0;
  const deps: StoredSubtitleTimingDeps = {
    readTiming: (objectKey) => timings.get(subtitleTimingKey(objectKey)) ?? null,
    searchFps: async (fileId) => {
      calls.push(["search", fileId]);
      return search;
    },
    upload: async (content, format) => {
      calls.push(["upload", format, content]);
      return `obj/retimed-${++uploads}`;
    },
    writeTiming: async (objectKey, value) => {
      calls.push(["timing", objectKey, value]);
      timings.set(subtitleTimingKey(objectKey), value);
    },
    addTrack: async (track) => {
      calls.push(["add", track]);
      return "track-new";
    },
    removeTrack: async (trackId) => {
      calls.push(["remove", trackId]);
    },
    objectInUse: async () => false,
    deleteObject: async (objectKey) => {
      calls.push(["delete", objectKey]);
    },
  };
  return { deps, calls, timings };
};

/** Lets a finished check drop itself from the per-file dedupe: microtasks only. */
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const reader = (content: string) => {
  const reads = { count: 0 };
  return { reads, read: async () => (reads.count++, content) };
};

describe("checkStoredSubtitleTiming", () => {
  it("plays a film-speed subtitle on a 25 fps episode retimed, and stores the retimed copy in its place", async () => {
    const track = storedTrack();
    const { deps, calls, timings } = host();
    const { read } = reader(FILM_SRT);

    const result = await checkStoredSubtitleTiming(track, read, PAL_EPISODE, deps);

    expect(result.retimed).toBe(PAL_SRT);
    expect(await result.saved).toEqual({ objectKey: "obj/retimed-1", trackId: "track-new" });
    expect(calls).toEqual([
      ["search", 4242],
      ["upload", "srt", PAL_SRT],
      // Its 5-minute pieces (PLAY-TRACK-10); the last line crosses the 20-minute mark, so two pieces hold it.
      ["upload", "srt", "1\n00:00:09,590 --> 00:00:11,988\nPreviously...\n"],
      ["upload", "srt", "1\n00:19:58,226 --> 00:20:00,623\nNine-Nine!\n"],
      ["upload", "srt", "1\n00:19:58,226 --> 00:20:00,623\nNine-Nine!\n"],
      ["timing", "obj/retimed-1", "25"],
      [
        "add",
        {
          language: "en",
          label: "English",
          objectKey: "obj/retimed-1",
          format: "srt",
          source: "fetched:4242",
          pieces: {
            version: 1,
            pieceSeconds: 300,
            sourceKey: "obj/retimed-1",
            format: "srt",
            pieces: [
              { index: 0, objectKey: "obj/retimed-2", sizeBytes: 46 },
              { index: 3, objectKey: "obj/retimed-3", sizeBytes: 43 },
              { index: 4, objectKey: "obj/retimed-4", sizeBytes: 43 },
            ],
          },
        },
      ],
      ["remove", track.id],
      ["delete", track.objectKey],
    ]);
    // The old file's timing is never recorded: it is gone, and the copy carries the video's speed.
    expect(timings.has(subtitleTimingKey(track.objectKey))).toBe(false);
  });

  it("treats a 29.97 tag as film speed: the same retime as 23.976, never the raw 29.97/25 ratio", async () => {
    const track = storedTrack();
    const { deps } = host({ search: { reachable: true, fps: 29.97 } });

    const result = await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, deps);

    expect(result.retimed).toBe(PAL_SRT);
  });

  it("never reads or retimes a subtitle whose recorded timing already is the video's speed", async () => {
    const track = storedTrack();
    const { deps, calls } = host({ timing: { [subtitleTimingKey(track.objectKey)]: "25" } });
    const { reads, read } = reader(FILM_SRT);

    const result = await checkStoredSubtitleTiming(track, read, PAL_EPISODE, deps);

    expect(result.retimed).toBeNull();
    expect(await result.saved).toBeNull();
    expect(reads.count).toBe(0);
    expect(calls).toEqual([]);
  });

  it("follows the recorded timing over the search's tag", async () => {
    const track = storedTrack();
    const { deps, calls } = host({ timing: { [subtitleTimingKey(track.objectKey)]: "23.976" }, search: { reachable: true, fps: 25 } });

    const result = await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, deps);

    expect(result.retimed).toBe(PAL_SRT);
    expect(calls.some(([step]) => step === "search")).toBe(false);
  });

  it("records the file's own frame rate when it already is the video's speed, without reading it", async () => {
    const track = storedTrack();
    const { deps, calls } = host({ search: { reachable: true, fps: 25 } });
    const { reads, read } = reader(FILM_SRT);

    const result = await checkStoredSubtitleTiming(track, read, PAL_EPISODE, deps);

    expect(result.retimed).toBeNull();
    expect(reads.count).toBe(0);
    expect(calls).toEqual([
      ["search", 4242],
      ["timing", track.objectKey, "25"],
    ]);
  });

  it("records 'unknown' for a file the search no longer lists, and keeps it as stored", async () => {
    const track = storedTrack();
    const { deps, calls } = host({ search: { reachable: true, fps: null } });

    const result = await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, deps);

    expect(result.retimed).toBeNull();
    expect(calls).toEqual([
      ["search", 4242],
      ["timing", track.objectKey, "unknown"],
    ]);
  });

  it("keeps a film-speed subtitle whose retimed end would fall past the video's end (a wrong tag), and records it", async () => {
    const track = storedTrack();
    const { deps, calls } = host();
    // A 20 min episode the subtitle already fits: retimed it ends at 20:00.6, inside 20:06, so make the video shorter.
    const result = await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, { frameRate: 25, durationSeconds: 1100 }, deps);

    expect(result.retimed).toBeNull();
    expect(calls).toEqual([
      ["search", 4242],
      ["timing", track.objectKey, "23.976"],
    ]);
  });

  it("records nothing while the video's frame rate is unknown or the search is unreachable, so a later play checks again", async () => {
    const track = storedTrack();
    const unknown = host();
    expect((await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, { frameRate: null, durationSeconds: 1206 }, unknown.deps)).retimed).toBeNull();
    expect(unknown.calls).toEqual([]);

    // Let the dropped check settle, then the same file is checked again: this time the search is down.
    await flush();
    const offline = host({ search: { reachable: false, fps: null } });
    expect((await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, offline.deps)).retimed).toBeNull();
    expect(offline.calls).toEqual([["search", 4242]]);

    await flush();
    const back = host();
    expect((await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, back.deps)).retimed).toBe(PAL_SRT);
  });

  it("leaves a subtitle not fetched online alone", async () => {
    const track = storedTrack({ source: "added-file" });
    const { deps, calls } = host();

    const result = await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, deps);

    expect(result.retimed).toBeNull();
    expect(calls).toEqual([]);
  });

  it("checks one stored file once: a second play gets the same text and stores no second copy", async () => {
    const track = storedTrack();
    const { deps, calls } = host();

    const [first, second] = await Promise.all([
      checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, deps),
      checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, deps),
    ]);
    const third = await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, deps);

    expect([first.retimed, second.retimed, third.retimed]).toEqual([PAL_SRT, PAL_SRT, PAL_SRT]);
    expect(await second.saved).toBeNull();
    expect(await third.saved).toBeNull();
    expect(await first.saved).not.toBeNull();
    // One copy: its whole file and its three pieces.
    expect(calls.filter(([step]) => step === "upload")).toHaveLength(4);
  });

  it("plays the retimed text even when its copy fails to store, keeps the old one, and tries again on a later play", async () => {
    const track = storedTrack();
    const failing = host();
    failing.deps.addTrack = async () => {
      throw new Error("offline");
    };

    const result = await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, failing.deps);

    expect(result.retimed).toBe(PAL_SRT);
    expect(await result.saved).toBeNull();
    // The uploaded copy no row holds is released with its pieces; the old track stays.
    expect(failing.calls.filter(([step]) => step === "remove" || step === "delete")).toEqual(
      ["obj/retimed-1", "obj/retimed-2", "obj/retimed-3", "obj/retimed-4"].map((key) => ["delete", key])
    );

    await flush();
    const retry = host();
    expect(await (await checkStoredSubtitleTiming(track, reader(FILM_SRT).read, PAL_EPISODE, retry.deps)).saved).not.toBeNull();
  });
});

describe("subtitleSearchFps", () => {
  it("reads the file's frame rate from the search, and calls a failed search unreachable", async () => {
    const found = async () => ({ reachable: true, subtitles: [{ fileId: 7, fps: 23.976 }, { fileId: 8, fps: 25 }] }) as never;
    expect(await subtitleSearchFps(found, 8)).toEqual({ reachable: true, fps: 25 });
    expect(await subtitleSearchFps(found, 9)).toEqual({ reachable: true, fps: null });
    expect(await subtitleSearchFps(async () => ({ reachable: false, subtitles: [] }), 8)).toEqual({ reachable: false, fps: null });
    expect(
      await subtitleSearchFps(async () => {
        throw new Error("network");
      }, 8)
    ).toEqual({ reachable: false, fps: null });
  });
});
