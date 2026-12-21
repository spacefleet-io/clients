/**
 * The duplicate-track check as the import shows it (INGS-DEDUP-01 audio, INGS-DEDUP-02 subtitles, INGS-EDIT-09 track
 * line): the request sent for one edition's dropped files, what each track row says, which ticks are locked, what the
 * folded line counts, and which tracks each file is sent with. The check never holds Add to library back: a track it
 * has not answered for is ticked, and the runtime checks it again while importing.
 */
import type { BadgerIngestTrackVerdict, badgerIngestCheckTracks } from "@space/runtime-contracts/badger/ingest";
import type { InferPayload, InferResult } from "@space/runtime-contracts/helpers";
import { normalizeFileIngestionLanguageCode } from "./fileIngestionTracks";

export type TrackCheckPayload = InferPayload<typeof badgerIngestCheckTracks>;
export type TrackCheckResult = InferResult<typeof badgerIngestCheckTracks>;
export type TrackKind = "audio" | "subtitle";
/** A check answer, or `checking` while it is not in yet, or `unchecked` when no answer will come before Add. */
export type TrackRowVerdict = BadgerIngestTrackVerdict | { kind: "checking" } | { kind: "unchecked" };

/** What a check request knows of one dropped video file, read from its probe at drop time. */
export type TrackCheckFile = {
  candidateId: string;
  path: string;
  height: number | null;
  audioTracks: ReadonlyArray<{ index: number; language?: string | null; channels?: number | null }>;
  subtitleTracks: ReadonlyArray<{ index: number; language?: string | null; codec?: string | null }>;
};

/** The state of a check sent but not answered yet. */
export const PENDING_TRACK_CHECK: TrackCheckResult = { status: "checking", files: [], storedTracks: [] };

/** Key of one track's tick: `${candidateId}:a:${index}` or `${candidateId}:s:${index}` (per-kind index). */
export const trackTickKey = (candidateId: string, kind: TrackKind, index: number) =>
  `${candidateId}:${kind === "audio" ? "a" : "s"}:${index}`;

/**
 * The check request for one edition's dropped files; null when none of them has a track. A track whose language the
 * user picked (an undefined one) is sent with that language.
 */
export const buildTrackCheckPayload = (params: {
  mediaId: string | null;
  season: number | null;
  episode: number | null;
  editionId: string | null;
  files: ReadonlyArray<TrackCheckFile>;
  /** Undefined-track answers keyed `${candidateId}:${audio|subtitle}:${index}`. */
  decisions: Readonly<Record<string, { keepUndefined: boolean; language: string }>>;
}): TrackCheckPayload | null => {
  const languageOf = (candidateId: string, kind: TrackKind, index: number, probed: string | null | undefined) => {
    const decision = params.decisions[`${candidateId}:${kind}:${index}`];
    return normalizeFileIngestionLanguageCode(decision && !decision.keepUndefined ? decision.language : probed);
  };
  const files = params.files.map((file) => ({
    filename: file.path,
    height: file.height && file.height > 0 ? file.height : null,
    audio: file.audioTracks.map((track) => ({
      index: track.index,
      language: languageOf(file.candidateId, "audio", track.index, track.language),
      channels: track.channels && track.channels > 0 ? track.channels : null,
    })),
    subtitles: file.subtitleTracks.map((track) => ({
      index: track.index,
      language: languageOf(file.candidateId, "subtitle", track.index, track.language),
      codec: track.codec || "unknown",
    })),
  }));
  if (!files.some((file) => file.audio.length > 0 || file.subtitles.length > 0)) return null;
  return { mediaId: params.mediaId, season: params.season, episode: params.episode, editionId: params.editionId, files };
};

/**
 * What one track row says; `check` is undefined for a file no check covers (its edition still asked, or left out).
 * A track shared with another dropped version whose kept track the user unticked there (`unticked`) is stored with
 * this file instead: it reads `new` until that track is ticked again.
 */
export const trackVerdictOf = (
  check: TrackCheckResult | undefined,
  filename: string,
  kind: TrackKind,
  index: number,
  unticked?: (filename: string, kind: TrackKind, index: number) => boolean
): TrackRowVerdict => {
  if (!check) return { kind: "unchecked" };
  const file = check.files.find((entry) => entry.filename === filename);
  const listed = (kind === "audio" ? file?.audio : file?.subtitles)?.find((entry) => entry.index === index);
  if (listed?.verdict.kind === "shared" && unticked?.(listed.verdict.withFilename, kind, listed.verdict.withIndex)) return { kind: "new" };
  if (listed) return listed.verdict;
  return check.status === "failed" ? { kind: "unchecked" } : { kind: "checking" };
};

/** A track found again or kept by another dropped version is unticked and locked; any other follows the user's tick. */
export const trackTick = (verdict: TrackRowVerdict, override: boolean | undefined): { ticked: boolean; locked: boolean } =>
  verdict.kind === "found" || verdict.kind === "shared" ? { ticked: false, locked: true } : { ticked: override ?? true, locked: false };

/** The counts of a version row's folded track line. `sharedWith`: the first dropped file a shared track is kept by. */
export const trackFold = (rows: { audio: ReadonlyArray<TrackRowVerdict>; subtitles: ReadonlyArray<TrackRowVerdict> }) => {
  const all = [...rows.audio, ...rows.subtitles];
  const shared = all.flatMap((verdict) => (verdict.kind === "shared" ? [verdict.withFilename] : []));
  return {
    audio: rows.audio.length,
    subtitles: rows.subtitles.length,
    found: all.filter((verdict) => verdict.kind === "found").length,
    replaces: all.filter((verdict) => verdict.kind === "replaces").length,
    shared: shared.length,
    sharedWith: shared[0] ?? null,
    checking: all.some((verdict) => verdict.kind === "checking"),
  };
};

/** The tracks one file is sent with: its ticked ones, an empty list when none is (an absent list would mean all). */
export const candidateTrackIndexes = (
  candidateId: string,
  rows: {
    audio: ReadonlyArray<{ index: number; verdict: TrackRowVerdict }>;
    subtitles: ReadonlyArray<{ index: number; verdict: TrackRowVerdict }>;
  },
  ticks: Readonly<Record<string, boolean>>
): { audioTrackIndexes: number[]; subtitleTrackIndexes: number[] } => {
  const ticked = (kind: TrackKind, list: ReadonlyArray<{ index: number; verdict: TrackRowVerdict }>) =>
    list.filter((row) => trackTick(row.verdict, ticks[trackTickKey(candidateId, kind, row.index)]).ticked).map((row) => row.index);
  return { audioTrackIndexes: ticked("audio", rows.audio), subtitleTrackIndexes: ticked("subtitle", rows.subtitles) };
};
