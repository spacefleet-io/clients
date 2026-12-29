// The albums an import's songs make, as their tags name them, and what each adds to the account. No Node, no React: the
// desktop's main process, its window and the phone app all count and group the same way.
import { PARROT_LIGHT_COPY } from "@space/parrot-core";
import type { ParrotScanEntry } from "./importEdit";

/** An album as the files' tags name it: the review shows it at once and looks it up on its own (PAR-UP-08). */
export type ParrotFileAlbum = { key: string; title: string; artist: string; year: number | null; files: string[] };

/** A track's place on its album, as one text. */
export const parrotTrackKey = (track: { disc: number; number: number }) => `${track.disc}:${track.number}`;

/** The tags' album a song is on: its album artist (else its artist) and album, as the scan read them. */
const fileAlbumKey = (entry: ParrotScanEntry) => `${(entry.albumArtist || entry.artist).trim().toLocaleLowerCase()}\u0000${entry.album.trim().toLocaleLowerCase()}`;
const tagOrder = (a: ParrotScanEntry, b: ParrotScanEntry) => a.disc - b.disc || a.number - b.number || a.title.localeCompare(b.title);

/** The spelling most of `names` use; the first in order breaks a tie. */
const commonest = (names: readonly string[]): string => {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return names.reduce((best, name) => ((counts.get(name) ?? 0) > (counts.get(best) ?? 0) ? name : best), names[0] ?? "");
};

/** The scan's songs grouped as their tags name their albums (each name spelled as most of its songs do), by artist, then year, then title. */
export const parrotFileAlbums = (entries: readonly ParrotScanEntry[]): ParrotFileAlbum[] => {
  const byKey = new Map<string, ParrotScanEntry[]>();
  for (const entry of entries) byKey.set(fileAlbumKey(entry), [...(byKey.get(fileAlbumKey(entry)) ?? []), entry]);
  return [...byKey.entries()]
    .map(([key, files]) => {
      const sorted = [...files].sort(tagOrder);
      return {
        key,
        title: commonest(sorted.map((entry) => entry.album)),
        artist: commonest(sorted.map((entry) => entry.albumArtist || entry.artist)),
        year: sorted.find((entry) => entry.year)?.year ?? null,
        files: sorted.map((entry) => entry.file),
      };
    })
    .sort((a, b) => a.artist.localeCompare(b.artist) || (a.year ?? 0) - (b.year ?? 0) || a.title.localeCompare(b.title));
};

/**
 * PAR-UP-08: the numbers a file album's songs take in the order the review shows them. They keep the slots their tags
 * hold, ascending, so dragging a song swaps which song sits on which number; tags with a missing number or the same
 * one twice are numbered 1..n instead.
 */
export const parrotImportSlots = (entries: readonly Pick<ParrotScanEntry, "disc" | "number">[]): Array<{ disc: number; number: number }> => {
  const slots = entries.map((entry) => ({ disc: entry.disc > 0 ? entry.disc : 1, number: entry.number })).sort((a, b) => a.disc - b.disc || a.number - b.number);
  const distinct = new Set(slots.map(parrotTrackKey)).size === slots.length;
  return distinct && slots.every((slot) => slot.number > 0) ? slots : entries.map((_, index) => ({ disc: 1, number: index + 1 }));
};

/**
 * PAR-QUOTA-01: the bytes a song's light copy will take on the account (PAR-FMT-02: Opus at 64 kbps), none when the
 * song's length is unknown. Every song gets one at import; songs over 90 minutes only on a strong computer, counted
 * all the same, which errs on the side of stopping an import that might not fit.
 */
export const parrotLightCopyBytes = (durationMs: number | null): number =>
  durationMs && durationMs > 0 ? Math.round(((durationMs / 1000) * PARROT_LIGHT_COPY.bitrateKbps * 1000) / 8) : 0;

/** An import's album with what it adds to the account: its files and their light copies. */
export type ParrotAlbumSize = { id: string; label: string; bytes: number; files: string[] };

export const parrotScanAlbumSizes = (entries: readonly ParrotScanEntry[]): ParrotAlbumSize[] => {
  const bytes = new Map(entries.map((entry) => [entry.file, entry.size + parrotLightCopyBytes(entry.durationMs)]));
  return parrotFileAlbums(entries).map((album) => ({
    id: album.key,
    label: [album.title, album.artist].filter(Boolean).join(" – "),
    bytes: album.files.reduce((sum, file) => sum + (bytes.get(file) ?? 0), 0),
    files: album.files,
  }));
};
