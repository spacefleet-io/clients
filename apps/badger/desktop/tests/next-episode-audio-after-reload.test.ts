/**
 * @req PLAY-TRACK-01 @req PLAY-TRACK-04
 * @bugfix @regression-proof next-episode-audio-ignored-on-reload
 *
 * Nadège's feedback (2026-12-11, feedback 8bcccf23): she watches a show in English (remembered audio `en`, Settings
 * "Default audio language" English); the OSC "next episode" button started the next episode in French.
 *
 * Her log: `[osc-action] navigating to next episode` → `[track-prefs] play-start selection … audioSource=prefs` (the
 * app chose English) → `loadStream: reload loadfile track options` (the episode is a `loadfile replace` in the same
 * mpv, carrying the app's choice as the per-load `aid`) → `reload loadfile done` → mpv's `file-loaded` only AFTER
 * that, and no `audio apply: … setting aid` line at all.
 *
 * mpv can ignore a per-load `aid` on a reload (issue #25 P18-aid2: "Setting option 'aid' = '2'", then
 * "● Audio --aid=1"), so the engine's audio apply reads the live `aid` and sets the app's choice again. It ran when the
 * reload was revealed, before mpv had loaded the new file: it read the per-load / previous value, saw the app's aid,
 * stopped, and never looked again. mpv then opened the episode on its first rendition, French.
 *
 * Fix: the audio apply runs again on every mpv `file-loaded`, when mpv has chosen the new file's tracks.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  enforceAppAudioTrack,
  hlsAudioTrackFor,
  resolvePlaybackAudioState,
  resolvePlaybackStartTracks,
} from "../src/renderer/src/lib/mpvPlaybackSelection";

const TAG = "[next-episode-audio-after-reload]";

const audioTrack = (episodeId: string, id: string, language: string, isDefault: boolean) => ({
  id,
  episodeId,
  language,
  label: language === "fr" ? "Français" : "English",
  isDefault,
  codec: "aac",
  initKey: `init-${id}`,
  initSize: 100,
  durationSeconds: 1500,
  totalSize: 1000,
  chunks: [{ key: `${id}-1`, size: 1000, durationSeconds: 1500 }],
});

// Episode 1 lists English first; episode 2 lists French first and flags it default (a French release of the show).
const tracks = [
  audioTrack("ep1", "ep1-en", "en", true),
  audioTrack("ep1", "ep1-fr", "fr", false),
  audioTrack("ep2", "ep2-fr", "fr", true),
  audioTrack("ep2", "ep2-en", "en", false),
];
const prefs = { audioLanguage: "en", subtitle: { language: "fr", format: "srt" }, updatedAt: "2026-12-11T15:00:00.000Z" };

/** mpv over JSON IPC: `aid` reads the selected track (or, before the new file loads, the previous/per-load value). */
class FakeMpv {
  aid: number;
  timePos: number | null;
  readonly sets: number[] = [];
  readonly timeline: number[];
  constructor(aid: number, timePos: number | null, timeline: number[] = []) {
    this.aid = aid;
    this.timePos = timePos;
    this.timeline = timeline;
  }
  readAid = async () => this.aid;
  readTimePos = async () => {
    const next = this.timeline.shift();
    if (next !== undefined) this.timePos = next;
    return this.timePos;
  };
  setAid = async (aid: number) => {
    this.sets.push(aid);
    this.aid = aid;
  };
}

const appAidFor = (episodeId: string) => {
  const { audioDefault, audioSource } = resolvePlaybackStartTracks({
    audioTracks: tracks as never,
    subtitleTracks: [],
    episodeId,
    prefs: prefs as never,
    defaults: { audioLanguage: "en", originalLanguage: "en", subtitle: { language: "en" }, subtitleSetAt: null },
  });
  const { options, selectedAudioId } = resolvePlaybackAudioState({
    audioTracks: tracks as never,
    preferredAudioLanguage: "en",
    episodeId,
    selectedAudioId: audioDefault,
  });
  const aid = hlsAudioTrackFor(options, selectedAudioId);
  console.info(`${TAG} ${episodeId}: audioDefault=${audioDefault} audioSource=${audioSource} selected=${selectedAudioId} aid=${aid}`);
  return { audioDefault, audioSource, aid };
};

describe("the next episode plays the remembered audio after a reload in the same mpv (PLAY-TRACK-01, PLAY-TRACK-04)", () => {
  it("@req PLAY-TRACK-01[badger-desktop] @req PLAY-TRACK-04[badger-desktop] the app chooses English in both episodes, whatever the file order", () => {
    expect(appAidFor("ep1")).toEqual({ audioDefault: "ep1-en", audioSource: "prefs", aid: 1 });
    expect(appAidFor("ep2")).toEqual({ audioDefault: "ep2-en", audioSource: "prefs", aid: 2 });
  });

  it("@req PLAY-TRACK-04[badger-desktop] @bugfix @regression-proof replays Nadège's next episode: mpv ignored the per-load aid, the check after file-loaded sets English", async () => {
    const { aid } = appAidFor("ep2");
    expect(aid).toBe(2);
    // Revealed before mpv's file-loaded: the live aid still reads the per-load value, the check finds nothing to do.
    const mpv = new FakeMpv(2, null);
    const beforeLoad = await enforceAppAudioTrack({ aid: 2, readAid: mpv.readAid, readTimePos: mpv.readTimePos, cancelled: () => false, oscPickHeld: () => false, setAid: mpv.setAid, intervalMs: 0 });
    console.info(`${TAG} apply at reveal (before file-loaded): ${JSON.stringify(beforeLoad)}`);
    expect(beforeLoad.outcome).toBe("matched");
    // mpv loads the episode and ignores aid=2: French, its first rendition, plays.
    mpv.aid = 1;
    mpv.timeline.push(0.1, 0.6, 1.3);
    const afterLoad = await enforceAppAudioTrack({ aid: 2, readAid: mpv.readAid, readTimePos: mpv.readTimePos, cancelled: () => false, oscPickHeld: () => false, setAid: mpv.setAid, intervalMs: 0 });
    console.info(`${TAG} apply after file-loaded: ${JSON.stringify(afterLoad)} sets=${JSON.stringify(mpv.sets)}`);
    expect(afterLoad).toEqual({ outcome: "set", liveAid: 1 });
    expect(mpv.sets).toEqual([2]);
    expect(mpv.aid).toBe(2);
  });

  it("@req PLAY-TRACK-04[badger-desktop] an OSC audio pick or a cancelled run never sets the app's aid", async () => {
    const picked = new FakeMpv(1, 5);
    expect((await enforceAppAudioTrack({ aid: 2, readAid: picked.readAid, readTimePos: picked.readTimePos, cancelled: () => false, oscPickHeld: () => true, setAid: picked.setAid, intervalMs: 0 })).outcome).toBe("skipped");
    const cancelled = new FakeMpv(1, 5);
    expect((await enforceAppAudioTrack({ aid: 2, readAid: cancelled.readAid, readTimePos: cancelled.readTimePos, cancelled: () => true, oscPickHeld: () => false, setAid: cancelled.setAid, intervalMs: 0 })).outcome).toBe("skipped");
    expect([...picked.sets, ...cancelled.sets]).toEqual([]);
  });

  it("@req PLAY-TRACK-04[badger-desktop] @bugfix @regression-proof the engine runs the audio apply again on every mpv file-loaded", () => {
    const engine = readFileSync(resolve(__dirname, "../src/renderer/src/lib/useMpvPlaybackEngine.ts"), "utf8");
    const start = engine.indexOf("// PLAY-TRACK-04: mpv plays the app's audio choice");
    expect(start).toBeGreaterThan(0);
    const deps = engine.slice(engine.indexOf("}, [open, lifecycle, isReadyToReveal, audioOptions, selectedAudioId", start)).split("\n")[0];
    console.info(`${TAG} audio apply deps: ${deps}`);
    expect(deps).toContain("mpvFileLoads");
    expect(engine).toMatch(/msg\.type === "file_loaded"\) setMpvFileLoads\(/);
  });
});
