/**
 * Tracks found again (INGS-DEDUP-01 audio, INGS-DEDUP-02 subtitles).
 *
 * Audio: a whole track is decoded to one channel at Chromaprint's rate and fingerprinted; one sub-fingerprint per
 * second (every `AUDIO_FINGERPRINT_STRIDE`th item, counted from the start of the track) is kept, which keeps a 3 h
 * track at about 43 KB while comparing at zero shift still sees a shift of a fraction of a second: every kept item
 * then describes other sound. Two tracks match when their lengths are within 1 second and at least
 * `AUDIO_MATCH_MIN_FRACTION` of the items they share differ by at most `AUDIO_MATCH_MAX_BIT_DIFF` bits.
 *
 * Thresholds (agent's reading, measured 2026-12-21 on a 60 s synthetic score, tests/track-dedup.test.ts): the same
 * sound re-encoded as AAC stereo, Opus or a quieter low-passed copy agrees on 100 % of items at <= 6 bits; shifted
 * by 80 ms 93 %, 120 ms 78 %, 500 ms 1 %, 2 s 0 %; another score 1.5 %. 6 bits is the skip detector's `maxDiff`.
 * So encoder delays of a few frames still match, and a shift a viewer would see on the lips does not.
 *
 * The decode runs the bundled mpv, as the skip detector's does (`skipDetect/audio.ts`): the shipped ffmpeg has no
 * PCM encoder and no raw audio muxer, so an ffmpeg decode to s16le fails on every computer (quick-checks on release
 * 4107e517c7, test-fixer).
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { encodePlaybackGate } from "@space/ffmpeg/playbackGate";
import { CHROMAPRINT_ITEM_SECONDS, CHROMAPRINT_SAMPLE_RATE, chromaprintRawAsync } from "./skipDetect/chromaprint";
import { parseSrtCues } from "@space/shared/subtitleCut";

export const AUDIO_MATCH_MAX_BIT_DIFF = 6;
export const AUDIO_MATCH_MIN_FRACTION = 0.85;
/** About one kept item per second (`CHROMAPRINT_ITEM_SECONDS` is ~0.124 s). */
export const AUDIO_FINGERPRINT_STRIDE = 8;
const LENGTH_TOLERANCE_ITEMS = Math.ceil(1 / (CHROMAPRINT_ITEM_SECONDS * AUDIO_FINGERPRINT_STRIDE));

const popcount = (value: number) => {
  let x = value - ((value >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** Every `AUDIO_FINGERPRINT_STRIDE`th sub-fingerprint, from the first. */
export const strideAudioFingerprint = (raw: Uint32Array): Uint32Array => {
  const out = new Uint32Array(Math.ceil(raw.length / AUDIO_FINGERPRINT_STRIDE));
  for (let i = 0; i < out.length; i++) out[i] = raw[i * AUDIO_FINGERPRINT_STRIDE]!;
  return out;
};

/** Same sound over the whole length with no shift (INGS-DEDUP-01). Both are strided fingerprints. */
export const audioFingerprintsMatch = (a: Uint32Array, b: Uint32Array): boolean => {
  if (a.length === 0 || b.length === 0) return false;
  if (Math.abs(a.length - b.length) > LENGTH_TOLERANCE_ITEMS) return false;
  const shared = Math.min(a.length, b.length);
  let close = 0;
  for (let i = 0; i < shared; i++) if (popcount((a[i]! ^ b[i]!) >>> 0) <= AUDIO_MATCH_MAX_BIT_DIFF) close++;
  return close >= AUDIO_MATCH_MIN_FRACTION * shared;
};

/** Stored text of a fingerprint: base64 of its items, little-endian uint32. */
export const encodeAudioFingerprint = (fp: Uint32Array): string => {
  const bytes = Buffer.alloc(fp.length * 4);
  for (let i = 0; i < fp.length; i++) bytes.writeUInt32LE(fp[i]!, i * 4);
  return bytes.toString("base64");
};

export const decodeAudioFingerprint = (text: string): Uint32Array => {
  const bytes = Buffer.from(text, "base64");
  const fp = new Uint32Array(bytes.length >> 2);
  for (let i = 0; i < fp.length; i++) fp[i] = bytes.readUInt32LE(i * 4);
  return fp;
};

/**
 * Decodes the `audioIndex`th audio track (counted among the audio tracks, from 0) of the local file `filePath`
 * whole with mpv, mixed down to one channel, at the lowest priority and frozen while a video plays
 * (`encodePlaybackGate`), and returns its strided fingerprint. Throws `TRACK_FINGERPRINT_DECODE_FAILED` with mpv's
 * last lines when the decode fails, the signal's reason when aborted.
 */
export const fingerprintAudioTrack = async (input: {
  filePath: string;
  audioIndex: number;
  /** Default `mpv` from PATH. */
  mpvPath?: string;
  /** mpv's environment (the platform layer's launch env, which puts the bundle's libraries on the search path). */
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}): Promise<Uint32Array> => {
  const { signal } = input;
  const dir = await mkdtemp(join(tmpdir(), "sf-track-fp-"));
  const pcmPath = join(dir, "track.pcm");
  try {
    const admission = await encodePlaybackGate.admit(signal, { software: false });
    // null only when the signal aborted while waiting for playback to end.
    if (!admission) throw signal?.reason ?? new Error("CANCELLED");
    const child = spawn(
      input.mpvPath ?? "mpv",
      [
        "--no-config",
        "--msg-level=all=warn",
        "--vo=null",
        "--vid=no",
        "--sid=no",
        // mpv numbers the audio tracks from 1, in stream order.
        `--aid=${input.audioIndex + 1}`,
        "--ao=pcm",
        `--ao-pcm-file=${pcmPath}`,
        "--ao-pcm-waveheader=no",
        "--audio-channels=mono",
        `--audio-samplerate=${CHROMAPRINT_SAMPLE_RATE}`,
        "--audio-format=s16",
        "--",
        input.filePath,
      ],
      { stdio: ["ignore", "ignore", "pipe"], windowsHide: true, env: input.env ?? process.env },
    );
    const gate = admission.attach(child.pid);
    if (child.pid !== undefined) {
      try {
        setPriority(child.pid, 19);
      } catch {
        // Lowering priority is best effort (some sandboxes refuse it).
      }
    }
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    const onAbort = () => {
      gate.resumeNow();
      child.kill("SIGKILL");
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    // An abort that landed during the spawn: the listener never fires for it.
    if (signal?.aborted) onAbort();
    const closed = Promise.withResolvers<number | null>();
    child.on("error", closed.reject);
    child.on("close", closed.resolve);
    const code = await closed.promise.finally(() => {
      signal?.removeEventListener("abort", onAbort);
      gate.release();
    });
    signal?.throwIfAborted();
    if (code !== 0) {
      throw new Error(`TRACK_FINGERPRINT_DECODE_FAILED code=${code} mpv: ${stderr.trim().split("\n").slice(-3).join(" | ")}`);
    }
    const bytes = await readFile(pcmPath);
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
    return strideAudioFingerprint(await chromaprintRawAsync(samples, input.signal));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

export type DedupAudioSide = {
  channels: number;
  /** Picture height of the version that brought the track; null when unknown. */
  height: number | null;
  /** Stored before this drop. */
  stored: boolean;
};

/** Best quality up to 1080p: above 1080p counts as 1080p and loses a tie to it. */
const qualityRank = (height: number | null): [number, number] => {
  if (height === null) return [0, 0];
  return [Math.min(height, 1080), height > 1080 ? 0 : 1];
};

/**
 * Of two tracks with the same sound, the one the edition keeps (INGS-DEDUP-01): more channels; then, as many
 * channels, the stored one; then, both from this drop, the best quality up to 1080p; then the first.
 */
export const pickAudioTrackToKeep = (first: DedupAudioSide, second: DedupAudioSide): "first" | "second" => {
  if (first.channels !== second.channels) return first.channels > second.channels ? "first" : "second";
  if (first.stored !== second.stored) return first.stored ? "first" : "second";
  const [a, aTie] = qualityRank(first.height);
  const [b, bTie] = qualityRank(second.height);
  if (a !== b) return a > b ? "first" : "second";
  return bTie > aTie ? "second" : "first";
};

/**
 * Same subtitle (INGS-DEDUP-02), both in the stored format: SRT text compares every cue's start, end (to the
 * millisecond) and text, whatever the line endings, numbering and blank lines; an image subtitle compares bytes.
 */
export const subtitlesMatch = (a: string | Uint8Array, b: string | Uint8Array): boolean => {
  if (typeof a !== "string" || typeof b !== "string") {
    if (typeof a === "string" || typeof b === "string") return false;
    return a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(b);
  }
  const left = parseSrtCues(a);
  const right = parseSrtCues(b);
  if (left.length !== right.length || left.length === 0) return false;
  return left.every((cue, i) => {
    const other = right[i]!;
    return cue.startMs === other.startMs && cue.endMs === other.endMs && cue.text === other.text;
  });
};
