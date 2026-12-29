// The lyrics files of an import in its review (PAR-LYR-09): where each goes, and what the user changed. A file is placed
// on a song of the same import first, then on one of the library (by its header, its name, then its folders), and the
// user can always change or remove where it goes. A placement the review is not sure of is never applied until the user
// picks the song.
import { useMemo, useState } from "react";
import {
  parrotComparableName,
  parseParrotLyricsFile,
  placeParrotLyricsFile,
  type ParrotLyricsImportSong,
  type ParrotLyricsPlacement,
  type ParrotLyricsProblem,
} from "@space/parrot-core";
import type { ParrotScanEntry } from "./importEdit";
import type { ParrotImportLyricsChoice } from "./importReview";
import type { ParrotLibraryTrack } from "./library";
import { parrotFileName, type ParrotImportScan } from "./scanSongs";

/** A song a lyrics file goes on: one of the import's, by its audio file, or one of the library's. */
export type ParrotLyricsSong = ParrotImportLyricsChoice["song"];
/** A song the user can put a lyrics file on, with the names the review shows for it. */
export type ParrotLyricsSongOption = { song: ParrotLyricsSong; key: string; title: string; artist: string; album: string; here: boolean; search: string };
/** One lyrics file of the scan: why it cannot be kept (null: it can), and where the review would put it. */
export type ParrotImportLyricsItem = { file: string; name: string; problem: ParrotLyricsProblem | "unreadable" | null; guess: ParrotLyricsPlacement | null };
/** Where a lyrics file is: on a song (`how`: the review was sure, or the user chose), or nowhere yet. */
export type ParrotImportLyricsState = { item: ParrotImportLyricsItem; song: ParrotLyricsSong | null; how: "matched" | "chosen" | null };

/** What placing a lyrics file reads of a library song. */
export type ParrotLyricsLibrarySong = Pick<ParrotLibraryTrack, "id" | "title" | "artistName" | "albumTitle" | "durationMs">;

export const parrotLyricsSongKey = (song: ParrotLyricsSong) => ("file" in song ? `file:${song.file}` : `track:${song.trackId}`);

/**
 * The review's lyrics files and where each goes. `entries` are the import's songs with the names the review shows;
 * `tracks` the library's songs. A song takes one file: a second file the review would put on it waits to be placed.
 */
export function useParrotImportLyrics(scan: ParrotImportScan, entries: ReadonlyMap<string, ParrotScanEntry>, tracks: readonly ParrotLyricsLibrarySong[]) {
  const items = useMemo<ParrotImportLyricsItem[]>(() => {
    const importSongs: ParrotLyricsImportSong[] = scan.entries.map((entry) => ({
      id: entry.file,
      file: entry.file,
      title: entry.title,
      artist: entry.artist,
      album: entry.album,
      durationMs: entry.durationMs,
    }));
    const librarySongs = tracks.map((track) => ({ id: track.id, title: track.title, artist: track.artistName, album: track.albumTitle, durationMs: track.durationMs }));
    const read = scan.lyrics.map((found): ParrotImportLyricsItem => {
      const name = parrotFileName(found.file);
      if (found.text === undefined) return { file: found.file, name, problem: found.error === "tooBig" ? { kind: "tooBig" } : "unreadable", guess: null };
      const lyrics = parseParrotLyricsFile(found.text, name);
      const problem = lyrics.problems[0] ?? null;
      return { file: found.file, name, problem, guess: problem ? null : placeParrotLyricsFile({ path: found.file, tags: lyrics.tags }, importSongs, librarySongs) };
    });
    const placed = read.filter((item) => item.guess?.sure).length;
    console.info(`[import-review] ${read.length} lyrics file(s): ${placed} placed, ${read.filter((item) => item.problem).length} not readable as lyrics`);
    return read;
  }, [scan, tracks]);

  const options = useMemo<ParrotLyricsSongOption[]>(() => {
    const option = (song: ParrotLyricsSong, title: string, artist: string, album: string, here: boolean): ParrotLyricsSongOption => ({
      song,
      key: parrotLyricsSongKey(song),
      title,
      artist,
      album,
      here,
      search: parrotComparableName(`${title} ${artist} ${album}`),
    });
    return [
      ...[...entries.values()].map((entry) => option({ file: entry.file }, entry.title, entry.artist, entry.album, true)),
      ...tracks.map((track) => option({ trackId: track.id }, track.title, track.artistName, track.albumTitle, false)),
    ];
  }, [entries, tracks]);
  const optionOf = useMemo(() => new Map(options.map((option) => [option.key, option])), [options]);

  /** What the user chose for a file (null: removed from its song); a file not in here goes where the review put it. */
  const [picked, setPicked] = useState<Record<string, ParrotLyricsSong | null>>({});

  const states = useMemo<ParrotImportLyricsState[]>(() => {
    const taken = new Set<string>();
    return items.map((item): ParrotImportLyricsState => {
      const chosen = picked[item.file];
      const song = chosen !== undefined ? chosen : item.guess?.sure ? (item.guess.source === "import" ? { file: item.guess.id } : { trackId: item.guess.id }) : null;
      if (!song || item.problem || taken.has(parrotLyricsSongKey(song))) return { item, song: null, how: null };
      taken.add(parrotLyricsSongKey(song));
      return { item, song, how: chosen !== undefined ? "chosen" : "matched" };
    });
  }, [items, picked]);
  const onSong = useMemo(() => new Map(states.flatMap((state) => (state.song ? [[parrotLyricsSongKey(state.song), state] as const] : []))), [states]);

  /** Puts a file on a song (null: on none); the file that was on that song waits to be placed. */
  const pick = (file: string, song: ParrotLyricsSong | null) => {
    const before = song ? onSong.get(parrotLyricsSongKey(song)) : undefined;
    console.info(`[import-review] lyrics ${JSON.stringify(parrotFileName(file))} ${song ? `put on ${JSON.stringify(parrotLyricsSongKey(song))}` : "removed"}${before && before.item.file !== file ? `; ${JSON.stringify(before.item.name)} waits to be placed` : ""}`);
    setPicked((previous) => ({ ...previous, ...(before && before.item.file !== file ? { [before.item.file]: null } : {}), [file]: song }));
  };

  /** The files on a song, as confirmImport takes them; an import song's file only while the song is ticked. */
  const choices = (ticked: ReadonlySet<string>): ParrotImportLyricsChoice[] =>
    states.flatMap((state) => (state.song && (!("file" in state.song) || ticked.has(state.song.file)) ? [{ lyricsFile: state.item.file, song: state.song }] : []));

  return { states, options, optionOf, onSong, pick, choices };
}

export type ParrotImportLyrics = {
  states: ParrotImportLyricsState[];
  options: ParrotLyricsSongOption[];
  optionOf: ReadonlyMap<string, ParrotLyricsSongOption>;
  onSong: ReadonlyMap<string, ParrotImportLyricsState>;
  pick: (file: string, song: ParrotLyricsSong | null) => void;
  choices: (ticked: ReadonlySet<string>) => ParrotImportLyricsChoice[];
};
