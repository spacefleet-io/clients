/**
 * Built-in BPM on the desktop (PAR-FIELD-02): each song's tempo is measured here, from its decoded audio, with Parrot's
 * own detector (`@space/tempo`, any tempo from 10 to 400 BPM); no audio leaves the computer. A song imported is
 * measured by the background pass right after the import, and a library that had no tempo yet is worked through the
 * same way. The values are kept in the library as `detected` so every device shows them; a song with no beat found is
 * kept as `none` so it is not measured again, unless it already had a detected tempo, which stays. A tempo from the
 * file's tags or typed by the user is never measured.
 *
 * The library records which detector its measured tempos come from (`bpmDetector`). When this app's detector is newer
 * (the first one, web-audio-beat-detector, halved fast swing: 100 for 200 BPM), every `detected` or `none` song is
 * measured again, and once all are kept the library records the new version so no device measures them again.
 *
 * The pass decodes each song once for both its loudness and its tempo (`startLoudnessPass` calls `measureDecodedBpm`).
 */
import { TEMPO_DETECTOR_VERSION } from "@space/tempo";
import { GAPLESS_MAX_DECODED_MS } from "@space/parrot-core/gapless";
import type { ParrotDesktopTrack, ParrotLibrary, ParrotMeasuredBpm } from "../../shared/ipc";
import { measureTempo } from "./tempo";

/** Measured tempos wait this long so a batch of songs is kept in one publish. */
const SAVE_AFTER_MS = 30_000;
const SAVE_BATCH = 200;

/** Songs measured (or found without a beat) this session, so a reload of the library does not measure them again. */
const attempted = new Set<string>();
/** The library's detector version is being kept (or was): asked once a session, again only if that failed. */
let keepingDetector = false;
const pending: ParrotMeasuredBpm[] = [];
/** Songs being measured right now (a pass stopped by a library reload may still be measuring one). */
let measuring = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let onSaved: ((library: ParrotLibrary) => void) | null = null;

/** Sets what a kept batch hands its library to (the window's `setLibrary`). */
export const keepBpmWith = (saved: (library: ParrotLibrary) => void) => {
  onSaved = saved;
};

const save = async () => {
  clearTimeout(saveTimer ?? undefined);
  saveTimer = null;
  const batch = pending.splice(0);
  if (batch.length === 0) return;
  const result = await window.parrot.saveBpm(batch).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (result.ok) {
    console.info(`[bpm] kept the tempo of ${batch.length} song(s)`);
    onSaved?.(result.library);
  } else {
    // The library may be reloading (an import publishing): try again later with whatever else was measured meanwhile.
    console.warn(`[bpm] could not keep ${batch.length} song(s) yet: ${result.error}`);
    pending.unshift(...batch);
    saveTimer ??= setTimeout(() => void save(), SAVE_AFTER_MS);
  }
};

/** Keeps what is measured so far now, instead of waiting for the batch (the end of a pass). */
export const keepMeasuredBpm = () => save();

/**
 * Whether this computer should measure the song's tempo: it has none yet, or it was measured by a detector older than
 * this app's (`detector`: the library's `bpmDetector`).
 */
export const needsBpm = (track: Pick<ParrotDesktopTrack, "id" | "fileId" | "bpmSource" | "durationMs">, detector: number) =>
  !!track.fileId &&
  (track.bpmSource === null || ((track.bpmSource === "detected" || track.bpmSource === "none") && detector < TEMPO_DETECTOR_VERSION)) &&
  !attempted.has(track.id) &&
  (track.durationMs ?? 0) <= GAPLESS_MAX_DECODED_MS;

/** A song this computer could not read or decode: not tried again this session. */
export const skipBpm = (trackId: string) => {
  attempted.add(trackId);
};

/** Measures the tempo of a song's decoded audio and queues it for the library; a song with no beat found queues none. */
export const measureDecodedBpm = async (
  trackId: string,
  decoded: { numberOfChannels: number; sampleRate: number; getChannelData: (channel: number) => Float32Array }
): Promise<number | null> => {
  if (attempted.has(trackId)) return null;
  attempted.add(trackId);
  const started = performance.now();
  let bpm: number | null = null;
  measuring += 1;
  try {
    const found = await measureTempo(decoded);
    bpm = found ? found.bpm : null;
    if (found) console.info(`[bpm] song ${trackId}: ${bpm} BPM (confidence ${found.confidence.toFixed(2)}) in ${Math.round(performance.now() - started)} ms`);
    else console.info(`[bpm] song ${trackId}: no beat found in ${Math.round(performance.now() - started)} ms`);
  } catch (error) {
    // Nothing is kept: the song keeps what it has (a song with no tempo yet is tried again next session).
    console.warn(`[bpm] song ${trackId} could not be measured: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    measuring -= 1;
  }
  pending.push({ trackId, bpm });
  if (pending.length >= SAVE_BATCH) void save();
  else saveTimer ??= setTimeout(() => void save(), SAVE_AFTER_MS);
  return bpm;
};

/**
 * Ends a pass (PAR-FIELD-02): when the library's tempos come from an older detector and every song it measured was
 * measured again here and kept, records this app's detector in the library, once. A song still waiting (an import
 * holding the tempos, a save that failed) leaves it for a later pass.
 */
export const finishBpmDetector = async (tracks: readonly ParrotDesktopTrack[], detector: number): Promise<void> => {
  if (detector >= TEMPO_DETECTOR_VERSION || keepingDetector) return;
  await save();
  const waiting = tracks.filter((track) => needsBpm(track, detector)).length;
  if (pending.length > 0 || measuring > 0 || waiting > 0 || keepingDetector) return;
  keepingDetector = true;
  const result = await (async () => window.parrot.keepBpmDetector(TEMPO_DETECTOR_VERSION))().catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (result.ok) {
    console.info(`[bpm] the library's tempos now come from detector v${TEMPO_DETECTOR_VERSION} (was v${detector})`);
    onSaved?.(result.library);
  } else {
    keepingDetector = false;
    console.warn(`[bpm] could not record detector v${TEMPO_DETECTOR_VERSION} yet: ${result.error}`);
  }
};
