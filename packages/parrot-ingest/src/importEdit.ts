import type { ParrotCoverCrop } from "@space/parrot-core";
import type { ParrotListedTrack } from "@space/parrot-library-db-definition";
import type { ParrotCoverImage, ParrotTrackInfo } from "./trackInfo";

/** One song of a matched album's full tracklist (PAR-LIB-05): `{ disc, number, title, durationMs }`. */
export type { ParrotListedTrack };

/**
 * The names the user can change for one song before it is imported (PAR-UP-05), plus what a matched album fills in:
 * its year and the song's track number and disc (absent: the tag's stays), and its full tracklist, stored on the album
 * so its page lists the songs the user does not have (PAR-LIB-05). `albumArtist` (and its id in the metadata) is the
 * matched release's album artist: it replaces the file's album-artist tag, so a song tagged "Various Artists" lands
 * under the album's real artist unless the match is itself a various-artists compilation. `coverId` names the matched
 * album's cover in the lookup (the album's opaque id); the import stores that cover on the album
 * (PAR-META-04). `coverPicture` instead names a picture the review got from the desktop (one built into a scanned
 * file, or an image file the user picked, PAR-UP-08); `coverCrop` is the square of that cover the user framed
 * (PAR-META-22). `unidentified`: the user kept the song as is, matched to nothing, so the library marks it to be
 * identified later.
 */
export type ParrotImportEdit = {
  artist: string;
  album: string;
  title: string;
  albumArtist?: string;
  albumArtistMusicId?: string | null;
  year?: number | null;
  number?: number;
  disc?: number;
  tracklist?: ParrotListedTrack[];
  /** The matched album's id in the metadata (PAR-COPY-01): the copy-changes refresh and the cover pass find the album by it. */
  albumMusicId?: string | null;
  /** The matched song's id in our music copy (PAR-LYR-01): its lyrics lookup reads our lyrics copy by it. */
  trackMusicId?: string | null;
  /** The matched album's genres listeners voted for, most voted first (PAR-GENRE-01): an album its files tag with no genre takes them. */
  albumGenres?: string[];
  coverId?: string;
  coverPicture?: string;
  coverCrop?: ParrotCoverCrop;
  unidentified?: boolean;
  /**
   * The lyrics the user placed on this song in the review (PAR-LYR-09): a value is the lyrics file they chose, stored
   * as their own lyrics in place of a same-name `.lrc` or the tags' lyrics; `null` is "Remove": the song takes no
   * lyrics from the import's files, so the lookup finds them as for any song. `synced` is LRC text.
   */
  lyrics?: { synced: string | null; plain: string | null } | null;
};

/**
 * One song the scan found, as the confirm dialog shows it: its tags as the import would store them. `albumArtist` is
 * the file's album-artist tag here; with `compilation` it steers matching: a compilation's album is matched as a whole
 * first (PAR-META-03). The review never passes it on, the import's album artist comes from the match.
 */
export type ParrotScanEntry = ParrotImportEdit & {
  file: string;
  size: number;
  disc: number;
  number: number;
  durationMs: number | null;
  compilation?: boolean;
};

/**
 * The song as the user confirmed it: an edited artist, album or title replaces the tag (blank keeps it); a year, track
 * number or disc from the matched album replaces the tag's, and its tracklist goes with the song to the album
 * (PAR-LIB-05). The matched album's artist replaces the album-artist tag; without one, the album artist follows an
 * edited artist when it was the same name, so the album lands under the name the user typed. `cover`, the matched
 * album's cover from the lookup, comes before the picture built into the file (PAR-META-04): the album takes it and
 * the light copy embeds it.
 */
export const applyParrotImportEdit = (info: ParrotTrackInfo, edit: ParrotImportEdit, cover?: ParrotCoverImage | null): ParrotTrackInfo => {
  const artist = edit.artist.trim() || info.artist;
  const matchedAlbumArtist = edit.albumArtist?.trim();
  const albumArtist = matchedAlbumArtist || (info.albumArtist === info.artist ? artist : info.albumArtist);
  const keptAlbumArtistMusicId = albumArtist === info.albumArtist ? info.albumArtistMusicId : null;
  return {
    ...info,
    artist,
    albumArtist,
    // The file's artist id tags name the tagged artists only: a renamed artist loses its tag's id.
    artistMusicId: artist === info.artist ? info.artistMusicId : null,
    albumArtistMusicId: (matchedAlbumArtist ? edit.albumArtistMusicId : null) ?? keptAlbumArtistMusicId ?? null,
    album: edit.album.trim() || info.album,
    title: edit.title.trim() || info.title,
    year: edit.year ?? info.year,
    number: edit.number && edit.number > 0 ? edit.number : info.number,
    disc: edit.disc && edit.disc > 0 ? edit.disc : info.disc,
    // PAR-META-22: the framing is the chosen cover's; without a chosen cover the file's picture takes its centre square.
    ...(cover ? { cover, ...(edit.coverCrop ? { coverCrop: edit.coverCrop } : {}) } : {}),
    ...(edit.tracklist?.length ? { tracklist: edit.tracklist } : {}),
    ...(edit.albumMusicId ? { albumMusicId: edit.albumMusicId } : {}),
    ...(edit.trackMusicId ? { trackMusicId: edit.trackMusicId } : {}),
    ...(edit.albumGenres?.length ? { albumGenreVotes: edit.albumGenres } : {}),
    ...(edit.unidentified ? { unidentified: true } : {}),
    ...(edit.lyrics !== undefined ? { lyrics: edit.lyrics ? { ...edit.lyrics, user: true } : null } : {}),
  };
};
