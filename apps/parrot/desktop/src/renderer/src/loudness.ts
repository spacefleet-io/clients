/**
 * Loudness for "Even out volume" on the desktop (PAR-PLAY-03 item 2; off by default): songs whose file carries no
 * ReplayGain tag are measured here, from their decoded audio, once after import, and the values are kept in the library
 * so every device can even them once the user turns the setting on. A song played before the pass reached it is
 * measured from the player's own decode and evened at once. The pass reads each song from its own address beside the
 * player's (`measureUrl`), so it neither picks copies nor fills the player's chunk cache (PAR-PLAY-02).
 */
import { useSyncExternalStore } from "react";
import { measureParrotLoudness, type ParrotLoudness } from "@space/parrot-core";
import { GAPLESS_MAX_DECODED_MS } from "@space/parrot-core/gapless";
import type { ParrotDesktopTrack, ParrotLibrary, ParrotMeasuredLoudness } from "../../shared/ipc";
import { TEMPO_DETECTOR_VERSION } from "@space/tempo";
import { finishBpmDetector, keepBpmWith, keepMeasuredBpm, measureDecodedBpm, needsBpm, skipBpm, startBpmPass } from "./bpm";
import { readTempoSection } from "./tempoSection";

/** Measured values wait this long so a batch of songs is kept in one publish. */
const SAVE_AFTER_MS = 30_000;
const SAVE_BATCH = 200;

type Decoded = { numberOfChannels: number; sampleRate: number; getChannelData: (channel: number) => Float32Array };

const measured = new Map<string, { gainDb: number; peak: number }>();
const failed = new Set<string>();
const pending: ParrotMeasuredLoudness[] = [];
const listeners = new Set<() => void>();
let version = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let onSaved: ((library: ParrotLibrary) => void) | null = null;

const notify = () => {
  version += 1;
  for (const listener of listeners) listener();
};

const save = async () => {
  clearTimeout(saveTimer ?? undefined);
  saveTimer = null;
  const batch = pending.splice(0);
  if (batch.length === 0) return;
  const result = await window.parrot.saveLoudness(batch).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (result.ok) {
    console.info(`[loudness] kept ${batch.length} song(s)`);
    onSaved?.(result.library);
  } else {
    // The library may be reloading (an import publishing): try again later with whatever else was measured meanwhile.
    console.warn(`[loudness] could not keep ${batch.length} song(s) yet: ${result.error}`);
    pending.unshift(...batch);
    saveTimer ??= setTimeout(() => void save(), SAVE_AFTER_MS);
  }
};

const scheduleSave = () => {
  if (pending.length >= SAVE_BATCH) void save();
  else saveTimer ??= setTimeout(() => void save(), SAVE_AFTER_MS);
};

/** Measures decoded audio and remembers the value for this song; null when it is too short to measure. */
export const measureDecodedLoudness = (trackId: string, decoded: Decoded): { gainDb: number; peak: number } | null => {
  const known = measured.get(trackId);
  if (known) return known;
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, channel) => decoded.getChannelData(channel));
  const value = measureParrotLoudness(channels, decoded.sampleRate);
  if (!value) {
    failed.add(trackId);
    return null;
  }
  const entry = { gainDb: value.gainDb, peak: value.peak };
  console.info(`[loudness] song ${trackId}: ${value.lufs.toFixed(2)} LUFS, gain ${value.gainDb.toFixed(2)} dB, peak ${value.peak.toFixed(4)}`);
  measured.set(trackId, entry);
  pending.push({ trackId, ...entry });
  scheduleSave();
  notify();
  return entry;
};

/** The song with what was measured here this session laid over its library row (a queue keeps the rows it started with). */
export const withMeasuredLoudness = <T extends ParrotLoudness & { id: string }>(track: T): T => {
  if (track.gainDb !== null) return track;
  const value = measured.get(track.id);
  return value ? { ...track, ...value } : track;
};

/** Re-renders when a song gets measured. */
export const useMeasuredLoudness = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version
  );

const needsLoudness = (track: ParrotDesktopTrack) =>
  !!track.fileId && track.gainDb === null && !measured.has(track.id) && !failed.has(track.id) && (track.durationMs ?? 0) <= GAPLESS_MAX_DECODED_MS;

/**
 * The songs being read and decoded, by file. The library reloads several times while an import publishes, and each
 * reload starts a new pass; a pass that meets a song another pass is already reading waits for that reading, so the
 * song is read and decoded once (PAR-PLAY-03: measured once), not once per reload (Parrot 0.1.89's macOS smoke, run
 * 59738: 4 reads and decodes of its one song under Rosetta 2, its value known 37 s after the first pass started).
 */
const reading = new Map<string, Promise<Decoded>>();

/**
 * The song decoded whole, or, when it is longer than the decoder takes whole (only its tempo is measured then), the
 * section of its middle the tempo is measured from (PAR-FIELD-02).
 */
const readDecoded = (track: ParrotDesktopTrack, context: OfflineAudioContext): Promise<Decoded> => {
  const fileId = track.fileId!;
  const running = reading.get(fileId);
  if (running) return running;
  const read = (async (): Promise<Decoded> => {
    const url = await window.parrot.measureUrl(fileId);
    if ((track.durationMs ?? 0) > GAPLESS_MAX_DECODED_MS) {
      const section = await readTempoSection(url, track.durationMs!);
      console.info(
        `[bpm] song ${track.id}: ${Math.round(section.getChannelData(0).length / section.sampleRate / 60)} min of its middle (from ${Math.round(section.fromMs / 60_000)} min of ${Math.round(track.durationMs! / 60_000)}) decoded for its tempo`
      );
      return section;
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return context.decodeAudioData(await response.arrayBuffer());
  })().finally(() => reading.delete(fileId));
  reading.set(fileId, read);
  return read;
};

/**
 * PAR-FIELD-02: the pass also measures each song's tempo from the same decode, so a song is read and decoded once;
 * `detector` is the library's `bpmDetector` (songs measured by an older one are measured again).
 */
const needsMeasuring = (track: ParrotDesktopTrack, detector: number) => needsLoudness(track) || needsBpm(track, detector);

/**
 * Measures, one at a time in the background, every song of the library that has no loudness or no tempo yet. Returns a
 * stop function; a later call with the refreshed library carries on where this one stopped, reusing a song the stopped
 * pass was still reading.
 */
export const startLoudnessPass = (tracks: readonly ParrotDesktopTrack[], detector: number, saved: (library: ParrotLibrary) => void): (() => void) => {
  onSaved = saved;
  keepBpmWith(saved);
  startBpmPass(tracks, detector);
  const todo = tracks.filter((track) => needsMeasuring(track, detector));
  let stopped = false;
  // Keeps what this pass, or one a reload stopped, measured last: no later song will fill that batch.
  const finish = async () => {
    await Promise.all([save(), keepMeasuredBpm()]);
    if (!stopped) await finishBpmDetector(tracks, detector);
  };
  if (todo.length === 0) {
    void finish();
    return () => undefined;
  }
  const alreadyReading = todo.filter((track) => reading.has(track.fileId!)).length;
  const tempos = todo.filter((track) => needsBpm(track, detector)).length;
  console.info(
    `[loudness] measuring ${todo.length} song(s) in the background${tempos > 0 ? ` (${tempos} for their tempo${detector < TEMPO_DETECTOR_VERSION ? `, measured again by detector v${TEMPO_DETECTOR_VERSION}` : ""})` : ""}${alreadyReading > 0 ? `, ${alreadyReading} of them already being read by an earlier pass` : ""}`
  );
  void (async () => {
    // One decoder for the pass; decoded audio keeps its channels, resampled to this rate.
    const context = new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate: 48000 });
    for (const track of todo) {
      if (stopped) return;
      if (!needsMeasuring(track, detector)) continue;
      try {
        const decoded = await readDecoded(track, context);
        if (!stopped && needsLoudness(track)) measureDecodedLoudness(track.id, decoded);
        if (!stopped && needsBpm(track, detector)) await measureDecodedBpm(track.id, decoded);
      } catch (error) {
        failed.add(track.id);
        skipBpm(track.id);
        console.warn(`[loudness] song ${track.id} could not be measured: ${error instanceof Error ? error.message : String(error)}`);
      }
      // Leave the renderer room between songs.
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await finish();
  })();
  return () => {
    stopped = true;
  };
};
