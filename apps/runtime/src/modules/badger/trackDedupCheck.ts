/**
 * Tracks found again at import (INGS-DEDUP-01 audio, INGS-DEDUP-02 subtitles, INGS-EDIT-09).
 *
 * Compares the audio and subtitle tracks of the video files dropped into one edition with the tracks that edition
 * already stores, and with each other (several versions of one drop). Audio is compared by sound fingerprint, within
 * one language; text subtitles by cues once converted to SRT (the stored format), picture subtitles by bytes.
 *
 * The fingerprint of a stored audio track is computed once (download, decrypt, listen) and kept on this device in
 * `media_skip_analysis`, kind `track-fingerprint-v1`, one row per title/episode:
 * `{ version: 1, tracks: { [audioTrackId]: { channels, height, fingerprint } } }`.
 *
 * Used by `badger.ingest.check_tracks` (the import window's track line) and by the import's extract step, which checks
 * again before it stores anything (a check unfinished at Add never lets a duplicate through).
 */
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runFfmpeg, runFfprobe } from "@space/ffmpeg";
import {
  audioFingerprintsMatch,
  decodeAudioFingerprint,
  encodeAudioFingerprint,
  fingerprintAudioTrack,
  pickAudioTrackToKeep,
  subtitlesMatch,
} from "@space/ingest-core/trackDedup";
import { resolveSubtitleOutput } from "@space/ingest-core/mediaProcessor";
import type { InferPayload, InferResult } from "@space/runtime-contracts/helpers";
import type { badgerIngestCheckTracks, BadgerIngestTrackVerdict } from "@space/runtime-contracts/badger/ingest";
import { isSidecarSubtitleFileId, type MediaDetails } from "@space/shared/libraryTypes";
import { defaultEditionId } from "@space/shared/mediaEditions";
import { normalizeLanguageCode } from "@space/shared/trackPrefs";

export const TRACK_FINGERPRINT_ANALYSIS_KIND = "track-fingerprint-v1";

type CheckTracksPayload = InferPayload<typeof badgerIngestCheckTracks>;
type CheckTracksResult = InferResult<typeof badgerIngestCheckTracks>;

export type TrackDedupLibrary = { call(method: string, args?: unknown[]): Promise<unknown> };

/** A dropped audio track as listened to by the check. */
export type DroppedAudioSound = { channels: number; fingerprint: Uint32Array };

export type TrackDedupOutcome = {
  result: CheckTracksResult;
  /** Episode the edition belongs to; null for a film or a title not stored yet. */
  episodeId: string | null;
  /** Dropped audio listened to: filename → per-kind audio index → sound. Tracks nothing could match are absent. */
  audio: Map<string, Map<number, DroppedAudioSound>>;
};

type StoredFingerprintEntry = { channels: number; height: number | null; fingerprint: string };
type StoredFingerprints = { version: 1; tracks: Record<string, StoredFingerprintEntry> };

export type TrackDedupService = {
  check(payload: CheckTracksPayload, signal?: AbortSignal): Promise<TrackDedupOutcome>;
  /** Adds and drops entries of the title/episode's fingerprint row (read, merge, write). */
  storeFingerprints(input: {
    mediaId: string;
    episodeId: string | null;
    add: Record<string, StoredFingerprintEntry>;
    remove: string[];
  }): Promise<void>;
};

const LOG = "[import-dedup]";

/** The language a track is compared within: ISO 639-1, `und` for none; `und` only matches `und`. */
const languageKey = (raw: string | null | undefined): string => normalizeLanguageCode(raw) ?? "und";

const parseFingerprintRow = (payload: unknown): Record<string, StoredFingerprintEntry> => {
  if (!payload || typeof payload !== "object") return {};
  const { version, tracks } = payload as { version?: unknown; tracks?: unknown };
  if (version !== 1 || !tracks || typeof tracks !== "object") return {};
  const out: Record<string, StoredFingerprintEntry> = {};
  for (const [id, raw] of Object.entries(tracks as Record<string, unknown>)) {
    const entry = raw as Partial<StoredFingerprintEntry> | null;
    if (!entry || typeof entry.channels !== "number" || typeof entry.fingerprint !== "string") continue;
    out[id] = { channels: entry.channels, height: typeof entry.height === "number" ? entry.height : null, fingerprint: entry.fingerprint };
  }
  return out;
};

const probeAudioChannels = async (filePath: string, audioIndex: number, ffprobePath?: string): Promise<number> => {
  const { streams } = await runFfprobe(
    ["-v", "error", "-select_streams", `a:${audioIndex}`, "-show_streams", "-print_format", "json", filePath],
    { ffprobePath },
  );
  const channels = Number(streams[0]?.channels);
  if (!Number.isFinite(channels) || channels <= 0) throw new Error(`no channel count for audio ${audioIndex} of ${filePath}`);
  return channels;
};

type DroppedTrack = {
  filename: string;
  height: number | null;
  kind: "audio" | "subtitle";
  index: number;
  language: string;
  /** Subtitles: the stored format it converts to. */
  format: string | null;
  stored: BadgerIngestTrackVerdict;
};

export const createTrackDedupService = (deps: {
  libraryDb: TrackDedupLibrary;
  /** Downloads and decrypts one stored object (the signed-in user's token and library key); throws. */
  downloadObject: (objectKey: string) => Promise<Buffer>;
  ffmpegPath?: string;
  ffprobePath?: string;
  /** Decodes the audio to fingerprint (the shipped ffmpeg cannot write raw PCM); default `mpv` from PATH. */
  mpvPath?: string;
  /** mpv's environment (the platform layer's launch env). */
  mpvEnv?: NodeJS.ProcessEnv;
}): TrackDedupService => {
  const { libraryDb, ffmpegPath, ffprobePath, mpvPath, mpvEnv } = deps;

  const readFingerprintRow = async (mediaId: string, episodeId: string | null) => {
    const rows = ((await libraryDb.call("listSkipAnalysis", [mediaId, TRACK_FINGERPRINT_ANALYSIS_KIND])) ?? []) as Array<{
      episodeId: string | null;
      payload: unknown;
    }>;
    return parseFingerprintRow(rows.find((row) => (row.episodeId ?? null) === episodeId)?.payload);
  };

  const storeFingerprints: TrackDedupService["storeFingerprints"] = async ({ mediaId, episodeId, add, remove }) => {
    const tracks = { ...(await readFingerprintRow(mediaId, episodeId)), ...add };
    for (const id of remove) delete tracks[id];
    const payload: StoredFingerprints = { version: 1, tracks };
    await libraryDb.call("upsertSkipAnalysis", [mediaId, episodeId, TRACK_FINGERPRINT_ANALYSIS_KIND, payload]);
    console.info(`${LOG} fingerprints stored`, { mediaId, episodeId, added: Object.keys(add).length, removed: remove.length });
  };

  const check: TrackDedupService["check"] = async (payload, signal) => {
    const startedAt = Date.now();
    const { mediaId, season, episode, editionId } = payload;
    console.info(`${LOG} check start`, {
      mediaId,
      season,
      episode,
      editionId,
      files: payload.files.map((f) => ({ filename: f.filename, audio: f.audio.length, subtitles: f.subtitles.length })),
    });
    const workDir = await mkdtemp(join(tmpdir(), "sf-import-dedup-"));
    try {
      // The edition's stored tracks (none for a new edition or a title not stored yet).
      const details = mediaId && editionId !== null ? ((await libraryDb.call("getMediaDetails", [mediaId])) as MediaDetails | null) : null;
      const episodeId =
        details?.episodes.find((e) => e.seasonNumber === season && e.episodeNumber === episode)?.id ?? null;
      const editionFileIds = new Set(
        (details?.files ?? [])
          .filter(
            (f) =>
              (f.season ?? null) === season &&
              (f.episode ?? null) === episode &&
              (f.editionId ?? defaultEditionId(details!.id, f.season ?? null, f.episode ?? null)) === editionId,
          )
          .map((f) => f.id),
      );
      const inEdition = (track: { fileId: string | null; episodeId: string | null }) =>
        track.fileId ? editionFileIds.has(track.fileId) : editionFileIds.size > 0 && (track.episodeId ?? null) === episodeId;
      const dropAudioLanguages = new Set(payload.files.flatMap((f) => f.audio.map((a) => languageKey(a.language))));
      const dropSubtitleLanguages = new Set(payload.files.flatMap((f) => f.subtitles.map((s) => languageKey(s.language))));
      const storedAudio = (details?.audioTracks ?? []).filter(
        (t) => t.initKey && inEdition(t) && dropAudioLanguages.has(languageKey(t.language)),
      );
      const storedSubtitles = (details?.subtitleTracks ?? []).filter(
        (t) =>
          t.objectKey &&
          t.source !== "ocr" &&
          !isSidecarSubtitleFileId(t.fileId) &&
          inEdition(t) &&
          dropSubtitleLanguages.has(languageKey(t.language)),
      );

      // Backfill: the stored audio tracks' sound, from this device's row or by listening to them once.
      const storedSounds = new Map<string, { channels: number; fingerprint: Uint32Array }>();
      if (mediaId && storedAudio.length > 0) {
        const cached = await readFingerprintRow(mediaId, episodeId);
        const added: Record<string, StoredFingerprintEntry> = {};
        for (const track of storedAudio) {
          const hit = cached[track.id];
          if (hit) {
            storedSounds.set(track.id, { channels: hit.channels, fingerprint: decodeAudioFingerprint(hit.fingerprint) });
            continue;
          }
          const backfillStart = Date.now();
          const path = join(workDir, `stored-${storedSounds.size}.m4a`);
          try {
            for (const key of [track.initKey!, ...track.chunks.map((c) => c.key)]) {
              signal?.throwIfAborted();
              await appendFile(path, await deps.downloadObject(key));
            }
            const channels = await probeAudioChannels(path, 0, ffprobePath);
            const fingerprint = await fingerprintAudioTrack({ filePath: path, audioIndex: 0, mpvPath, env: mpvEnv, signal });
            storedSounds.set(track.id, { channels, fingerprint });
            added[track.id] = { channels, height: null, fingerprint: encodeAudioFingerprint(fingerprint) };
            console.info(`${LOG} backfill stored track`, {
              trackId: track.id,
              language: track.language,
              channels,
              pieces: track.chunks.length + 1,
              ms: Date.now() - backfillStart,
            });
          } catch (err) {
            if (signal?.aborted) throw err;
            console.warn(`${LOG} backfill failed; the stored track is not compared`, {
              trackId: track.id,
              error: err instanceof Error ? err.message : String(err),
            });
          } finally {
            await rm(path, { force: true });
          }
        }
        if (Object.keys(added).length > 0) await storeFingerprints({ mediaId, episodeId, add: added, remove: [] });
      }

      // Every dropped track that something of its language could match is listened to / extracted.
      const audioByLanguage = new Map<string, number>();
      for (const f of payload.files) for (const a of f.audio) audioByLanguage.set(languageKey(a.language), (audioByLanguage.get(languageKey(a.language)) ?? 0) + 1);
      const subtitlesByLanguage = new Map<string, number>();
      for (const f of payload.files) for (const s of f.subtitles) subtitlesByLanguage.set(languageKey(s.language), (subtitlesByLanguage.get(languageKey(s.language)) ?? 0) + 1);
      const storedSoundLanguages = new Set(storedAudio.filter((t) => storedSounds.has(t.id)).map((t) => languageKey(t.language)));
      const storedSubtitleLanguages = new Set(storedSubtitles.map((t) => languageKey(t.language)));

      const audio = new Map<string, Map<number, DroppedAudioSound>>();
      const subtitleBodies = new Map<string, string | Uint8Array>();
      const tracks: DroppedTrack[] = [];
      for (const [fileIndex, f] of payload.files.entries()) {
        const sounds = new Map<number, DroppedAudioSound>();
        audio.set(f.filename, sounds);
        for (const a of f.audio) {
          const lang = languageKey(a.language);
          tracks.push({ filename: f.filename, height: f.height, kind: "audio", index: a.index, language: lang, format: null, stored: { kind: "new" } });
          if (!storedSoundLanguages.has(lang) && (audioByLanguage.get(lang) ?? 0) < 2) continue;
          signal?.throwIfAborted();
          try {
            const channels = a.channels ?? (await probeAudioChannels(f.filename, a.index, ffprobePath));
            const fingerprint = await fingerprintAudioTrack({ filePath: f.filename, audioIndex: a.index, mpvPath, env: mpvEnv, signal });
            sounds.set(a.index, { channels, fingerprint });
          } catch (err) {
            if (signal?.aborted) throw err;
            console.warn(`${LOG} listening failed; the track counts as new`, {
              filename: f.filename,
              audioIndex: a.index,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
        for (const s of f.subtitles) {
          const lang = languageKey(s.language);
          const { format, codecArgs } = resolveSubtitleOutput(s.codec);
          tracks.push({ filename: f.filename, height: f.height, kind: "subtitle", index: s.index, language: lang, format, stored: { kind: "new" } });
          if (!storedSubtitleLanguages.has(lang) && (subtitlesByLanguage.get(lang) ?? 0) < 2) continue;
          signal?.throwIfAborted();
          const out = join(workDir, `drop-${fileIndex}-sub-${s.index}.${format}`);
          try {
            await runFfmpeg(["-y", "-nostdin", "-v", "error", "-i", f.filename, "-map", `0:s:${s.index}`, ...codecArgs, out], { ffmpegPath });
            const bytes = await readFile(out);
            subtitleBodies.set(`${f.filename}\n${s.index}`, format === "srt" ? bytes.toString("utf8") : new Uint8Array(bytes));
          } catch (err) {
            console.warn(`${LOG} subtitle extraction failed; the track counts as new`, {
              filename: f.filename,
              subtitleIndex: s.index,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }

      // Against the edition's stored tracks.
      const storedSubtitleBodies = new Map<string, string | Uint8Array | null>();
      const storedSubtitleBody = async (track: (typeof storedSubtitles)[number]) => {
        if (!storedSubtitleBodies.has(track.id)) {
          try {
            const bytes = await deps.downloadObject(track.objectKey!);
            storedSubtitleBodies.set(track.id, track.format === "srt" ? bytes.toString("utf8") : new Uint8Array(bytes));
          } catch (err) {
            console.warn(`${LOG} stored subtitle download failed; it is not compared`, {
              trackId: track.id,
              error: err instanceof Error ? err.message : String(err),
            });
            storedSubtitleBodies.set(track.id, null);
          }
        }
        return storedSubtitleBodies.get(track.id) ?? null;
      };
      const usedStored = new Set<string>();
      for (const track of tracks) {
        if (track.kind === "audio") {
          const sound = audio.get(track.filename)?.get(track.index);
          if (!sound) continue;
          let replaces: string | null = null;
          for (const stored of storedAudio) {
            const storedSound = storedSounds.get(stored.id);
            if (!storedSound || languageKey(stored.language) !== track.language) continue;
            if (!audioFingerprintsMatch(sound.fingerprint, storedSound.fingerprint)) continue;
            const keep = pickAudioTrackToKeep(
              { channels: sound.channels, height: track.height, stored: false },
              { channels: storedSound.channels, height: null, stored: true },
            );
            if (keep === "second") {
              track.stored = { kind: "found", storedTrackId: stored.id };
              break;
            }
            replaces ??= stored.id;
          }
          if (track.stored.kind === "new" && replaces) track.stored = { kind: "replaces", storedTrackId: replaces };
        } else {
          const body = subtitleBodies.get(`${track.filename}\n${track.index}`);
          if (body === undefined) continue;
          for (const stored of storedSubtitles) {
            if (languageKey(stored.language) !== track.language || (stored.format ?? "").toLowerCase() !== track.format) continue;
            const storedBody = await storedSubtitleBody(stored);
            if (storedBody !== null && subtitlesMatch(body, storedBody)) {
              track.stored = { kind: "found", storedTrackId: stored.id };
              break;
            }
          }
        }
        if (track.stored.kind === "found" || track.stored.kind === "replaces") usedStored.add(track.stored.storedTrackId);
      }

      // Against the drop's other versions: of the same sound or subtitle, one version keeps it, the others share it.
      const sameContent = (a: DroppedTrack, b: DroppedTrack): boolean => {
        if (a.kind !== b.kind || a.language !== b.language) return false;
        if (a.kind === "audio") {
          const left = audio.get(a.filename)?.get(a.index);
          const right = audio.get(b.filename)?.get(b.index);
          return Boolean(left && right && audioFingerprintsMatch(left.fingerprint, right.fingerprint));
        }
        const left = subtitleBodies.get(`${a.filename}\n${a.index}`);
        const right = subtitleBodies.get(`${b.filename}\n${b.index}`);
        return left !== undefined && right !== undefined && a.format === b.format && subtitlesMatch(left, right);
      };
      const side = (t: DroppedTrack) => ({
        channels: t.kind === "audio" ? (audio.get(t.filename)?.get(t.index)?.channels ?? 0) : 1,
        height: t.height,
        stored: false,
      });
      const verdicts = new Map<DroppedTrack, BadgerIngestTrackVerdict>();
      for (const track of tracks) {
        let verdict = track.stored;
        if (verdict.kind !== "found") {
          const group = tracks
            .filter((other) => other === track || (other.filename !== track.filename && other.stored.kind !== "found" && sameContent(track, other)))
            .sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : a.index - b.index));
          const winner = group.reduce((best, other) => (pickAudioTrackToKeep(side(best), side(other)) === "first" ? best : other));
          if (winner !== track) verdict = { kind: "shared", withFilename: winner.filename, withIndex: winner.index };
        }
        verdicts.set(track, verdict);
        console.info(`${LOG} verdict`, {
          filename: track.filename,
          kind: track.kind,
          index: track.index,
          language: track.language,
          verdict,
        });
      }

      const result: CheckTracksResult = {
        status: "done",
        files: payload.files.map((f) => ({
          filename: f.filename,
          audio: tracks.filter((t) => t.filename === f.filename && t.kind === "audio").map((t) => ({ index: t.index, verdict: verdicts.get(t)! })),
          subtitles: tracks.filter((t) => t.filename === f.filename && t.kind === "subtitle").map((t) => ({ index: t.index, verdict: verdicts.get(t)! })),
        })),
        storedTracks: [
          ...storedAudio
            .filter((t) => usedStored.has(t.id))
            .map((t) => ({ id: t.id, kind: "audio" as const, language: t.language, label: t.label || null, channels: storedSounds.get(t.id)?.channels ?? null })),
          ...storedSubtitles
            .filter((t) => usedStored.has(t.id))
            .map((t) => ({ id: t.id, kind: "subtitle" as const, language: t.language, label: t.label || null, channels: null })),
        ],
      };
      console.info(`${LOG} check done`, {
        mediaId,
        editionId,
        ms: Date.now() - startedAt,
        verdicts: [...verdicts.values()].reduce<Record<string, number>>((acc, v) => ({ ...acc, [v.kind]: (acc[v.kind] ?? 0) + 1 }), {}),
      });
      return { result, episodeId, audio };
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  };

  return { check, storeFingerprints };
};

const MAX_REMEMBERED_CHECKS = 50;

/**
 * `badger.ingest.check_tracks`: never waits. The first call with a payload starts its check and answers `checking`
 * (no verdict yet); calls with the same payload answer `checking` until it ends, then `done` or `failed`.
 */
export const createBadgerIngestCheckTracksHandler = (check: TrackDedupService["check"]) => {
  const checks = new Map<string, { status: "checking" | "done" | "failed"; result: CheckTracksResult | null }>();
  return (payload: CheckTracksPayload): CheckTracksResult => {
    const key = JSON.stringify(payload);
    let entry = checks.get(key);
    if (!entry) {
      const started: { status: "checking" | "done" | "failed"; result: CheckTracksResult | null } = { status: "checking", result: null };
      entry = started;
      checks.set(key, started);
      while (checks.size > MAX_REMEMBERED_CHECKS) checks.delete(checks.keys().next().value!);
      check(payload).then(
        (outcome) => {
          started.status = "done";
          started.result = outcome.result;
        },
        (err: unknown) => {
          started.status = "failed";
          console.warn(`${LOG} check failed`, { mediaId: payload.mediaId, error: err instanceof Error ? err.message : String(err) });
        },
      );
    }
    if (entry.status === "done" && entry.result) return entry.result;
    return {
      status: entry.status,
      files: payload.files.map((f) => ({ filename: f.filename, audio: [], subtitles: [] })),
      storedTracks: [],
    };
  };
};
