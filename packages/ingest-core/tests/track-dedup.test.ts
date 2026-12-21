/**
 * @test-id INGEST-TRACK-DEDUP-001
 * @bugfix @regression-proof quick-checks on release 4107e517c7: the shipped ffmpeg has no raw PCM muxer or encoder,
 *      so the fingerprint decode (`-f s16le`) failed on every computer and no track was ever found again. The
 *      fixtures and the fingerprint now run the SHIPPED binaries (CI puts the bundle on PATH with
 *      SF_REQUIRE_MEDIA_BINARIES=1): the score is written as WAV here, encoded with the bundle's ffmpeg (aac, mp3),
 *      and decoded by the bundle's mpv.
 *
 * Tracks found again (INGS-DEDUP-01 audio, INGS-DEDUP-02 subtitles): the pure comparison and the winner rule.
 *
 * The audio cases fingerprint real decoded sound: one 20 s synthetic score encoded as AAC 5.1, then encoded the
 * ways two releases of one cut differ (MP3 stereo downmix, a quieter low-passed AAC stereo copy), against the same
 * score shifted by 0.5 s and 2 s (a different cut, never the same edition), cut to 15 s, and another score.
 *
 * 20 s, not the 60 s the thresholds were measured on (src/trackDedup.ts): 20 s still keeps 18 items per track,
 * and the setup is single-core CPU work. At 60 s it took ~25 s on an idle host; on a loaded quick-checks unit
 * shard (release 0c8190dd35: the WAVs took 32 s there against 3 s idle) it ran past its 180 s hook
 * budget before its encodes finished.
 *
 * @covers packages/ingest-core/src/trackDedup.ts: audioFingerprintsMatch, fingerprintAudioTrack, encodeAudioFingerprint, decodeAudioFingerprint, pickAudioTrackToKeep, subtitlesMatch
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runFfmpeg } from "@space/ffmpeg";
import { requireMediaBinary, writeScoreWav } from "@space/media-deps";
import {
  AUDIO_MATCH_MAX_BIT_DIFF,
  audioFingerprintsMatch,
  decodeAudioFingerprint,
  encodeAudioFingerprint,
  fingerprintAudioTrack,
  pickAudioTrackToKeep,
  subtitlesMatch,
} from "../src/trackDedup";

const TEST_ID = "INGEST-TRACK-DEDUP-001";
/** Length of every score but `short`, which is 5 s shorter: far past the 1 s length tolerance. */
const SECONDS = 20;
const runs = (command: string, flag: string) => spawnSync(command, [flag], { stdio: "ignore" }).status === 0;
const mediaAvailable = requireMediaBinary("ffmpeg", runs("ffmpeg", "-version")) && requireMediaBinary("mpv", runs("mpv", "--version"));

describe.skipIf(!mediaAvailable)("INGS-DEDUP-01 audio fingerprints (shipped ffmpeg and mpv)", () => {
  let root = "";
  const fp: Record<string, Uint32Array> = {};
  const file = (name: string) => join(root, name);

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "sf-track-dedup-"));
    const started = Date.now();
    writeScoreWav(file("a51.wav"), { seed: 1, seconds: SECONDS, layout: "5.1" });
    writeScoreWav(file("dub.wav"), { seed: 3, seconds: SECONDS, layout: "stereo" });
    writeScoreWav(file("shift05.wav"), { seed: 1, seconds: SECONDS, delaySeconds: 0.5, layout: "5.1" });
    writeScoreWav(file("shift2.wav"), { seed: 1, seconds: SECONDS, delaySeconds: 2, layout: "5.1" });
    writeScoreWav(file("short.wav"), { seed: 1, seconds: SECONDS - 5, layout: "5.1" });
    writeScoreWav(file("other.wav"), { seed: 2, seconds: SECONDS, layout: "stereo" });
    // A quieter, duller copy: half the level through a 5 kHz low-pass.
    writeScoreWav(file("quiet.wav"), { seed: 1, seconds: SECONDS, gain: 0.5, lowpassHz: 5000, layout: "stereo" });
    console.info(`[${TEST_ID}:setup] wavs written in ${Date.now() - started} ms root=${root}`);
    const ff = (args: string[]) => runFfmpeg(["-y", "-nostdin", "-v", "error", ...args]);
    await ff(["-i", file("a51.wav"), "-c:a", "aac", "-b:a", "448k", file("a51.mkv")]);
    // Two tracks in one file: the French dub (another score) first, the English 5.1 second, as releases order them.
    await ff(["-i", file("dub.wav"), "-i", file("a51.mkv"), "-map", "0:a", "-map", "1:a", "-c:a", "aac", file("two.mkv")]);
    await ff(["-i", file("a51.wav"), "-ac", "2", "-c:a", "libmp3lame", "-b:a", "128k", file("stereo.mp3")]);
    await ff(["-i", file("quiet.wav"), "-c:a", "aac", "-b:a", "64k", file("quiet.mp4")]);
    for (const name of ["shift05", "shift2", "short"]) await ff(["-i", file(`${name}.wav`), "-c:a", "aac", "-b:a", "384k", file(`${name}.mkv`)]);
    await ff(["-i", file("other.wav"), "-c:a", "aac", file("other.mp4")]);
    console.info(`[${TEST_ID}:setup] encoded in ${Date.now() - started} ms`);
    for (const name of ["a51.mkv", "stereo.mp3", "quiet.mp4", "shift05.mkv", "shift2.mkv", "short.mkv", "other.mp4"]) {
      fp[name] = await fingerprintAudioTrack({ filePath: file(name), audioIndex: 0 });
    }
    fp["two.mkv#1"] = await fingerprintAudioTrack({ filePath: file("two.mkv"), audioIndex: 1 });
    fp["two.mkv#0"] = await fingerprintAudioTrack({ filePath: file("two.mkv"), audioIndex: 0 });
    const items = Object.fromEntries(Object.entries(fp).map(([name, f]) => [name, f.length]));
    console.info(`[${TEST_ID}:setup] fingerprinted in ${Date.now() - started} ms items=${JSON.stringify(items)}`);
    // Share of items within AUDIO_MATCH_MAX_BIT_DIFF bits against a51.mkv, so a drifting margin shows in the log.
    for (const [name, other] of Object.entries(fp)) {
      const a = fp["a51.mkv"]!;
      const shared = Math.min(a.length, other.length);
      let close = 0;
      for (let i = 0; i < shared; i++) {
        let x = (a[i]! ^ other[i]!) >>> 0;
        let bits = 0;
        for (; x; x &= x - 1) bits++;
        if (bits <= AUDIO_MATCH_MAX_BIT_DIFF) close++;
      }
      console.info(`[${TEST_ID}:setup] vs a51.mkv ${name}: ${((100 * close) / shared).toFixed(1)} % of ${shared} items close`);
    }
  }, 180_000);

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("@req INGS-DEDUP-01 the same sound in another codec, bitrate or layout matches", () => {
    expect(audioFingerprintsMatch(fp["a51.mkv"]!, fp["stereo.mp3"]!)).toBe(true);
    expect(audioFingerprintsMatch(fp["stereo.mp3"]!, fp["quiet.mp4"]!)).toBe(true);
  });

  it("@req INGS-DEDUP-01 fingerprints the asked audio track of a file with several", () => {
    expect(audioFingerprintsMatch(fp["a51.mkv"]!, fp["two.mkv#1"]!)).toBe(true);
    expect(audioFingerprintsMatch(fp["a51.mkv"]!, fp["two.mkv#0"]!)).toBe(false);
  });

  it("@req INGS-DEDUP-01 the same sound shifted by half a second or two seconds does not match", () => {
    expect(audioFingerprintsMatch(fp["a51.mkv"]!, fp["shift05.mkv"]!)).toBe(false);
    expect(audioFingerprintsMatch(fp["a51.mkv"]!, fp["shift2.mkv"]!)).toBe(false);
  });

  it("@req INGS-DEDUP-01 another sound, or a length more than 1 second off, does not match", () => {
    expect(audioFingerprintsMatch(fp["a51.mkv"]!, fp["other.mp4"]!)).toBe(false);
    expect(audioFingerprintsMatch(fp["a51.mkv"]!, fp["short.mkv"]!)).toBe(false);
  });

  it("round-trips a fingerprint through its stored text", () => {
    const text = encodeAudioFingerprint(fp["a51.mkv"]!);
    expect(decodeAudioFingerprint(text)).toEqual(fp["a51.mkv"]);
  });
});

describe("INGS-DEDUP-01 which of two tracks with the same sound the edition keeps", () => {
  const track = (channels: number, height: number | null, stored: boolean) => ({ channels, height, stored });

  it("@req INGS-DEDUP-01 the stored track stays when the newcomer has as many channels", () => {
    expect(pickAudioTrackToKeep(track(6, 720, true), track(6, 1080, false))).toBe("first");
    expect(pickAudioTrackToKeep(track(2, 1080, false), track(2, 360, true))).toBe("second");
  });

  it("@req INGS-DEDUP-01 more channels win whatever the picture", () => {
    expect(pickAudioTrackToKeep(track(2, 720, true), track(6, 1080, false))).toBe("second");
    expect(pickAudioTrackToKeep(track(2, 2160, false), track(6, 360, true))).toBe("second");
    expect(pickAudioTrackToKeep(track(6, 360, false), track(2, 2160, false))).toBe("first");
  });

  it("@req INGS-DEDUP-01 between two new tracks of as many channels, the best quality up to 1080p wins", () => {
    expect(pickAudioTrackToKeep(track(6, 360, false), track(6, 1080, false))).toBe("second");
    expect(pickAudioTrackToKeep(track(6, 720, false), track(6, 360, false))).toBe("first");
    expect(pickAudioTrackToKeep(track(6, 2160, false), track(6, 1080, false))).toBe("second");
    expect(pickAudioTrackToKeep(track(6, 2160, false), track(6, 720, false))).toBe("first");
    expect(pickAudioTrackToKeep(track(6, null, false), track(6, 480, false))).toBe("second");
    expect(pickAudioTrackToKeep(track(6, 1080, false), track(6, 1080, false))).toBe("first");
  });
});

describe("INGS-DEDUP-02 subtitles with the same text and timing", () => {
  const srt = "1\n00:00:01,000 --> 00:00:02,500\nHello there.\n\n2\n00:00:03,000 --> 00:00:04,000\nGeneral Kenobi.\nYou are a bold one.\n";

  it("@req INGS-DEDUP-02 matches the same cues whatever the line endings, numbering or blank lines", () => {
    const windows = "\uFEFF" + srt.replace(/\n/g, "\r\n").replace("2\r\n00:00:03", "7\r\n00:00:03") + "\r\n\r\n";
    expect(subtitlesMatch(srt, windows)).toBe(true);
  });

  it("@req INGS-DEDUP-02 a single millisecond or a single word apart is kept as its own track", () => {
    expect(subtitlesMatch(srt, srt.replace("00:00:04,000", "00:00:04,001"))).toBe(false);
    expect(subtitlesMatch(srt, srt.replace("bold one", "bold man"))).toBe(false);
    expect(subtitlesMatch(srt, srt.split("\n\n")[0]!)).toBe(false);
  });

  it("@req INGS-DEDUP-02 an image subtitle matches only byte for byte", () => {
    const a = new Uint8Array([0x50, 0x47, 1, 2, 3]);
    expect(subtitlesMatch(a, new Uint8Array(a))).toBe(true);
    expect(subtitlesMatch(a, new Uint8Array([0x50, 0x47, 1, 2, 4]))).toBe(false);
  });
});
