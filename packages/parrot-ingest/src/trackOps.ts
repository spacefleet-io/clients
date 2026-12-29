import { isParrotCopyId, PARROT_LIGHT_COPY, PARROT_LYRICS_USER, parrotImportGenre, type ParrotCopyTags, type ParrotGenreIndex } from "@space/parrot-core";
import { contentShortId } from "@space/shared/contentId";
import { createParrotOp, type ParrotLibraryOp, type TrackFileChunkRow } from "@space/parrot-library-db-definition";
import { parrotTrackIds } from "./ids";
import type { ParrotTrackInfo } from "./trackInfo";

/** Where a split file's header, sound and tags went (PAR-FMT-01); null on a file stored whole. */
type ParrotSplitStored = { headerBytes: number; sourceSizeBytes: number; tagsObjectKey: string | null };

/** A song's file as stored: its chunks, the bytes a player reads, and how it was cut. */
export type ParrotStoredOriginal = { chunks: TrackFileChunkRow[]; sizeBytes: number; split: ParrotSplitStored | null };

/** The ops that add one uploaded file and its song, album and artists to the library. */
export const buildParrotTrackOps = (input: {
  info: ParrotTrackInfo;
  fileHash: string;
  sizeBytes: number;
  chunks: TrackFileChunkRow[];
  /** How the file was cut when stored (PAR-FMT-01); absent or null: stored whole. */
  split?: ParrotSplitStored | null;
  now: number;
  /**
   * True for an artist the library did not have when this import opened it. Such an artist takes the name the music
   * library matched (an op with a catalog id), whichever of its songs created it. Absent: every artist keeps its name.
   */
  newArtist?: (artistId: string) => boolean;
  /** The catalog's genre list (PAR-GENRE-01): the file's genres are tidied by it; without it they split on ";" only. */
  genreIndex?: ParrotGenreIndex | null;
  /** The album's cover when it is already stored; absent or null keeps the one the library has. */
  cover?: { coverObjectKey: string; coverThumbObjectKey: string | null } | null;
}): ParrotLibraryOp[] => {
  const { info, now } = input;
  // PAR-GENRE-01: the file's genres tidied (up to 3); an album with none takes the matched album's top 3 votes. A
  // song with none shows its album's, so its own stays empty.
  const albumGenre = parrotImportGenre(info.genre, info.albumGenreVotes, input.genreIndex);
  const songGenre = parrotImportGenre(info.genre, null, input.genreIndex);
  const ids = parrotTrackIds({ ...info, fileHash: input.fileHash });
  const meta = () => ({ id: crypto.randomUUID(), createdAt: new Date(now).toISOString() });
  // PAR-META-31: an artist already in the library keeps its name, the one the user may have given it. One this import
  // created keeps it too, unless this song brings the matched name: a song left as is ("linkin park") imported before
  // the matched ones ("Linkin Park") must not name the artist for all of them.
  const keepName = (artistId: string, musicId: string | null) => !(musicId && input.newArtist?.(artistId));
  const artistMusicId = info.artistMusicId ?? (ids.albumArtistId === ids.artistId ? info.albumArtistMusicId : null) ?? null;
  const ops: ParrotLibraryOp[] = [
    createParrotOp(
      "artist.upsert",
      { id: ids.artistId, musicId: artistMusicId, name: info.artist, sortName: info.artist, keepName: keepName(ids.artistId, artistMusicId) },
      meta()
    ),
  ];
  if (ids.albumArtistId !== ids.artistId) {
    const albumArtistMusicId = info.albumArtistMusicId ?? null;
    ops.push(
      createParrotOp(
        "artist.upsert",
        {
          id: ids.albumArtistId,
          musicId: albumArtistMusicId,
          name: info.albumArtist,
          sortName: info.albumArtist,
          keepName: keepName(ids.albumArtistId, albumArtistMusicId),
        },
        meta()
      )
    );
  }
  ops.push(
    createParrotOp(
      "album.upsert",
      {
        id: ids.albumId,
        title: info.album,
        albumArtistId: ids.albumArtistId,
        year: info.year,
        kind: "studio",
        // The matched album's id in the metadata (PAR-COPY-01); none keeps the one stored.
        musicId: info.albumMusicId ?? null,
        musicEditionId: null,
        coverObjectKey: input.cover?.coverObjectKey ?? null,
        coverThumbObjectKey: input.cover?.coverThumbObjectKey ?? null,
        createdAt: now,
        genre: albumGenre,
        // The matched album's full tracklist (PAR-LIB-05); none keeps the one stored.
        tracklist: info.tracklist ?? null,
      },
      meta()
    ),
    createParrotOp(
      "track.upsert",
      {
        id: ids.trackId,
        albumId: ids.albumId,
        disc: info.disc,
        number: info.number,
        title: info.title,
        artistId: ids.artistId,
        durationMs: info.durationMs,
        // The matched song's id in our music copy (PAR-LYR-01), so its lyrics lookup reads our copy by it; an
        // outside source's id (PAR-META-26) is never stored.
        musicId: info.trackMusicId && isParrotCopyId(info.trackMusicId) ? info.trackMusicId : null,
        genre: songGenre,
        ...(info.loudness ?? {}),
        // Kept as is at import (PAR-UP-05); absent keeps the stored flag.
        ...(info.unidentified ? { unidentified: true } : {}),
      },
      meta()
    ),
    createParrotOp(
      "track_file.upsert",
      {
        file: {
          id: ids.fileId,
          trackId: ids.trackId,
          codec: info.format.codec,
          container: info.format.container,
          mime: info.format.mime,
          lossless: info.format.lossless,
          bitrateKbps: info.bitrateKbps,
          sampleRate: info.sampleRate,
          sizeBytes: input.sizeBytes,
          lightCopy: false,
          createdAt: now,
          headerBytes: input.split?.headerBytes ?? null,
          sourceSizeBytes: input.split?.sourceSizeBytes ?? null,
          tagsObjectKey: input.split?.tagsObjectKey ?? null,
        },
        chunks: input.chunks,
      },
      meta()
    )
  );
  if (info.lyrics) ops.push(parrotFileLyricsOp(ids.trackId, info.lyrics, now, meta()));
  return ops;
};

/** The lyrics a song takes from the import's files: the user's own when they placed the file in the review (PAR-LYR-09). */
export const parrotFileLyricsOp = (trackId: string, lyrics: NonNullable<ParrotTrackInfo["lyrics"]>, now: number, meta: { id: string; createdAt: string }) =>
  createParrotOp("lyrics.set", { trackId, plain: lyrics.plain, synced: lyrics.synced, source: lyrics.user ? PARROT_LYRICS_USER : "file", fetchedAt: now }, meta);

/** The light copy's file ID: one per original, so making it again (another computer, a retry) lands on the same row. */
export const parrotLightFileId = (originalFileId: string): string => contentShortId("tf", "light", originalFileId);

/** What the light copy keeps of the original's tags: names, numbers and lyrics; no picture (PAR-FMT-02). */
export const parrotCopyTagsOf = (info: ParrotTrackInfo): ParrotCopyTags => ({
  title: info.title,
  artist: info.artist,
  album: info.album,
  albumArtist: info.albumArtist,
  number: info.number,
  disc: info.disc,
  year: info.year,
  genre: info.genre ?? null,
  lyrics: info.lyrics ?? null,
});

/** The op that records an uploaded light copy of `trackId`. */
export const buildParrotLightCopyOp = (input: {
  trackId: string;
  fileId: string;
  sizeBytes: number;
  chunks: TrackFileChunkRow[];
  now: number;
}): ParrotLibraryOp =>
  createParrotOp(
    "track_file.upsert",
    {
      file: {
        id: input.fileId,
        trackId: input.trackId,
        codec: PARROT_LIGHT_COPY.codec,
        container: PARROT_LIGHT_COPY.container,
        mime: PARROT_LIGHT_COPY.mime,
        lossless: false,
        bitrateKbps: PARROT_LIGHT_COPY.bitrateKbps,
        sampleRate: PARROT_LIGHT_COPY.sampleRate,
        sizeBytes: input.sizeBytes,
        lightCopy: true,
        createdAt: input.now,
      },
      chunks: input.chunks,
    },
    { id: crypto.randomUUID(), createdAt: new Date(input.now).toISOString() }
  );
