/**
 * @test-id PARROT-DESKTOP-LOUDNESS-YIELDS-001
 * @level integration (the real loudness pass over a real local HTTP server; the IPC bridge and Web Audio's decoder are stand-ins)
 * @req PAR-PLAY-18[parrot]
 * @bugfix @regression-proof
 * @why Bugsink PARROT-DESKTOP-8 (incident #8333): during a large import, Parrot 0.1.179 kept downloading whole songs to
 *   measure them, two or three at once (each library reload started a pass beside the song a stopped pass still read),
 *   while the song the user played waited for data three times and was still not loaded after 54 s.
 * @covers apps/parrot/desktop/src/renderer/src/loudness.ts
 */
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParrotDesktopTrack } from "../src/shared/ipc";
import { TEMPO_DETECTOR_VERSION } from "@space/tempo";
import { holdMeasuring, startLoudnessPass } from "../src/renderer/src/loudness";

const ID = "[PARROT-DESKTOP-LOUDNESS-YIELDS-001]";
const renderer = globalThis as { window?: unknown; OfflineAudioContext?: unknown };
const log = (message: string, data?: unknown) => console.log(`${ID} ${message}`, data === undefined ? "" : JSON.stringify(data));

const RATE = 48_000;
const tone = Float32Array.from({ length: 3 * RATE }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / RATE));
const song = (id: string) => ({ id, fileId: id, gainDb: null, bpmSource: "user", durationMs: 3000 }) as unknown as ParrotDesktopTrack;

describe("@req PAR-PLAY-18 measuring leaves the connection to the playing song", () => {
  /** Reads the server got, and the answers it has not ended yet, by song. */
  let asked: string[] = [];
  const open = new Map<string, http.ServerResponse>();
  let server: http.Server;
  let stops: Array<() => void> = [];
  const pass = (ids: string[]) => {
    const stop = startLoudnessPass(ids.map(song), TEMPO_DETECTOR_VERSION, () => undefined);
    stops.push(stop);
    return stop;
  };
  const send = (id: string) => {
    log("the server ends a song", { id });
    open.get(id)!.end("song");
  };
  const reading = (id: string) => vi.waitFor(() => expect([...open.keys()]).toEqual([id]), { timeout: 3000 });
  /** Real time on purpose: the reads go over a real socket, and what is checked is that none begins. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  beforeEach(async () => {
    asked = [];
    server = http.createServer((req, res) => {
      const id = req.url!.slice(1);
      asked.push(id);
      open.set(id, res);
      res.once("close", () => {
        open.delete(id);
        log("a read closed", { id, sent: res.writableFinished });
      });
      log("a read began", { id, open: [...open.keys()] });
      res.writeHead(200);
      res.write("the ");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    renderer.window = {
      parrot: {
        measureUrl: async (id: string) => `http://127.0.0.1:${port}/${id}`,
        saveLoudness: async () => ({ ok: true, library: {} }),
      },
    };
    renderer.OfflineAudioContext = class {
      decodeAudioData = async () => ({ numberOfChannels: 1, sampleRate: RATE, getChannelData: () => tone });
    };
  });

  afterEach(async () => {
    for (const stop of stops) stop();
    stops = [];
    holdMeasuring(false);
    server.closeAllConnections();
    server.close();
    await settle();
    delete renderer.window;
    delete renderer.OfflineAudioContext;
  });

  it("a song that starts loading stops the read under way, and measuring reads that song again once it has loaded", async () => {
    pass(["hold-a", "hold-b"]);
    await reading("hold-a");
    holdMeasuring(true);
    await vi.waitFor(() => expect(open.size).toBe(0));
    await settle();
    log("held", { asked });
    expect(asked).toEqual(["hold-a"]);
    holdMeasuring(false);
    await reading("hold-a");
    send("hold-a");
    await reading("hold-b");
    log("released", { asked });
    expect(asked).toEqual(["hold-a", "hold-a", "hold-b"]);
  });

  it("a pass started while a song loads reads nothing until it has loaded", async () => {
    holdMeasuring(true);
    pass(["late-a"]);
    await settle();
    expect(asked).toEqual([]);
    holdMeasuring(false);
    await reading("late-a");
  });

  it("a library reload that puts new songs first does not read a second song beside the one being read, nor read that one twice", async () => {
    const stop = pass(["reload-a"]);
    await reading("reload-a");
    stop();
    pass(["reload-new", "reload-a"]);
    await settle();
    log("reloaded", { asked, open: [...open.keys()] });
    expect([...open.keys()]).toEqual(["reload-a"]);
    send("reload-a");
    await reading("reload-new");
    send("reload-new");
    await settle();
    expect(asked).toEqual(["reload-a", "reload-new"]);
  });

  it("a song being read that left the library is waited for, not joined by a second read", async () => {
    const stop = pass(["gone-a"]);
    await reading("gone-a");
    stop();
    pass(["gone-b"]);
    await settle();
    expect(asked).toEqual(["gone-a"]);
    send("gone-a");
    await reading("gone-b");
  });
});
