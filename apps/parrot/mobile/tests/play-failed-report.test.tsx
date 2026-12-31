/**
 * @test-id PARROT-MOBILE-PLAY-FAILED-REPORT-001
 * @level unit
 * @req REL-LOG-06[parrot]
 * @bugfix @regression-proof
 * @why Chris 2026-12-07, about 21:15 CET (Pixel 10 Pro, Parrot 0.1.108 from F-Droid, a song of "The Hollow Machine"):
 *   "Couldn't play this song. Try again in a moment." and nothing in Bugsink; the gateway logs end at the storage
 *   placement call, so the failing step was somewhere on the phone after it and could not be told from outside. A
 *   song that cannot start is now reported (when the user turned error reports on) with where it was shown, the step
 *   of starting it that failed and the native code, and the log line names the step too. Cancel at "Play here
 *   instead?" and a song with no file are not failures and are not reported. A song the player stops on for good
 *   (its one retry used) is reported as the player's error. The native player, the media proxy and the library are
 *   replaced; usePlay, playTracks and the reporting hook are the real code.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Item = Record<string, unknown> & { id: string; key: string };
type State = { key: string | null; mediaId?: string | null; error?: string | null; positionMs?: number };

const h = vi.hoisted(() => ({
  /** The next setQueue answer: a native rejection, or a plain state. */
  setQueueFails: null as null | Error,
  /** The next acquireStream answer. */
  stream: "play" as "play" | "cancel",
  /** trackFiles answers no file at all. */
  noFile: false,
  playerState: null as null | ((state: State) => void),
  queues: [] as Item[][],
  logs: [] as Array<{ event: string; fields: Record<string, unknown> }>,
}));
const P = "[PARROT-MOBILE-PLAY-FAILED-REPORT-001]";

vi.mock("react-native", () => ({ Alert: { alert: () => undefined }, Platform: { OS: "android" } }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined }) }));
vi.mock("@space/shared/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@space/shared/api")>()), listProfiles: async () => ({ profiles: [{ id: "profile-main", isMain: true }] }) }));
vi.mock("@space/shared/dailyHello", () => ({ noteHelloPlay: () => undefined }));
vi.mock("@space/mobile-media-proxy", () => ({
  MediaProxy: {
    start: async () => undefined,
    stop: async () => true,
    registerChunkedFile: async (file: { id: string }) => `http://127.0.0.1:9999/playback/chunked/${encodeURIComponent(file.id)}`,
    swapChunkedFile: async () => true,
    setNeighbours: async () => true,
    onDownload: () => () => undefined,
  },
  accountProxyConfig: async () => ({ clientKind: "storage-tunnel" }),
}));
vi.mock("@space/mobile-audio-playback", () => ({
  AudioPlayback: {
    setQueue: async (items: Item[]) => {
      if (h.setQueueFails) throw h.setQueueFails;
      h.queues.push(items);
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
      h.playerState = listener;
      return { remove: () => (h.playerState = null) };
    },
  },
}));
vi.mock("../src/lib/library", () => ({
  trackFiles: async (trackId: string) =>
    h.noFile ? [] : [{ id: `${trackId}-flac`, trackId, mime: "audio/flac", lossless: true, bitrateKbps: 1800, sizeBytes: 40_500_000, lightCopy: false, createdAt: 1 }],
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
vi.mock("../src/lib/streamSlot", () => ({ acquireStream: async () => h.stream, releaseStream: async () => undefined }));
vi.mock("../src/state/session", () => ({ useSignedIn: () => ({ token: "tok", libraryKey: "lk" }) }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: () => ({
    info: (event: string, fields: Record<string, unknown>) => h.logs.push({ event, fields }),
    warn: (event: string, fields: Record<string, unknown>) => h.logs.push({ event, fields }),
  }),
}));

import { setCaughtErrorSink, type ReportTags } from "@space/error-report/caught";
import { AudioPlayback } from "@space/mobile-audio-playback";
import { usePlayWith, type PlayControls } from "../src/state/usePlay";
import { playTracks, stopPlayback } from "../src/lib/playback";

const song = (id: string, title: string, number: number) => ({
  id,
  albumId: "al-hollow-machine",
  title,
  artistName: "NULLREDUX_EXE",
  number,
  disc: 1,
  durationMs: 240_000,
});
const album = [song("tr-boot", "Boot Sequence", 1), song("tr-armored", "Armored Frame", 2)];

let hook: PlayControls | null = null;
let renderer: ReactTestRenderer | null = null;
const Probe = () => {
  hook = usePlayWith(() => undefined);
  return null;
};
let reports: Array<{ error: unknown; tags: ReportTags }> = [];

const settle = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

beforeEach(async () => {
  await stopPlayback();
  h.setQueueFails = null;
  h.stream = "play";
  h.noFile = false;
  h.queues = [];
  h.logs = [];
  reports = [];
  setCaughtErrorSink((error, tags) => reports.push({ error, tags }));
  await act(async () => {
    renderer = create(<Probe />);
  });
});

afterEach(() => {
  setCaughtErrorSink(undefined);
  act(() => renderer?.unmount());
});

describe("a song that cannot start", () => {
  it("@bugfix @regression-proof is reported with the step that failed and the native code, and the log names them", async () => {
    h.setQueueFails = Object.assign(new Error("Player released"), { code: "audio_playback_failed" });
    let started: boolean | undefined;
    await act(async () => {
      started = await hook!.play(album, 1, { title: "The Hollow Machine" });
    });
    console.info(P, "reports =", JSON.stringify(reports.map((r) => r.tags)), "logs =", JSON.stringify(h.logs));
    expect(started).toBe(false);
    expect(hook!.error).toBe("parrot.album.playFailed");
    expect(reports).toEqual([{ error: h.setQueueFails, tags: { shown: "play", step: "set_queue", code: "audio_playback_failed" } }]);
    expect(h.logs).toContainEqual({ event: "play.start_failed", fields: { message: "Player released", step: "set_queue", code: "audio_playback_failed" } });
  });

  it("is reported from Play next as the queue's error", async () => {
    await act(async () => void (await hook!.play(album, 0, { title: "The Hollow Machine" })));
    const spy = vi.spyOn(AudioPlayback, "addItems").mockRejectedValueOnce(Object.assign(new Error("x"), { code: "audio_playback_failed" }));
    await act(async () => void (await hook!.queue([song("tr-shutdown", "Shutdown", 3)], "next", { title: "The Hollow Machine" })));
    spy.mockRestore();
    console.info(P, "queue reports =", JSON.stringify(reports.map((r) => r.tags)));
    expect(reports.map((r) => r.tags)).toEqual([{ shown: "queue", step: "add_items", code: "audio_playback_failed" }]);
  });

  it("is not reported when the user cancels at Play here instead, or when the song has no file", async () => {
    h.stream = "cancel";
    await act(async () => void (await hook!.play(album, 1)));
    h.stream = "play";
    h.noFile = true;
    await act(async () => void (await hook!.play(album, 1)));
    console.info(P, "reports after cancel and no file =", reports.length, "error =", hook!.error);
    expect(hook!.error).toBe("parrot.album.noPlayableFile");
    expect(reports).toEqual([]);
  });
});

describe("a song the player stops on for good", () => {
  it("@bugfix @regression-proof is reported as the player's error once its one retry is used", async () => {
    await playTracks({ token: "tok", libraryKey: "lk", albumTitle: "The Hollow Machine", tracks: album, startIndex: 1 });
    const fail = async () => {
      const item = h.queues[h.queues.length - 1].find((queued) => queued.id === "tr-armored")!;
      h.playerState!({ key: item.key, mediaId: "tr-armored", error: "ERROR_CODE_IO_BAD_HTTP_STATUS", positionMs: 0 });
      await settle();
    };
    await fail();
    expect(reports).toEqual([]);
    await fail();
    console.info(P, "player reports =", JSON.stringify(reports.map((r) => r.tags)));
    expect(reports.map((r) => r.tags)).toEqual([{ shown: "player", code: "error_code_io_bad_http_status" }]);
    expect((reports[0].error as Error).message).toBe("ERROR_CODE_IO_BAD_HTTP_STATUS");
  });
});
