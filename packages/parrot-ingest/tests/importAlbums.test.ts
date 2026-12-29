/**
 * @test-id PARROT-INGEST-IMPORT-ALBUMS-001
 * @level unit
 * @why PAR-UP-08, PAR-QUOTA-01: every import review, on a computer or a phone, groups the songs into albums, numbers them
 *      and counts what each album adds to the account with these functions.
 * @covers packages/parrot-ingest/src/importAlbums.ts
 */
import { describe, expect, it } from "bun:test";
import { parrotFileAlbums, parrotImportSlots, parrotLightCopyBytes, parrotScanAlbumSizes } from "../src/importAlbums";
import type { ParrotScanEntry } from "../src/importEdit";

const entry = (file: string, patch: Partial<ParrotScanEntry>): ParrotScanEntry => ({
  file,
  size: 1_000,
  artist: "",
  albumArtist: "",
  compilation: false,
  album: "",
  title: file,
  disc: 1,
  number: 0,
  year: null,
  durationMs: null,
  ...patch,
});

describe("an import's albums and numbers from the tags", () => {
  // @req PAR-UP-08
  it("groups songs by album artist (else artist) and album, whatever the case, in the tags' order", () => {
    const albums = parrotFileAlbums([
      entry("/m/b2", { artist: "Linnet Park", album: "Meltway", title: "B", number: 2 }),
      entry("/m/a1", { artist: "linnet park", album: "MELTWAY", title: "A", number: 1 }),
      entry("/m/g", { artist: "Guest", albumArtist: "Linnet Park", album: "Meltway", title: "G", number: 3 }),
      entry("/m/z", { artist: "Aardvark", album: "Zoo", title: "Z", number: 1 }),
    ]);
    expect(albums.map((found) => [found.title, found.files])).toEqual([
      ["Zoo", ["/m/z"]],
      ["Meltway", ["/m/a1", "/m/b2", "/m/g"]],
    ]);
  });

  // @req PAR-UP-08
  it("numbers follow the order: the tags' slots when they are distinct, else 1..n", () => {
    // Dragged order (3, 1, 5): the slots stay 1, 3, 5, handed out in the new order.
    expect(parrotImportSlots([{ disc: 1, number: 3 }, { disc: 1, number: 1 }, { disc: 1, number: 5 }])).toEqual([
      { disc: 1, number: 1 },
      { disc: 1, number: 3 },
      { disc: 1, number: 5 },
    ]);
    expect(parrotImportSlots([{ disc: 1, number: 0 }, { disc: 1, number: 2 }])).toEqual([
      { disc: 1, number: 1 },
      { disc: 1, number: 2 },
    ]);
    expect(parrotImportSlots([{ disc: 1, number: 4 }, { disc: 1, number: 4 }, { disc: 1, number: 1 }])).toEqual([
      { disc: 1, number: 1 },
      { disc: 1, number: 2 },
      { disc: 1, number: 3 },
    ]);
  });

  // @req PAR-QUOTA-01
  it("an album adds its songs and their light copies; a song of unknown length adds its file alone", () => {
    const sizes = parrotScanAlbumSizes([
      entry("/m/a", { artist: "Linnet Park", album: "Meltway", number: 1, size: 30_000_000, durationMs: 180_000 }),
      entry("/m/b", { artist: "Linnet Park", album: "Meltway", number: 2, size: 20_000_000 }),
      entry("/m/z", { artist: "", album: "Zoo", number: 1, size: 5 }),
    ]);
    expect(parrotLightCopyBytes(180_000)).toBe(1_440_000);
    expect(sizes.map(({ label, bytes, files }) => ({ label, bytes, files }))).toEqual([
      { label: "Zoo", bytes: 5, files: ["/m/z"] },
      { label: "Meltway – Linnet Park", bytes: 51_440_000, files: ["/m/a", "/m/b"] },
    ]);
  });
});
