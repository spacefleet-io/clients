/**
 * ACCT-PLAN-13: what one title loses when an official app deletes the videos above 1080p of an account whose guarantee
 * refund reached its deadline with the library uncleared. The one decision both Badger apps take; the caller owns the
 * proof that the deletion is due, the reads and the deletes.
 * Portable: no DOM, no node:*.
 */
import type { MediaDetails } from "@space/shared";
import { isAbove1080p } from "@space/shared/above1080p";
import { collectMediaStorageKeys } from "./mediaDetails";

export type Above1080pDeletion =
  | { kind: "none" }
  /** A segment list could not be read: deleting now would leave pieces behind that no title names. */
  | { kind: "unreadable"; trackId: string }
  | {
      kind: "delete";
      /** Every version above 1080p, those of `emptiedFiles` included. */
      formatIds: string[];
      /** Files left with no version. The title and its episodes stay. */
      emptiedFiles: string[];
      /** Tracks that go with an emptied file. */
      audioTrackIds: string[];
      subtitleTrackIds: string[];
      /** Tracks of an emptied file whose edition keeps another file: they now name that file (PLAY-TRACK-09). */
      heirs: Array<{ fileId: string; heirFileId: string }>;
      /** The stored pieces nothing left in the title uses. */
      keys: string[];
    };

export const planAbove1080pDeletion = (
  details: Pick<MediaDetails, "files" | "episodes" | "formats" | "audioTracks" | "subtitleTracks">
): Above1080pDeletion => {
  const removed = new Set(details.formats.filter((format) => isAbove1080p(format.quality)).map((format) => format.id));
  if (removed.size === 0) return { kind: "none" };
  // A failed read of the packed segment lists reads as "no segments" (`OPTIONAL_QUERIES`).
  const unreadable = [...details.formats, ...details.audioTracks].find(
    (track) => !track.chunks?.length && (track.initKey || (track.totalSize ?? 0) > 0)
  );
  if (unreadable) return { kind: "unreadable", trackId: unreadable.id };

  const formats = details.formats.filter((format) => !removed.has(format.id));
  const keptFileIds = new Set(formats.map((format) => format.fileId));
  const emptied = new Set(
    details.formats.flatMap((format) => (removed.has(format.id) && !keptFileIds.has(format.fileId) ? [format.fileId] : []))
  );

  const goneTracks = new Set<string>();
  const heirs: Array<{ fileId: string; heirFileId: string }> = [];
  for (const file of details.files) {
    if (!emptied.has(file.id)) continue;
    const others = details.files.filter(
      (other) => !emptied.has(other.id) && other.season === file.season && other.episode === file.episode
    );
    const heir = others.find((other) => (other.editionId ?? null) === (file.editionId ?? null));
    if (heir) {
      heirs.push({ fileId: file.id, heirFileId: heir.id });
      continue;
    }
    const episodeId =
      details.episodes.find((entry) => entry.seasonNumber === file.season && entry.episodeNumber === file.episode)?.id ?? null;
    for (const track of [...details.audioTracks, ...details.subtitleTracks]) {
      // The last file of a film or episode takes all its tracks along, whichever file they name.
      const goes = others.length > 0 ? track.fileId === file.id : (track.episodeId ?? null) === episodeId;
      if (goes) goneTracks.add(track.id);
    }
  }

  const audioTracks = details.audioTracks.filter((track) => !goneTracks.has(track.id));
  const subtitleTracks = details.subtitleTracks.filter((track) => !goneTracks.has(track.id));
  const stillUsed = new Set(collectMediaStorageKeys({ formats, audioTracks, subtitleTracks }));
  return {
    kind: "delete",
    formatIds: [...removed],
    emptiedFiles: [...emptied],
    audioTrackIds: details.audioTracks.flatMap((track) => (goneTracks.has(track.id) ? [track.id] : [])),
    subtitleTrackIds: details.subtitleTracks.flatMap((track) => (goneTracks.has(track.id) ? [track.id] : [])),
    heirs,
    keys: collectMediaStorageKeys(details).filter((key) => !stillUsed.has(key)),
  };
};
