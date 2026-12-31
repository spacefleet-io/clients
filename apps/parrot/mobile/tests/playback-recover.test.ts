/**
 * @test-id PARROT-MOBILE-PLAYBACK-RECOVER-001
 * @level unit
 * @req PAR-PLAY-12[parrot]
 * @bugfix @regression-proof
 * @why Chris 2026-11-27 (Parrot Android 0.1.63, "Armored Frame" by NULLREDUX_EXE): the player stopped at 0:00 with
 *   "Playback error: ERROR_CODE_IO_BAD_HTTP_STATUS" and stayed there, although every chunk download on the gateway
 *   answered 200: the media proxy answered the player's own read 502 once and nothing tried again. A song the player
 *   stops on with an error is queued again once, from where it stopped, with the same queue around it; a second
 *   failure of that song is left to the plain message, so a song that cannot play never loops. Starting a queue gives
 *   every song its retry back. The native player, the media proxy and the library are replaced; playTracks and the
 *   state listener are the real code.
 * @why Chris 2026-12-04 (Parrot phone, an album, the network lost mid-song): "when I came back out and had internet
 *   connexion again the device still played the one song and didn't continue (it stopped at the end of the song)",
 *   and the queue looked emptied. The retry ran while the account could not be reached: it restarted the media proxy
 *   for kept songs only (every queued address went dead) and handed the player a queue cut down to the kept songs, or
 *   none. While the account cannot be reached the player is left as it is, on the failed song with its queue, and the
 *   retry is kept for when the network is back (the native player loads the song again by itself then).
 * @why Bugsink PARROT-MOBILE-3, 2026-12-10 (Parrot Android 0.1.129, Pixel 10 Pro): "NO_PLAYABLE_FILE" reported from
 *   the retry. The retry checked the account (GET /storage/placement 13:23:09, answered), then building the queue
 *   checked it a second time; the network went in between, that second check hung until 13:26:16 and failed, so the
 *   proxy was restarted for kept songs only (none on that phone) and the queue was given up. The retry builds its
 *   queue on the one check it made.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Item = Record<string, unknown> & { id: string; key: string; url: string };
type State = { key: string | null; mediaId?: string | null; nextKey?: string | null; previousKey?: string | null; error?: string | null; positionMs?: number };

const state = vi.hoisted(() => ({
  setQueues: [] as Array<{ items: Item[]; start: number; positionMs: number }>,
  playerState: null as null | ((state: State) => void),
  /** When set, setQueue waits on it: the retry is still being prepared. */
  hold: null as null | Promise<void>,
  /** When set, the phone is offline: the account (the storage gateway) cannot be reached and the library has no file. */
  offline: false,
  /** When a number, the storage gateway answers that many more checks, then the network goes (the library stays readable). */
  gatewayChecksLeft: null as number | null,
  /** Every MediaProxy.start, with its client kind. */
  starts: [] as string[],
}));
const log = (step: string, detail: unknown) => console.info(`[PARROT-MOBILE-PLAYBACK-RECOVER-001] ${step}`, JSON.stringify(detail));

vi.mock("@space/shared/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@space/shared/api")>()), listProfiles: async () => ({ profiles: [{ id: "profile-main", isMain: true }] }) }));
vi.mock("@space/mobile-media-proxy", () => ({
  MediaProxy: {
    start: async (input: { config: { clientKind: string } }) => {
      state.starts.push(input.config.clientKind);
    },
    stop: async () => true,
    registerChunkedFile: async (file: { id: string }) => `http://127.0.0.1:9999/playback/chunked/${encodeURIComponent(file.id)}`,
    swapChunkedFile: async () => true,
    setNeighbours: async () => true,
    onDownload: () => () => undefined,
  },
  accountProxyConfig: async () => {
    if (state.offline) throw new Error("Network request failed");
    if (state.gatewayChecksLeft !== null) {
      if (state.gatewayChecksLeft <= 0) throw new Error("Network request failed");
      state.gatewayChecksLeft -= 1;
    }
    return { clientKind: "storage-tunnel" };
  },
}));
vi.mock("@space/mobile-audio-playback", () => ({
  AudioPlayback: {
    setQueue: async (items: Item[], start: number, positionMs: number) => {
      if (state.hold) await state.hold;
      state.setQueues.push({ items: [...items], start, positionMs });
      return { state: "buffering" };
    },
    addItems: async () => ({ state: "playing" }),
    getState: async () => ({ mediaId: null }),
    getUpNext: async () => [],
    setShuffle: async () => ({ state: "buffering" }),
    setGains: async () => undefined,
    setLimiting: async () => undefined,
    stop: async () => undefined,
    onState: (listener: (state: State) => void) => {
      state.playerState = listener;
      return {
        remove: () => {
          state.playerState = null;
        },
      };
    },
  },
}));
vi.mock("../src/lib/library", () => ({
  trackFiles: async (trackId: string) => {
    if (state.offline) throw new Error("NO_PLAYABLE_FILE");
    return [
      { id: `${trackId}-flac`, trackId, mime: "audio/flac", lossless: true, bitrateKbps: 1800, sizeBytes: 40_500_000, lightCopy: false, createdAt: 1 },
    ];
  },
  chunkedFile: async (file: { id: string; mime: string; sizeBytes: number }) => ({
    id: file.id,
    mime: file.mime,
    sizeBytes: file.sizeBytes,
    chunks: [{ objectKey: `library/chunks/${file.id}`, plainOffset: 0, plainSize: file.sizeBytes }],
  }),
  coverUri: async () => null,
  keptCoverUri: () => null,
}));
vi.mock("../src/lib/kept", () => ({ keptFileIdFor: () => null, keptLayout: (file: unknown) => file }));
vi.mock("../src/lib/evenVolume", () => ({ getEvenVolume: () => ({ on: false, level: "normal" }), subscribeEvenVolume: () => () => undefined }));
vi.mock("../src/lib/streamSlot", () => ({ acquireStream: async () => "play", releaseStream: async () => undefined }));

import { setCaughtErrorSink } from "@space/error-report/caught";
import { isRecovering, playTracks, stopPlayback } from "../src/lib/playback";

const song = (id: string, title: string, number: number) => ({
  id,
  albumId: "al-hollow-machine",
  title,
  artistName: "NULLREDUX_EXE",
  number,
  disc: 1,
  durationMs: 240_000,
  cover: null,
});
const intro = song("tr-boot", "Boot Sequence", 1);
const armored = song("tr-armored", "Armored Frame", 2);
const outro = song("tr-shutdown", "Shutdown", 3);
const album = [intro, armored, outro];

/** Lets the recovery's awaited steps (file lookups, setQueue) run: microtasks only, no wall clock. */
const settle = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};
const lastQueue = () => state.setQueues[state.setQueues.length - 1];
const playing = (trackId: string) => lastQueue().items.find((item) => item.id === trackId)!;
/** The player sits on `trackId` with the error Chris saw (it repeats its state while it does). */
const fails = async (trackId: string, positionMs: number) => {
  const item = playing(trackId);
  const failed = { key: item.key, mediaId: trackId, error: "ERROR_CODE_IO_BAD_HTTP_STATUS", positionMs };
  log("player.error", failed);
  state.playerState!(failed);
  state.playerState!(failed);
  await settle();
};

describe("a song the player stops on with an error (PAR-PLAY-12)", () => {
  beforeEach(async () => {
    await stopPlayback();
    state.setQueues = [];
    state.offline = false;
    state.gatewayChecksLeft = null;
    state.starts = [];
  });

  it("is queued again once from where it stopped, with the same queue around it", async () => {
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    expect(state.setQueues).toHaveLength(1);
    const firstKey = playing("tr-armored").key;

    await fails("tr-armored", 0);

    log("queues", state.setQueues.map((queue) => ({ start: queue.start, positionMs: queue.positionMs, keys: queue.items.map((item) => item.key) })));
    expect(state.setQueues).toHaveLength(2);
    const retry = lastQueue();
    expect(retry.items.map((item) => item.id)).toEqual(["tr-boot", "tr-armored", "tr-shutdown"]);
    expect(retry.items[retry.start].id).toBe("tr-armored");
    expect(retry.items[retry.start].key).not.toBe(firstKey);
    expect(retry.items[retry.start].album).toBe("Hollow Machine");
    expect(retry.positionMs).toBe(0);
  });

  it("@bugfix @regression-proof builds its retry on the one account check it made when the network goes right after", async () => {
    // Bugsink PARROT-MOBILE-3: the retry's own check answered, a second check while building the queue failed, the
    // proxy restarted for kept songs only and "NO_PLAYABLE_FILE" was reported.
    const reports: string[] = [];
    setCaughtErrorSink((error) => reports.push(error instanceof Error ? error.message : String(error)));
    try {
      await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
      state.gatewayChecksLeft = 1;
      await fails("tr-armored", 30_000);
      log("network_gone_mid_retry", { starts: state.starts, queues: state.setQueues.length, reports });
      expect(state.starts).not.toContain("offline");
      expect(reports).toEqual([]);
      expect(state.setQueues).toHaveLength(2);
      expect(lastQueue().items.map((item) => item.id)).toEqual(["tr-boot", "tr-armored", "tr-shutdown"]);
      expect(lastQueue().items[lastQueue().start].id).toBe("tr-armored");
      expect(lastQueue().positionMs).toBe(30_000);
    } finally {
      setCaughtErrorSink(undefined);
    }
  });

  it("resumes at the position the error stopped it", async () => {
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 0 });
    await fails("tr-boot", 42_000);
    expect(state.setQueues).toHaveLength(2);
    expect(lastQueue().positionMs).toBe(42_000);
    expect(lastQueue().items[lastQueue().start].id).toBe("tr-boot");
  });

  it("is not retried a second time: the plain message stays, no loop", async () => {
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    await fails("tr-armored", 0);
    await fails("tr-armored", 0);
    log("queues", state.setQueues.length);
    expect(state.setQueues).toHaveLength(2);
  });

  it("gets its retry back when a queue is started again", async () => {
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    await fails("tr-armored", 0);
    await fails("tr-armored", 0);
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    expect(state.setQueues).toHaveLength(3);
    await fails("tr-armored", 0);
    expect(state.setQueues).toHaveLength(4);
  });

  it("leaves a state without an error alone", async () => {
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    state.playerState!({ key: playing("tr-armored").key, mediaId: "tr-armored", error: null, positionMs: 1_000 });
    await settle();
    expect(state.setQueues).toHaveLength(1);
  });

  it("@bugfix @regression-proof holds the plain message back while its one retry is prepared, shows it once that fails", async () => {
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    const item = playing("tr-armored");
    const failed = { key: item.key, mediaId: "tr-armored", error: "ERROR_CODE_IO_BAD_HTTP_STATUS", positionMs: 0 };
    let release!: () => void;
    state.hold = new Promise<void>((resolve) => (release = resolve));
    state.playerState!(failed);
    await settle();
    log("retry_pending", { recovering: isRecovering(failed) });
    expect(isRecovering(failed)).toBe(true);
    expect(isRecovering({ ...failed, error: null })).toBe(false);
    release();
    state.hold = null;
    await settle();
    expect(isRecovering(failed)).toBe(false);
    // The retried song fails as well: no second retry, and the message shows.
    const again = { ...failed, key: playing("tr-armored").key };
    state.playerState!(again);
    await settle();
    log("second_failure", { recovering: isRecovering(again), queues: state.setQueues.length });
    expect(isRecovering(again)).toBe(false);
    expect(state.setQueues).toHaveLength(2);
  });

  it("@bugfix @regression-proof waits at the failed song while offline: the proxy and the queue are left as they are", async () => {
    // Chris 2026-12-04: the network went mid-album, the song ended, the next one could not load, and the queue looked
    // emptied: the retry restarted the proxy for kept songs only and queued what was kept (nothing).
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    const startsBefore = [...state.starts];
    state.offline = true;
    await fails("tr-shutdown", 0);
    log("offline_wait", { starts: state.starts, queues: state.setQueues.length });
    expect(state.starts).toEqual(startsBefore);
    expect(state.starts).not.toContain("offline");
    expect(state.setQueues).toHaveLength(1);
    // Not "retrying": the plain message shows while the phone is offline.
    expect(isRecovering({ key: playing("tr-shutdown").key, error: "ERROR_CODE_IO_BAD_HTTP_STATUS" })).toBe(false);
  });

  it("@bugfix @regression-proof leaves the queue alone when Play is pressed offline, and keeps the retry for when the network is back", async () => {
    // Chris 2026-12-04: "I pressed play while offline, when I came back out ... it didn't continue".
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "Hollow Machine", tracks: album, startIndex: 1 });
    const key = playing("tr-shutdown").key;
    state.offline = true;
    await fails("tr-shutdown", 0);
    // Play pressed offline: the native player loads the song again (the error clears) and fails the same way.
    state.playerState!({ key, mediaId: "tr-shutdown", error: null, positionMs: 0 });
    const again = { key, mediaId: "tr-shutdown", error: "ERROR_CODE_IO_NETWORK_CONNECTION_FAILED", positionMs: 0 };
    log("player.error", again);
    state.playerState!(again);
    await settle();
    log("play_offline", { starts: state.starts, queues: state.setQueues.length });
    expect(state.starts).not.toContain("offline");
    expect(state.setQueues).toHaveLength(1);
    // The network is back. The native player loads the song again by itself; should that still fail, the one retry
    // is there and queues the whole album again from the failed song.
    state.offline = false;
    state.playerState!({ key, mediaId: "tr-shutdown", error: null, positionMs: 0 });
    const back = { key, mediaId: "tr-shutdown", error: "ERROR_CODE_IO_BAD_HTTP_STATUS", positionMs: 0 };
    log("player.error", back);
    state.playerState!(back);
    await settle();
    log("network_back_retry", { queues: state.setQueues.length });
    expect(state.setQueues).toHaveLength(2);
    expect(lastQueue().items.map((item) => item.id)).toEqual(["tr-boot", "tr-armored", "tr-shutdown"]);
    expect(lastQueue().items[lastQueue().start].id).toBe("tr-shutdown");
    // That retry reached the player: a further failure is left to the plain message.
    await fails("tr-shutdown", 0);
    expect(state.setQueues).toHaveLength(2);
  });
});
