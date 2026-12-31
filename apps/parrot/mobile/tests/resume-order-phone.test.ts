/**
 * @test-id PARROT-MOBILE-RESUME-ORDER-001
 * @level unit
 * @req PAR-HOME-01[parrot]
 * @why Chris 2026-11-30: Home's Resume puts the last queue back as it stood. On the phone the whole list goes to the
 *   native player with the restored song to start on, so Previous goes back through the songs before it; with shuffle
 *   on, the saved play order goes with it (indices into the list the player gets) and the player draws nothing new.
 *   A song left out of the player's list (no file) leaves the rest of the order as it was; an order that does not fit
 *   the list is not sent, and the player draws one. Shuffle off never sends an order. The native player, the media
 *   proxy and the library are replaced; playTracks is the real code.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  calls: [] as Array<[string, ...unknown[]]>,
}));
const log = (step: string, detail: unknown) => console.info(`[PARROT-MOBILE-RESUME-ORDER-001] ${step}`, JSON.stringify(detail));

vi.mock("@space/shared/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@space/shared/api")>()), listProfiles: async () => ({ profiles: [{ id: "profile-main", isMain: true }] }) }));
vi.mock("@space/mobile-media-proxy", () => ({
  MediaProxy: {
    start: async () => undefined,
    registerChunkedFile: async (file: { id: string }) => `http://127.0.0.1:9999/${file.id}`,
    onDownload: () => () => undefined,
  },
  accountProxyConfig: async () => ({ clientKind: "storage-tunnel" }),
}));
vi.mock("@space/mobile-audio-playback", () => ({
  AudioPlayback: {
    setQueue: async (items: Array<{ id: string }>, start: number, positionMs: number, order?: number[]) => {
      state.calls.push(["setQueue", items.map((item) => item.id), start, positionMs, order]);
      return { state: "buffering" };
    },
    setShuffle: async (on: boolean) => {
      state.calls.push(["setShuffle", on]);
      return { state: "buffering" };
    },
    setLimiting: async () => undefined,
    onState: () => ({ remove: () => undefined }),
  },
}));
vi.mock("../src/lib/evenVolume", () => ({ getEvenVolume: () => ({ on: false, level: "normal" }), subscribeEvenVolume: () => () => undefined }));
vi.mock("../src/lib/library", () => ({
  trackFiles: async (trackId: string) =>
    trackId === "tr-nofile"
      ? []
      : [{ id: `file-${trackId}`, trackId, mime: "audio/flac", lossless: true, bitrateKbps: null, sizeBytes: 1000, lightCopy: false, createdAt: 0 }],
  chunkedFile: async (file: { id: string; mime: string; sizeBytes: number }) => ({ ...file, chunks: [] }),
  coverUri: async () => null,
  keptCoverUri: () => null,
}));
vi.mock("../src/lib/kept", () => ({ keptFileIdFor: () => null, keptLayout: (file: unknown) => file }));
vi.mock("../src/lib/streamSlot", () => ({ acquireStream: async () => "play", releaseStream: async () => undefined }));

import { itemOrder, playTracks } from "../src/lib/playback";

const track = (id: string) => ({ id, albumId: "al", title: id, artistName: "Linnet Park", number: 1, disc: 1, durationMs: 1000, cover: null });

describe("Resume's saved queue on the phone's player", () => {
  beforeEach(() => {
    state.calls = [];
  });

  it("shuffled: the whole list with the restored song in the middle and the saved play order, then shuffle on", async () => {
    // Queued a, b, c, d; played c, a, d, b; on d (the third played): c and a stay behind it for Previous.
    const tracks = ["a", "b", "c", "d"].map(track);
    await playTracks({ token: "t", libraryKey: "k", tracks: tracks as never, startIndex: 3, startPositionMs: 42_000, shuffle: true, order: [2, 0, 3, 1] });
    log("calls", state.calls);
    expect(state.calls).toEqual([
      ["setQueue", ["a", "b", "c", "d"], 3, 42_000, [2, 0, 3, 1]],
      ["setShuffle", true],
    ]);
  });

  it("a song with no file is left out and the rest keep their order", async () => {
    const tracks = ["a", "tr-nofile", "c", "d"].map(track);
    await playTracks({ token: "t", libraryKey: "k", tracks: tracks as never, startIndex: 3, shuffle: true, order: [2, 1, 3, 0] });
    log("calls", state.calls);
    // Items a, c, d (0, 1, 2): c, d, a.
    expect(state.calls[0]).toEqual(["setQueue", ["a", "c", "d"], 2, 0, [1, 2, 0]]);
  });

  it("shuffle off sends no order, and an order that does not fit the list is not sent", async () => {
    const tracks = ["a", "b", "c"].map(track);
    await playTracks({ token: "t", libraryKey: "k", tracks: tracks as never, startIndex: 1, shuffle: false, order: [2, 0, 1] });
    await playTracks({ token: "t", libraryKey: "k", tracks: tracks as never, startIndex: 1, shuffle: true, order: [0, 0, 1] });
    log("calls", state.calls);
    expect(state.calls).toEqual([
      ["setQueue", ["a", "b", "c"], 1, 0, undefined],
      ["setShuffle", false],
      ["setQueue", ["a", "b", "c"], 1, 0, undefined],
      ["setShuffle", true],
    ]);
  });

  it("itemOrder maps the saved order onto the player's items", () => {
    expect(itemOrder(undefined, [0, 1], 2)).toBeUndefined();
    expect(itemOrder([1, 0], [0, 1], 2)).toEqual([1, 0]);
    expect(itemOrder([2, 1, 0], [0, -1, 1], 2)).toEqual([1, 0]);
    expect(itemOrder([1, 1], [0, 1], 2)).toBeUndefined();
  });
});
