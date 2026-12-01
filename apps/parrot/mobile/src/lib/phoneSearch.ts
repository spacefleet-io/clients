// What the phone's search (UX-PHONE-12) looks through on Parrot: the whole library on the device, in groups:
// Artists, Albums, Songs, Genres (PAR-LIB-07) and, once a playlist carries one, Tags (PAR-PL-06, UX-SEARCH-03). As the desktop palette
// (UX-SEARCH-02): an album also matches by its artist, a song by its artist and its album.
import { createFuzzyIndex, type FuzzyIndex } from "@space/shared/fuzzySearch";
import type { ArtistRow, ParrotGenreFound, ParrotTag, SongRow } from "@space/parrot-core";
import type { AlbumWithCover, WithCoverKeys } from "./library";

export type ParrotSearchItem =
  | { kind: "artist"; artist: ArtistRow }
  | { kind: "album"; album: AlbumWithCover }
  | { kind: "song"; song: WithCoverKeys<SongRow> }
  | { kind: "genre"; genre: ParrotGenreFound }
  | { kind: "tag"; tag: ParrotTag };

export type ParrotSearchGroupId = "artists" | "albums" | "songs" | "genres" | "tags";

const fields = (item: ParrotSearchItem): string[] =>
  item.kind === "artist"
    ? [item.artist.name]
    : item.kind === "album"
      ? [item.album.title, item.album.artistName]
      : item.kind === "song"
        ? [item.song.title, item.song.artistName, item.song.albumTitle]
        : item.kind === "genre"
          ? [item.genre.name]
          : [item.tag.name];

/**
 * The indexes, in the order the search shows them (Genres only when `genres` holds one, the genres the library holds as
 * `buildParrotGenreLibrary` finds them; Tags only when `tags` is given and holds one). Built once per
 * library version, never per keystroke.
 */
export const buildParrotSearchGroups = (library: {
  artists: readonly ArtistRow[];
  albums: readonly AlbumWithCover[];
  songs: ReadonlyArray<WithCoverKeys<SongRow>>;
  genres?: readonly ParrotGenreFound[];
  tags?: readonly ParrotTag[];
}): { id: ParrotSearchGroupId; index: FuzzyIndex<ParrotSearchItem> }[] => {
  const started = Date.now();
  const tags = library.tags ?? [];
  const genres = library.genres ?? [];
  const groups: { id: ParrotSearchGroupId; index: FuzzyIndex<ParrotSearchItem> }[] = [
    { id: "artists" as const, index: createFuzzyIndex<ParrotSearchItem>(library.artists.map((artist) => ({ kind: "artist", artist })), fields) },
    { id: "albums" as const, index: createFuzzyIndex<ParrotSearchItem>(library.albums.map((album) => ({ kind: "album", album })), fields) },
    { id: "songs" as const, index: createFuzzyIndex<ParrotSearchItem>(library.songs.map((song) => ({ kind: "song", song })), fields) },
    ...(genres.length > 0 ? [{ id: "genres" as const, index: createFuzzyIndex<ParrotSearchItem>(genres.map((genre) => ({ kind: "genre", genre })), fields) }] : []),
    ...(tags.length > 0 ? [{ id: "tags" as const, index: createFuzzyIndex<ParrotSearchItem>(tags.map((tag) => ({ kind: "tag", tag })), fields) }] : []),
  ];
  console.info(
    "phone-search.index",
    JSON.stringify({ artists: library.artists.length, albums: library.albums.length, songs: library.songs.length, genres: genres.length, tags: tags.length, ms: Date.now() - started }),
  );
  return groups;
};
