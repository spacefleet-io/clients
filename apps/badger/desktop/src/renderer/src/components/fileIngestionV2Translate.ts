/**
 * Pure helper used by FileIngestionDialog's V2 submission branch.
 *
 * Translates the legacy `LabQueueAction[]` produced by the dialog into the
 * shape consumed by `runtime.jobs.v2`'s `submit_sources` command. The legacy
 * `queue_files` action carries BOTH the real source video AND a synthetic
 * "transcode" placeholder as separate `LabQueueFileInput` entries. The V2
 * pipeline already produces format jobs internally from `desiredFormats`, so
 * forwarding the synthetic transcode placeholder as a second source produced
 * the "4 jobs per movie" bug (1 source + 1 format per source = 4 instead of 2).
 *
 * This helper filters out non-source entries before flatMapping, so V2 only
 * ever sees the actual source files.
 *
 * It also forwards the per-file `audioTrackOverrides` / `subtitleTrackOverrides`
 * that the dialog accumulates (undefined-language picks AND auto-detected
 * corrections) into the V2 submit_sources `audioOverrides` / `subtitleOverrides`
 * fields. Without this hand-off, the runtime never sees the user's language
 * picks and media_audio_tracks ships with `language='und', label='Undefined'`.
 *
 * @bugfix effervescent-teapot Symptom A
 * @bugfix Bug #4 audio language override dropped end-to-end
 * @regression-proof
 */
import type { LabQueueAction } from "@/lib/labJobs";
import type { LabQueueFileInput } from "../../../shared/labQueueShared";
import type {
  BadgerIngestShowSkipCache,
  BadgerIngestSkipMarker,
} from "@space/runtime-contracts/badger/ingest";

export type V2Quality = "144p" | "240p" | "360p" | "480p" | "720p" | "1080p";

export type V2TrackOverride = { index: number; language: string; label: string };

export type V2SubmitHints = {
  mediaId?: string;
  season?: number;
  episode?: number;
  editionId?: string;
  newEdition?: { name: string; durationSeconds: number | null };
  replaceFormatId?: string;
};

/** INGS-EDIT-08 / INGS-EDIT-04: the file's own edition and Replace choices, layered on the action's hints. */
const withFileHints = (
  actionHints: V2SubmitHints | undefined,
  file: LabQueueFileInput,
): V2SubmitHints | undefined => {
  if (!file.editionId && !file.replaceFormatId) return actionHints;
  return {
    ...actionHints,
    ...(file.editionId ? { editionId: file.editionId } : {}),
    // A new edition always needs its name; an unnamed one would be refused by the contract.
    ...(file.editionId && file.newEdition && file.newEdition.name.trim() ? { newEdition: file.newEdition } : {}),
    ...(file.replaceFormatId ? { replaceFormatId: file.replaceFormatId } : {}),
  };
};

export type V2SubmitSource = {
  filename: string;
  sizeMb: number | null;
  sourceQuality?: string;
  desiredFormats: V2Quality[];
  hints?: V2SubmitHints;
  audioOverrides?: V2TrackOverride[];
  subtitleOverrides?: V2TrackOverride[];
  /** Per-episode markers for THIS file's episode (TV only). */
  skipMarkers?: BadgerIngestSkipMarker[];
  /** Full-show cache (TV only, idempotent across source jobs of the same show). */
  showSkipCache?: BadgerIngestShowSkipCache;
  /** INGS-SOURCE-04: re-encode the original with fresh timestamps (user chose the fix). */
  reencodeSource?: boolean;
  /** INGS-QUAL-06: the plan takes no video above 1080p: a 1080p version goes up instead of the original. */
  cap1080p?: boolean;
  /** INGS-DEDUP-01/02: the ticked tracks of this file, by per-kind index; absent = all. */
  audioTrackIndexes?: number[];
  subtitleTrackIndexes?: number[];
  /** INGS-DEDUP-01: the other versions of this drop and edition, which may keep a shared track instead. */
  dedupSiblings?: DedupSibling[];
};

/** A sibling with its ticked tracks (absent = all): a sound unticked there is not stored with it, so this file keeps it. */
type DedupSibling = {
  filename: string;
  height: number | null;
  audioTrackIndexes?: number[];
  subtitleTrackIndexes?: number[];
};

/** INGS-DEDUP-01: the versions stored with this one: same episode slot (groupId), same edition. */
const dedupSiblingsOf = (
  file: LabQueueFileInput,
  versions: ReadonlyArray<LabQueueFileInput>,
): DedupSibling[] | undefined => {
  if (!versions.includes(file)) return undefined;
  const siblings = versions
    .filter(
      (other) =>
        other !== file &&
        other.groupId === file.groupId &&
        (other.editionId ?? null) === (file.editionId ?? null),
    )
    .map((other) => ({
      filename: other.filename,
      height: other.videoMeta?.height && other.videoMeta.height > 0 ? other.videoMeta.height : null,
      ...(other.audioTrackIndexes ? { audioTrackIndexes: other.audioTrackIndexes } : {}),
      ...(other.subtitleTrackIndexes ? { subtitleTrackIndexes: other.subtitleTrackIndexes } : {}),
    }));
  return siblings.length > 0 ? siblings : undefined;
};

/**
 * Treat entries with `jobType === "source"` OR a missing/undefined `jobType`
 * (legacy entries) as real sources. Anything explicitly tagged "transcode" or
 * any other non-source value is dropped — V2 derives format jobs from
 * `desiredFormats`, not from extra synthetic entries.
 */
export const isV2SourceEntry = (file: LabQueueFileInput): boolean => {
  const jobType = file.jobType;
  return jobType === undefined || jobType === "source";
};

// Per-file track overrides arrive in the same `{ index, language, label }`
// shape the V2 contract expects (audio-only / subtitle-only index, ISO 639
// language code, free-form label). The renderer's preload-side probe IPC
// builds the per-kind index via `audioStreams.map((stream, index) => ...)`,
// so no conversion is required here. Empty / missing arrays become
// `undefined` so the contract stays minimal on the wire.
const sanitizeOverrides = (
  overrides: ReadonlyArray<{ index: number; language: string; label: string }> | undefined,
): V2TrackOverride[] | undefined => {
  if (!overrides || overrides.length === 0) return undefined;
  return overrides.map((o) => ({
    index: o.index,
    language: o.language,
    label: o.label,
  }));
};

export const translateActionsToV2Sources = (
  actions: LabQueueAction[],
  desiredFormats: V2Quality[],
  options?: {
    showSkipDataByCatalogId?: Map<number, BadgerIngestShowSkipCache>;
  }
): V2SubmitSource[] => {
  return actions
    .filter(
      (a): a is Extract<LabQueueAction, { type: "queue_files" }> =>
        a.type === "queue_files"
    )
    .flatMap((a) => {
      const presetMediaId =
        (a.preset?.media as { id?: string } | undefined)?.id ??
        (
          a.preset?.pendingMedia as { catalogId?: number } | undefined
        )?.catalogId?.toString();
      // TV preset: thread season/episode onto the wire so the runtime's
      // commit step can stamp media_files / media_audio_tracks with the
      // correct (season, episode), which in turn allows the renderer to
      // resolve `defaultPlayableEpisodeId` from `getPlayableEpisodeKeySet`.
      // Without this, addAudioTrackWithChunks stores `episodeId = null` and
      // the play button stays disabled forever after ingest succeeds.
      // Contract: badgerIngestSubmitSourceItemSchema accepts both fields as
      // positive integers (packages/runtime-contracts/src/badger/ingest.ts).
      const presetSeason =
        typeof a.preset?.season === "number" && a.preset.season > 0
          ? a.preset.season
          : undefined;
      const presetEpisode =
        typeof a.preset?.episode === "number" && a.preset.episode > 0
          ? a.preset.episode
          : undefined;
      const hints: V2SubmitHints = {};
      if (presetMediaId) hints.mediaId = presetMediaId;
      if (presetSeason !== undefined) hints.season = presetSeason;
      if (presetEpisode !== undefined) hints.episode = presetEpisode;
      const emittedHints = Object.keys(hints).length > 0 ? hints : undefined;
      const presetType =
        (a.preset?.media as { type?: string } | undefined)?.type ??
        (a.preset?.pendingMedia as { type?: string } | undefined)?.type;
      const presetCatalogId =
        (a.preset?.media as { catalogId?: number | null } | undefined)?.catalogId ??
        (a.preset?.pendingMedia as { catalogId?: number | null } | undefined)?.catalogId ??
        null;
      const showSkipCache =
        presetType === "tv" && typeof presetCatalogId === "number"
          ? options?.showSkipDataByCatalogId?.get(presetCatalogId)
          : undefined;
      // Files that store a version (not tracks-only), among which shared tracks are kept once.
      const versions = a.files.filter((file) => isV2SourceEntry(file) && file.includeSource !== false);
      return a.files.filter(isV2SourceEntry).map((file) => {
        const isTvSource = presetType === "tv" && showSkipCache !== undefined;
        const episodeKey =
          presetSeason !== undefined && presetEpisode !== undefined
            ? `${presetSeason}:${presetEpisode}`
            : null;
        const skipMarkers =
          isTvSource && episodeKey
            ? showSkipCache.markersByEpisode[episodeKey] ?? []
            : undefined;
        const dedupSiblings = dedupSiblingsOf(file, versions);
        return {
          filename: file.filename,
          sizeMb: file.sizeMb ?? null,
          sourceQuality: file.sourceQuality,
          // INGS-QUAL-06: one more version for the files chosen in the Standard window, whatever the account's own list.
          desiredFormats: file.add1080p && !desiredFormats.includes("1080p") ? [...desiredFormats, "1080p"] : desiredFormats,
          hints: withFileHints(emittedHints, file),
          audioOverrides: sanitizeOverrides(file.audioTrackOverrides),
          subtitleOverrides: sanitizeOverrides(file.subtitleTrackOverrides),
          ...(isTvSource ? { skipMarkers, showSkipCache } : {}),
          ...(file.reencodeSource ? { reencodeSource: true } : {}),
          ...(file.cap1080p ? { cap1080p: true } : {}),
          ...(file.audioTrackIndexes ? { audioTrackIndexes: file.audioTrackIndexes } : {}),
          ...(file.subtitleTrackIndexes ? { subtitleTrackIndexes: file.subtitleTrackIndexes } : {}),
          ...(dedupSiblings ? { dedupSiblings } : {}),
        };
      });
    });
};
