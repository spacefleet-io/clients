import type { AudioTrack, MediaDetails, MediaFormat } from "./libraryTypes";

type SegmentOwner = Pick<MediaFormat | AudioTrack, "id" | "initKey" | "chunks">;
type SegmentDetails = Pick<MediaDetails, "id" | "playableTrackIds"> & {
  formats: ReadonlyArray<SegmentOwner>;
  audioTracks: ReadonlyArray<SegmentOwner>;
};

/** The segment lists of one title, read when it plays (LIB-LOAD-02), by format and audio track id. */
export type PlaybackSegments = {
  mediaId: string;
  tracks: ReadonlyMap<string, SegmentOwner>;
};

export const playbackSegmentsOf = (details: SegmentDetails): PlaybackSegments => ({
  mediaId: details.id,
  tracks: new Map([...details.formats, ...details.audioTracks].filter((track) => track.chunks.length > 0).map((track) => [track.id, track])),
});

/**
 * `latest`, as the library holds it (without segment lists), with the lists the player already read. Null when a
 * playable track of `latest` is not among them, or was stored again since (another init object): the title must then be
 * read again with its lists. The result carries no `playableTrackIds`, because its lists say it themselves.
 */
export const withPlaybackSegments = <D extends SegmentDetails>(latest: D, held: PlaybackSegments): D | null => {
  if (latest.id !== held.mediaId) return null;
  const { playableTrackIds, ...rest } = latest;
  if (!playableTrackIds) return latest;
  const playable = new Set(playableTrackIds);
  let complete = true;
  const fill = <T extends SegmentOwner>(track: T): T => {
    if (!playable.has(track.id)) return track;
    const read = held.tracks.get(track.id);
    if (!read || read.initKey !== track.initKey) {
      complete = false;
      return track;
    }
    return { ...track, chunks: read.chunks };
  };
  const formats = latest.formats.map(fill);
  const audioTracks = latest.audioTracks.map(fill);
  return complete ? ({ ...rest, formats, audioTracks } as unknown as D) : null;
};
