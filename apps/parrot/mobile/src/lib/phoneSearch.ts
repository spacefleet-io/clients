// What the phone's search (UX-PHONE-12) looks through on Parrot: the whole library on the device, in groups:
// Artists, Albums, Songs, Genres (PAR-LIB-07) and, once a playlist carries one, Tags (PAR-PL-06, UX-SEARCH-03). As the desktop palette
// (UX-SEARCH-02): an album also matches by its artist, a song by its artist and its album.
import { fuzzyIndexSlices, type FuzzyIndex } from "@space/shared/fuzzySearch";
import { allAtOnce, type SliceStats, type Slices } from "@space/shared/slices";
import type { ArtistRow, ParrotGenreFound, ParrotTag, SongRow } from "@space/parrot-core";
import type { AlbumWithCover, WithCoverKeys } from "./library";

export type ParrotSearchItem =
  | { kind: "artist"; artist: ArtistRow }
  | { kind: "album"; album: AlbumWithCover }
  | { kind: "song"; song: WithCoverKeys<SongRow> }
  | { kind: "genre"; genre: ParrotGenreFound }
  | { kind: "tag"; tag: ParrotTag };

export type ParrotSearchGroupId = "artists" | "albums" | "songs" | "genres" | "tags";

// The rows are searched as they are; a hit is wrapped with its kind only once found, so a long library keeps no object
// per row for the search (PAR-PERF-01).
const artistFields = (artist: ArtistRow) => [artist.name];
const albumFields = (album: AlbumWithCover) => [album.title, album.artistName];
const songFields = (song: WithCoverKeys<SongRow>) => [song.title, song.artistName, song.albumTitle];
const nameFields = (named: { name: string }) => [named.name];

export type ParrotSearchLibrary = {
  artists: readonly ArtistRow[];
  albums: readonly AlbumWithCover[];
  songs: ReadonlyArray<WithCoverKeys<SongRow>>;
  genres?: readonly ParrotGenreFound[];
  tags?: readonly ParrotTag[];
};

export type ParrotSearchGroups = { id: ParrotSearchGroupId; index: FuzzyIndex<ParrotSearchItem> }[];

/**
 * The indexes, in the order the search shows them (Genres only when `genres` holds one, the genres the library holds as
 * `buildParrotGenreLibrary` finds them; Tags only when `tags` is given and holds one). Built once per
 * library version, never per keystroke; in slices, so a long library never holds the screen (PAR-PERF-01).
 */
export function* parrotSearchGroupsSlices(library: ParrotSearchLibrary): Slices<ParrotSearchGroups> {
  const tags = library.tags ?? [];
  const genres = library.genres ?? [];
  const groups: ParrotSearchGroups = [
    { id: "artists", index: yield* fuzzyIndexSlices(library.artists, artistFields, (artist): ParrotSearchItem => ({ kind: "artist", artist })) },
    { id: "albums", index: yield* fuzzyIndexSlices(library.albums, albumFields, (album): ParrotSearchItem => ({ kind: "album", album })) },
    { id: "songs", index: yield* fuzzyIndexSlices(library.songs, songFields, (song): ParrotSearchItem => ({ kind: "song", song })) },
  ];
  if (genres.length > 0) groups.push({ id: "genres", index: yield* fuzzyIndexSlices(genres, nameFields, (genre): ParrotSearchItem => ({ kind: "genre", genre })) });
  if (tags.length > 0) groups.push({ id: "tags", index: yield* fuzzyIndexSlices(tags, nameFields, (tag): ParrotSearchItem => ({ kind: "tag", tag })) });
  return groups;
}

/** `ms` is the wait until the search is ready; built in slices, also its whole work and its longest slice. */
export const logParrotSearchIndex = (library: ParrotSearchLibrary, started: number, stats?: SliceStats) =>
  console.info(
    "phone-search.index",
    JSON.stringify({
      artists: library.artists.length,
      albums: library.albums.length,
      songs: library.songs.length,
      genres: library.genres?.length ?? 0,
      tags: library.tags?.length ?? 0,
      ms: Date.now() - started,
      ...(stats ? { sliced: 1, work: Math.round(stats.workMs), longest: Math.round(stats.longestSliceMs), slices: stats.slices, gc: stats.gc } : {}),
    }),
  );

/** `parrotSearchGroupsSlices` at once. */
export const buildParrotSearchGroups = (library: ParrotSearchLibrary): ParrotSearchGroups => {
  const started = Date.now();
  const groups = allAtOnce(parrotSearchGroupsSlices(library));
  logParrotSearchIndex(library, started);
  return groups;
};
