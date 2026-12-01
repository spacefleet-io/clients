/**
 * Built-in BPM on the desktop (PAR-FIELD-02): each song's tempo is measured here, from its decoded audio, with
 * web-audio-beat-detector; no audio leaves the computer. A song imported is measured by the background pass right after
 * the import, and a library that had no tempo yet (the version before this one) is worked through the same way. The
 * values are kept in the library as `detected` so every device shows them; a song with no beat found is kept as `none`
 * so it is not measured again. A tempo from the file's tags or typed by the user is never measured.
 *
 * The pass decodes each song once for both its loudness and its tempo (`startLoudnessPass` calls `measureDecodedBpm`).
 */
import { analyze } from "web-audio-beat-detector";
import { GAPLESS_MAX_DECODED_MS } from "@space/parrot-core/gapless";
import type { ParrotDesktopTrack, ParrotLibrary, ParrotMeasuredBpm } from "../../shared/ipc";

/** Measured tempos wait this long so a batch of songs is kept in one publish. */
const SAVE_AFTER_MS = 30_000;
const SAVE_BATCH = 200;

/** Songs measured (or found without a beat) this session, so a reload of the library does not measure them again. */
const attempted = new Set<string>();
const pending: ParrotMeasuredBpm[] = [];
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

/** Whether the song's tempo is still unknown and this computer can measure it. */
export const needsBpm = (track: Pick<ParrotDesktopTrack, "id" | "fileId" | "bpmSource" | "durationMs">) =>
  !!track.fileId && track.bpmSource === null && !attempted.has(track.id) && (track.durationMs ?? 0) <= GAPLESS_MAX_DECODED_MS;

/** A song this computer could not read or decode: not tried again this session. */
export const skipBpm = (trackId: string) => {
  attempted.add(trackId);
};

/** Measures the tempo of a song's decoded audio and queues it for the library; a song with no beat found queues none. */
export const measureDecodedBpm = async (trackId: string, decoded: AudioBuffer): Promise<number | null> => {
  if (attempted.has(trackId)) return null;
  attempted.add(trackId);
  const started = performance.now();
  let bpm: number | null = null;
  try {
    const found = await analyze(decoded);
    bpm = Number.isFinite(found) && found > 0 ? Math.round(found * 10) / 10 : null;
  } catch (error) {
    // The detector throws when it finds no beat (spoken word, ambient, silence).
    console.info(`[bpm] song ${trackId}: no beat found (${error instanceof Error ? error.message : String(error)})`);
  }
  if (bpm !== null) console.info(`[bpm] song ${trackId}: ${bpm} BPM in ${Math.round(performance.now() - started)} ms`);
  pending.push({ trackId, bpm });
  if (pending.length >= SAVE_BATCH) void save();
  else saveTimer ??= setTimeout(() => void save(), SAVE_AFTER_MS);
  return bpm;
};
