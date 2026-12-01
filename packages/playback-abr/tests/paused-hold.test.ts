/**
 * @test-id PLAYBACK-ABR-PAUSED-HOLD-001
 * @level unit
 * @req PLAY-ABR-01[badger-desktop,badger-mobile,badger-tv]
 * @bugfix
 * @regression-proof
 *
 * desktop-e2e, badger-desktop 0.1.107 (run 61701, `playback-audio-switch.e2e.test.ts` "the a key opens the same audio
 * menu; picking English (mono) while paused keeps the pause"): the user paused, picked another audio track, mpv
 * refreshed its demuxer and the buffer read under BUFFER_CRITICAL_S for a moment. The network rules took that as an
 * emergency and stepped 360p down to 240p ("bandwidth is 0.1 Mbps", on rungs of ~9 kbps), a reload the user never
 * asked for. A paused player cannot freeze, so a low buffer while paused is no verdict on the link: downshifts are held
 * (`downshiftHeld: "paused"`) until playback resumes, and a buffer still short then steps down at once.
 */
import { describe, expect, it } from "vitest";
import {
  createAbrController,
  noteFirstFrame,
  noteLaunch,
  noteLoadStarted,
  noteSessionStarted,
  stepNetworkAbr,
  type AbrAction,
  type CacheConfig,
  type Variant,
} from "../src";

const LOG = "[abr-paused-hold]";
const CACHE: CacheConfig = { cacheSecs: 16, demuxerMaxBytes: 96 * 1024 * 1024 };
const v = (id: string, quality: string, bitrateKbps: number): Variant => ({ id, quality, codec: "h264", bitrateKbps });
// The e2e fixture's two rungs.
const ladder = [v("p360", "360p", 9), v("p240", "240p", 6)];
const LINK_BPS = 100_000;

const playingController = () => {
  const ctrl = createAbrController(ladder, { quality: "360p", force: false }, 0, null);
  noteLaunch(ctrl);
  noteSessionStarted(ctrl, 0);
  noteLoadStarted(ctrl, 0);
  noteFirstFrame(ctrl, 500);
  return ctrl;
};

const sample = (nowMs: number, bufferSeconds: number, flags: { paused?: boolean; pausedForCache?: boolean } = {}) => ({
  nowMs,
  voConfigured: true,
  pausedForCache: flags.pausedForCache ?? false,
  paused: flags.paused ?? false,
  bufferSeconds,
  cacheReachedEof: false,
  netBps: LINK_BPS,
  cache: CACHE,
});

const describeAction = (action: AbrAction) => JSON.stringify(action.kind === "switch" ? { kind: action.kind, targetId: action.targetId, reason: action.reason } : action);

describe("network ABR while the user has paused (PLAY-ABR-01)", () => {
  it("@bugfix @regression-proof an audio switch while paused empties the buffer: no downshift while paused", () => {
    const ctrl = playingController();
    for (let t = 1; t <= 20; t++) stepNetworkAbr(ctrl, ladder, sample(t * 1000, 12));
    const actions: AbrAction[] = [];
    // Paused, then the track switch's demuxer refresh: the buffer reads near zero for a few seconds.
    for (let t = 21_000; t <= 30_000; t += 500) actions.push(stepNetworkAbr(ctrl, ladder, sample(t, 0.2, { paused: true })));
    console.info(`${LOG} actions while paused: ${actions.map(describeAction).join(" ")}`);
    console.info(`${LOG} currentId=${ctrl.quality.currentId} ewmaBps=${ctrl.ewmaBps}`);
    expect(actions.filter((a) => a.kind === "switch")).toEqual([]);
    expect(actions.at(-1)).toEqual({ kind: "hold", downshiftHeld: "paused" });
    expect(ctrl.quality.currentId).toBe("p360");
  });

  it("a buffer still critical when playback resumes steps down at once", () => {
    const ctrl = playingController();
    for (let t = 1; t <= 20; t++) stepNetworkAbr(ctrl, ladder, sample(t * 1000, 12));
    for (let t = 21_000; t <= 25_000; t += 500) stepNetworkAbr(ctrl, ladder, sample(t, 0.2, { paused: true }));
    const resumed = stepNetworkAbr(ctrl, ladder, sample(25_500, 0.2));
    console.info(`${LOG} first action after resume: ${describeAction(resumed)}`);
    expect(resumed).toMatchObject({ kind: "switch", targetId: "p240", trigger: "network" });
  });

  it("a pause for cache is not the user's pause: an underrun still steps down", () => {
    const ctrl = playingController();
    for (let t = 1; t <= 20; t++) stepNetworkAbr(ctrl, ladder, sample(t * 1000, 12));
    let switched: AbrAction | null = null;
    for (let t = 21_000; t <= 30_000 && switched === null; t += 500) {
      const action = stepNetworkAbr(ctrl, ladder, sample(t, 0, { paused: true, pausedForCache: true }));
      if (action.kind === "switch") switched = action;
    }
    console.info(`${LOG} pause-for-cache outcome: ${switched ? describeAction(switched) : "no switch"}`);
    expect(switched).toMatchObject({ kind: "switch", targetId: "p240" });
  });
});
