/**
 * @bugfix early-audio-pick-loses-sound
 * @regression-proof
 *
 * #8001: picking another audio track in the first second of a film cut the sound; a short clip then ended at once,
 * a longer film jumped about a segment ahead.
 *
 * Cause: mpv refreshes a newly selected track with a demuxer seek to `time-pos - 1 s`. FFmpeg 8.1's HLS demuxer
 * refuses a seek before the playlist start ("Seek failed (Operation not permitted)"), so the new track is read from
 * the read-ahead position instead.
 *
 * Fix: sf-select.lua holds the pick until `time-pos` reaches 1.25 s (MPV_TRACK_SWITCH_SAFE_SECONDS).
 *
 * Second cause, same symptom for a pick anywhere before the film's second keyframe: that refresh seek snaps to the
 * playlist start, which FFmpeg takes from the first packet it reads. The film's first keyframe (negative DTS, B-frame
 * delay) was dropped, and the picture jumped to the next keyframe, when that packet was audio (0), when it came from
 * another rung that starts later, or when FFmpeg's two roundings of the DTS differed by a microsecond.
 *
 * Fix: buildMasterPlaylist lists the video before the audio; the PlaybackServer lists the rung that starts earliest
 * first and serves init segments whose first DTS rounds one way (hlsFirstKeyframe.ts).
 *
 * Third cause (#8181): mpv had read the film to its end. Its refresh seek leaves the "end reached" flag set until the
 * demuxer thread runs it; decoders asking for packets before that never made the thread read again, and playback stalled
 * for good (seen when that thread woke up late on a busy host).
 *
 * Fix: a switch after the film was read to its end also seeks to the same place, which clears the flag.
 *
 * Drives the bundled mpv with the real sf-select.lua menu against the real PlaybackServer. Skips loudly without them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { requireMediaBinary, writeToneWav } from "@space/media-deps";
import { MPV_HR_SEEK_DEMUXER_OFFSET_SECONDS, resolveExternalMpvTarget } from "@space/mpv";
import { mpvEnv, mpvIpc, packageDashTrack, sleep } from "./_helpers/realMpvHls";

vi.mock("../src/main/api", () => ({
  downloadStorageObjectViaTunnelToSink: vi.fn(),
}));

import { PlaybackServer } from "../src/main/playbackServer";

const TAG = "[hls-early-audio-pick]";
const SF_SELECT = resolve(__dirname, "../../../../packages/mpv/resources/osc/sf-select.lua");
const FRENCH_AID = 2;
const LOW_RUNG_KBPS = 200;

const mpvTarget = process.platform === "linux" ? resolveExternalMpvTarget() : null;
const ffmpegOk =
  spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout?.includes("libx264") ?? false;
requireMediaBinary("ffmpeg with libx264", ffmpegOk);
requireMediaBinary("mpv (shipped bundle)", Boolean(mpvTarget && mpvTarget.kind !== "fallback"));
const runnable = Boolean(mpvTarget && mpvTarget.kind !== "fallback" && ffmpegOk);
if (!runnable) {
  console.warn(`${TAG} SKIP: platform=${process.platform} mpv=${mpvTarget?.kind ?? "n/a"} ffmpeg=${ffmpegOk}. Run \`bun run setup:binaries\`.`);
}

describe.skipIf(!runnable)("an audio pick in a film's first seconds (real mpv + sf-select.lua + PlaybackServer)", () => {
  let dir = "";
  let server: PlaybackServer | null = null;
  /**
   * whole: the first video DTS (-1328/16000 s) is a whole number of microseconds.
   * rounded: it is not (-1024/12288 s = -83333.3 us), so FFmpeg's two roundings of it differ by one.
   * late: neither, and the picture starts 21 ms after the film, so the init segment has an empty edit first.
   * rungs: the rung listed first has no B-frames (DTS 0); the one played starts at -0.083 s.
   */
  let films = { whole: "", rounded: "", late: "", rungs: "" };
  let mpv: ChildProcess | null = null;
  let sock = "";
  let logFile = "";
  const savedEnv = { ...process.env };

  const prop = async (name: string) => (await mpvIpc(sock, ["get_property", name])).data;
  const until = async (what: string, name: string, ok: (value: unknown) => boolean) => {
    const deadline = Date.now() + 15_000;
    let value: unknown;
    while (Date.now() < deadline) {
      value = await prop(name);
      if (ok(value)) return value;
      await sleep(20);
    }
    throw new Error(`${TAG} ${what}: ${name}=${JSON.stringify(value)}\n${readFileSync(logFile, "utf8").split("\n").slice(-60).join("\n")}`);
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "sf-hls-pick-"));
    const objects = join(dir, "objects");
    const tones = [440, 660].map((hz, i) => {
      const file = join(dir, `tone-${i}.wav`);
      writeToneWav(file, { hz, seconds: 2 });
      return file;
    });
    const encode = (name: string, bFrames: number) => {
      const src = join(dir, name);
      const enc = spawnSync("ffmpeg", [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "color=c=black:s=64x36:r=24:d=60",
        ...tones.flatMap((tone) => ["-stream_loop", "-1", "-i", tone]),
        "-map", "0:v", "-map", "1:a", "-map", "2:a", "-t", "60",
        "-c:v", "libx264", "-preset", "ultrafast", "-profile:v", "high", "-bf", String(bFrames), "-b_strategy", "0",
        // One keyframe per 12 s segment: a dropped first keyframe shows as a jump to 12 s.
        "-g", "288", "-keyint_min", "288", "-sc_threshold", "0", "-x264-params", "open_gop=0",
        "-c:a", "aac", "-b:a", "64k", src,
      ]);
      if (enc.status !== 0) throw new Error(`${TAG} fixture encode failed: ${enc.stderr?.toString()}`);
      return src;
    };
    const pack = (src: string, map: string, kind: string, lateSeconds = 0) =>
      packageDashTrack(
        ["-itsoffset", String(lateSeconds), "-i", src, "-map", map, "-c", "copy", "-map_chapters", "-1"], objects, kind, 12);
    process.env.SF_PLAYBACK_LOCAL_OBJECTS = "1";
    process.env.SF_PLAYBACK_LOCAL_OBJECTS_DIR = objects;
    server = new PlaybackServer();
    await server.start();
    server.setToken("test-token");
    const whole = encode("whole.mkv", 2);
    const rounded = encode("rounded.mp4", 2);
    const noDelay = encode("no-delay.mp4", 0);
    const audio = [
      { id: "a0", language: "en", label: "English", isDefault: true, track: pack(whole, "0:a:0", "a0") },
      { id: "a1", language: "fr", label: "French", isDefault: false, track: pack(whole, "0:a:1", "a1") },
    ];
    const video = (id: string, bitrateKbps: number, src: string, lateSeconds = 0) =>
      ({ id, quality: "source", bitrateKbps, width: 64, height: 36, track: pack(src, "0:v:0", id, lateSeconds) });
    films = {
      whole: server.createHlsSession({ videos: [video("v0", 300, whole)], audio }).url,
      rounded: server.createHlsSession({ videos: [video("v1", 300, rounded)], audio }).url,
      late: server.createHlsSession({ videos: [video("v4", 300, rounded, 0.021)], audio }).url,
      rungs: server.createHlsSession({ videos: [video("v2", 300, noDelay), video("v3", LOW_RUNG_KBPS, whole)], audio }).url,
    };
  }, 120_000);

  afterEach(() => {
    if (mpv?.pid) {
      try {
        process.kill(-mpv.pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
    mpv = null;
  });

  afterAll(async () => {
    await server?.stop();
    process.env = savedEnv;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** Load the film paused at 0:00 and wait until it is ready to play. */
  const launch = async (name: string, film: keyof typeof films = "whole", args: string[] = []) => {
    sock = join(dir, `${name}.sock`);
    logFile = join(dir, `${name}.log`);
    mpv = spawn(mpvTarget!.bin, [
      "--no-config", "--idle=yes", "--keep-open=yes", "--pause", "--vo=null", "--ao=null", "--no-terminal",
      "--load-scripts=no", `--script=${SF_SELECT}`, "--msg-level=all=v",
      "--demuxer-lavf-o=live_start_index=0,prefer_x_start=1,http_multiple=0",
      `--hr-seek-demuxer-offset=${MPV_HR_SEEK_DEMUXER_OFFSET_SECONDS}`,
      `--log-file=${logFile}`, `--input-ipc-server=${sock}`, ...args, films[film],
    ], { stdio: "ignore", detached: true, env: { ...mpvEnv(mpvTarget!), SF_E2E: "1" } });
    const deadline = Date.now() + 30_000;
    while (!(existsSync(logFile) && readFileSync(logFile, "utf8").includes("playback restart complete"))) {
      if (mpv.exitCode !== null) throw new Error(`${TAG} mpv exited early code=${mpv.exitCode}`);
      if (Date.now() > deadline) throw new Error(`${TAG} mpv never started playback\n${readFileSync(logFile, "utf8")}`);
      await sleep(50);
    }
    expect(await prop("aid")).toBe(1);
  };

  /** Pick French in the audio menu: it opens on English, French is the next row. */
  const pickFrench = async () => {
    await mpvIpc(sock, ["script-binding", "sf_select/select-aid"]);
    await until("audio menu open", "user-data/sf/e2e/select", (s) => (s as { open?: boolean } | undefined)?.open === true);
    // `console/open` turns true before the menu's keys are bound; a key pressed in between is lost.
    await until("menu keys live", "input-bindings", (bindings) =>
      (bindings as Array<{ section?: string; key?: string; priority?: number }> | undefined)?.some(
        (b) => b.section === "input_forced_console" && b.key === "ENTER" && (b.priority ?? -1) >= 0,
      ) === true);
    await mpvIpc(sock, ["keypress", "DOWN"]);
    await mpvIpc(sock, ["keypress", "ENTER"]);
    const state = (await until("pick submitted", "user-data/sf/e2e/select", (s) => (s as { open?: boolean } | undefined)?.open === false)) as { submitted?: number };
    expect(state.submitted).toBe(FRENCH_AID);
  };

  const expectPlaysOnInFrench = async (from: number) => {
    await until("French plays", "aid", (aid) => aid === FRENCH_AID);
    const startedAt = Date.now();
    await until("playback goes on", "time-pos", (t) => typeof t === "number" && t > from + 2);
    const elapsed = (Date.now() - startedAt) / 1000;
    const timePos = (await prop("time-pos")) as number;
    const audioPts = await prop("audio-pts");
    const failedSeeks = readFileSync(logFile, "utf8").split("\n").filter((line) => line.includes("Seek failed"));
    console.info(`${TAG} from=${from} time-pos=${timePos} audio-pts=${String(audioPts)} elapsed=${elapsed} failedSeeks=${JSON.stringify(failedSeeks)}`);
    expect(failedSeeks, "mpv's refresh seek stays inside the film").toEqual([]);
    expect(timePos, "the position does not jump ahead").toBeLessThan(from + 6);
    expect(typeof audioPts, "the sound goes on").toBe("number");
    expect(Math.abs((audioPts as number) - timePos), "sound and picture together").toBeLessThan(0.5);
  };

  it("picked while paused at 0:00: French plays once playback resumes, from the same place @req PLAY-TRACK-14[badger-desktop]", async () => {
    await launch("paused");
    await pickFrench();
    expect(await prop("pause")).toBe(true);
    const from = (await prop("time-pos")) as number;
    expect(from, "the pick moves nothing").toBeLessThan(0.1);
    await mpvIpc(sock, ["set_property", "pause", false]);
    await expectPlaysOnInFrench(from);
  }, 60_000);

  it("picked while playing the first second: the sound goes on and the film does not jump @req PLAY-TRACK-14[badger-desktop]", async () => {
    await launch("playing");
    await mpvIpc(sock, ["set_property", "pause", false]);
    await pickFrench();
    const from = (await prop("time-pos")) as number;
    expect(from, "the pick landed in the first second").toBeLessThan(1);
    await expectPlaysOnInFrench(from);
  }, 60_000);

  it.each([
    { film: "whole", args: [] },
    { film: "rounded", args: [] },
    { film: "late", args: [] },
    { film: "rungs", args: [`--hls-bitrate=${LOW_RUNG_KBPS * 1000}`] },
  ] as const)("picked at 3 s, before the second keyframe: the picture does not jump to it ($film) @req PLAY-TRACK-14[badger-desktop]", async ({ film, args }) => {
    await launch(`first-gop-${film}`, film, [...args]);
    await mpvIpc(sock, ["set_property", "pause", false]);
    await until("3 s played", "time-pos", (t) => typeof t === "number" && t >= 3);
    await mpvIpc(sock, ["set_property", "pause", true]);
    const from = (await prop("time-pos")) as number;
    await pickFrench();
    await mpvIpc(sock, ["set_property", "pause", false]);
    await expectPlaysOnInFrench(from);
  }, 60_000);

  /** @bugfix audio-switch-stalls-after-read-to-end @regression-proof #8181 */
  it("picked once mpv has read the film to its end: reading restarts and playback goes on @req PLAY-TRACK-14[badger-desktop]", async () => {
    await launch("read-to-end");
    await mpvIpc(sock, ["set_property", "pause", false]);
    await until("3 s played", "time-pos", (t) => typeof t === "number" && t >= 3);
    await until("film read to its end", "demuxer-cache-state", (cache) => (cache as { eof?: boolean } | undefined)?.eof === true);
    await mpvIpc(sock, ["set_property", "pause", true]);
    const from = (await prop("time-pos")) as number;
    await pickFrench();
    // Whether mpv's own refresh seek stalls depends on when its demuxer thread wakes up; the seek in place never does.
    const seeks = readFileSync(logFile, "utf8").split("\n").filter((line) => line.includes("queuing seek to"));
    console.info(`${TAG} seeks after the switch: ${JSON.stringify(seeks)}`);
    expect(seeks).toHaveLength(1);
    await mpvIpc(sock, ["set_property", "pause", false]);
    await expectPlaysOnInFrench(from);
  }, 60_000);
});
