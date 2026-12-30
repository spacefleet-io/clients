/**
 * Built-in BPM on the desktop (PAR-FIELD-02): each song's tempo is measured here, from its decoded audio, with Parrot's
 * own detector (`@space/tempo`, any tempo from 10 to 400 BPM); no audio leaves the computer. A song imported is
 * measured by the background pass right after the import, and a library that had no tempo yet is worked through the
 * same way. The audio is read from the library's stored file (`measureUrl`), so a song uploaded from another device or
 * the web player is measured too. The values are kept in the library as `detected` so every device shows them; a song
 * with no beat found is kept as `none` so it is not measured again. Only a tempo the user typed is never measured; one
 * an older import read from the file's tags is measured and replaced (Chris 2026-12-02).
 *
 * The library records which detector its measured tempos come from (`bpmDetector`). When this app's detector is newer
 * (the first one, web-audio-beat-detector, halved fast swing: 100 for 200 BPM), every `detected` or `none` song is
 * measured again and its new reading replaces the old one, whatever it says (Chris 2026-12-02: "recalculated and
 * reset"). The songs already measured again and kept are remembered on this computer across launches, so a pass a quit
 * cut short carries on where it stopped; a song that could not be read is tried again next launch. Once every one is
 * kept the library records the new version, so no device measures them again.
 *
 * The pass decodes each song once for both its loudness and its tempo (`startLoudnessPass` calls `measureDecodedBpm`);
 * a song longer than the decoder takes whole is measured from a section of its middle (`readTempoSection`).
 */
import { TEMPO_DETECTOR_VERSION } from "@space/tempo";
import { GAPLESS_MAX_DECODED_MS } from "@space/parrot-core/gapless";
import type { ParrotDesktopTrack, ParrotLibrary, ParrotMeasuredBpm } from "../../shared/ipc";
import { measureTempo } from "./tempo";
import { TEMPO_SECTION_MS } from "./tempoSection";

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
/** The last progress line logged, so a library reload does not log the same one again. */
let lastReport = "";

/**
 * The songs this computer measured with this detector and the library kept, by id, kept across launches while the
 * library's tempos still come from an older detector: a quit in the middle of measuring again does not start over.
 */
export const BPM_REMEASURED_KEY = `parrot.bpm.remeasured.v${TEMPO_DETECTOR_VERSION}`;
const readRemeasured = (): string[] => {
  try {
    const list: unknown = JSON.parse(globalThis.localStorage?.getItem(BPM_REMEASURED_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
};
const remeasured = new Set<string>(readRemeasured());
const writeRemeasured = () => {
  if (remeasured.size === 0) globalThis.localStorage?.removeItem(BPM_REMEASURED_KEY);
  else globalThis.localStorage?.setItem(BPM_REMEASURED_KEY, JSON.stringify([...remeasured]));
};

/** Sets what a kept batch hands its library to (the window's `setLibrary`). */
export const keepBpmWith = (saved: (library: ParrotLibrary) => void) => {
  onSaved = saved;
};

/**
 * The songs of a kept batch the library now holds as measured (or that are gone, or got a typed tempo meanwhile). A
 * batch an import holds is answered with the library as it was, so its songs count only once kept.
 */
const keptOf = (batch: readonly ParrotMeasuredBpm[], library: ParrotLibrary): string[] => {
  const rows = new Map(library.tracks.map((track) => [track.id, track]));
  return batch
    .filter(({ trackId, bpm }) => {
      const row = rows.get(trackId);
      if (!row || row.bpmSource === "user") return true;
      return row.bpmSource === (bpm === null ? "none" : "detected") && row.bpm === bpm;
    })
    .map((entry) => entry.trackId);
};

const save = async () => {
  clearTimeout(saveTimer ?? undefined);
  saveTimer = null;
  const batch = pending.splice(0);
  if (batch.length === 0) return;
  const result = await window.parrot.saveBpm(batch).catch((error: unknown) => ({ ok: false as const, error: String(error), unreachable: false }));
  if (result.ok) {
    console.info(`[bpm] kept the tempo of ${batch.length} song(s)`);
    if (result.library.bpmDetector < TEMPO_DETECTOR_VERSION) {
      for (const id of keptOf(batch, result.library)) remeasured.add(id);
      writeRemeasured();
    }
    onSaved?.(result.library);
  } else {
    // The library may be reloading (an import publishing): try again later with whatever else was measured meanwhile.
    console[result.unreachable ? "info" : "warn"](`[bpm] could not keep ${batch.length} song(s) yet: ${result.error}`);
    pending.unshift(...batch);
    saveTimer ??= setTimeout(() => void save(), SAVE_AFTER_MS);
  }
};

/** Keeps what is measured so far now, instead of waiting for the batch (the end of a pass). */
export const keepMeasuredBpm = () => save();

type BpmTrack = Pick<ParrotDesktopTrack, "id" | "fileId" | "bpmSource" | "durationMs">;

/** Whether this computer can measure the song: it has a stored file. */
const measurable = (track: BpmTrack) => !!track.fileId;

/** A tempo the app has not measured: none yet, or one an older import read from the file's tags. */
const unmeasured = (track: BpmTrack) => track.bpmSource === null || track.bpmSource === "tags";

/** A tempo an older detector measured (or found no beat in) that this computer has not measured again and kept yet. */
const outdated = (track: BpmTrack, detector: number) =>
  (track.bpmSource === "detected" || track.bpmSource === "none") && detector < TEMPO_DETECTOR_VERSION && !remeasured.has(track.id);

/**
 * Whether this computer should measure the song's tempo: it has none measured yet (none at all, or the file's tags'),
 * or it was measured by a detector older than this app's (`detector`: the library's `bpmDetector`) and not measured
 * again here yet.
 */
export const needsBpm = (track: BpmTrack, detector: number) => measurable(track) && (unmeasured(track) || outdated(track, detector)) && !attempted.has(track.id);

/**
 * PAR-FIELD-02: the log line saying where measuring the library again stands (empty when the library's tempos come
 * from this detector): the songs left to measure (those from the file's tags among them), those already measured
 * again, the tempos the user typed (kept as they are), and the songs this computer cannot measure. Songs longer than
 * the decoder takes whole are counted apart: they are measured from a section of their middle.
 */
export const remeasureReport = (tracks: readonly BpmTrack[], detector: number): string => {
  if (detector >= TEMPO_DETECTOR_VERSION) return "";
  let left = 0;
  let done = 0;
  let failed = 0;
  let user = 0;
  let tags = 0;
  let noFile = 0;
  let long = 0;
  for (const track of tracks) {
    if (track.bpmSource === "user") user += 1;
    else if (track.bpmSource !== "detected" && track.bpmSource !== "none" && track.bpmSource !== "tags") continue;
    else if (remeasured.has(track.id)) done += 1;
    else if (!track.fileId) noFile += 1;
    else if (attempted.has(track.id)) failed += 1;
    else {
      left += 1;
      if (track.bpmSource === "tags") tags += 1;
      if ((track.durationMs ?? 0) > GAPLESS_MAX_DECODED_MS) long += 1;
    }
  }
  const minutes = Math.round(GAPLESS_MAX_DECODED_MS / 60_000);
  return (
    `[bpm] detector v${detector} → v${TEMPO_DETECTOR_VERSION}: ${left} song(s) to measure again (${tags} with a tempo from the file's tags, ` +
    `${long} longer than ${minutes} min measured from ${Math.round(TEMPO_SECTION_MS / 60_000)} min of their middle), ${done} already measured again` +
    `${failed > 0 ? `, ${failed} not read this session (tried again next launch)` : ""}; kept as they are: ${user} typed by the user` +
    `; skipped: ${noFile} with no stored file`
  );
};

const report = (tracks: readonly BpmTrack[], detector: number) => {
  const line = remeasureReport(tracks, detector);
  if (line === "" || line === lastReport) return;
  lastReport = line;
  console.info(line);
};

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
    // Nothing is kept: the song keeps what it has and is tried again next session.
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

/** Logs where measuring the library again stands, at the start of a pass. */
export const startBpmPass = (tracks: readonly ParrotDesktopTrack[], detector: number) => report(tracks, detector);

/**
 * Ends a pass (PAR-FIELD-02): when the library's tempos come from an older detector and every song it measured that
 * this computer can measure was measured again here and kept, records this app's detector in the library, once. A
 * song still waiting (an import holding the tempos, a save that failed, a song not read this session) leaves it for a
 * later pass.
 */
export const finishBpmDetector = async (tracks: readonly ParrotDesktopTrack[], detector: number): Promise<void> => {
  if (detector >= TEMPO_DETECTOR_VERSION) {
    if (remeasured.size > 0) {
      remeasured.clear();
      writeRemeasured();
    }
    return;
  }
  if (keepingDetector) return;
  await save();
  report(tracks, detector);
  const waiting = tracks.filter((track) => measurable(track) && outdated(track, detector)).length;
  if (pending.length > 0 || measuring > 0 || waiting > 0 || keepingDetector) return;
  keepingDetector = true;
  const result = await (async () => window.parrot.keepBpmDetector(TEMPO_DETECTOR_VERSION))().catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (result.ok) {
    console.info(`[bpm] the library's tempos now come from detector v${TEMPO_DETECTOR_VERSION} (was v${detector})`);
    remeasured.clear();
    writeRemeasured();
    onSaved?.(result.library);
  } else {
    keepingDetector = false;
    console.warn(`[bpm] could not record detector v${TEMPO_DETECTOR_VERSION} yet: ${result.error}`);
  }
};
