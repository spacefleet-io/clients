/**
 * @test-id PARROT-CORE-GENRES-001
 * @level unit
 * @why PAR-GENRE-01 / PAR-LIB-07: file genres are spelled a dozen ways; one shared piece of logic tidies them against
 *      The catalog's genre list in the rule's order (";", then "/" or "," only between known genres, junk dropped,
 *      forgiving match, three kept), fills an empty album from the catalog's votes without replacing a file's own word,
 *      and builds the Genres tab's families, pages, chips and palette entries from the subgenre tree.
 * @covers packages/parrot-core/src/genres.ts
 */
import { describe, expect, it } from "bun:test";
import type { MusicGenre } from "@space/shared/api";
import {
  buildParrotGenreIndex,
  buildParrotGenreLibrary,
  joinParrotGenres,
  parrotGenreCatalogStale,
  parrotGenreHas,
  parrotGenreKey,
  parrotGenreLabel,
  parrotImportGenre,
  parseParrotGenreCatalogCache,
  loadParrotGenreCatalog,
  PARROT_GENRE_CATALOG_REFRESH_MS,
  PARROT_GENRE_FAMILIES,
  PARROT_GENRE_OTHER,
  tidyParrotGenres,
} from "../src/genres";

const genre = (name: string, parents: string[] = [], otherNames: string[] = []): MusicGenre => ({ name, otherNames, parents });

/** A slice of the catalog's list: the families used below, a few chains, a multi-parent genre and a parentless one. */
const CATALOG = {
  version: "20261128-002205",
  genres: [
    genre("rock", [], ["rock music"]),
    genre("pop"),
    genre("pop rock", ["pop", "rock"]),
    genre("metal", ["rock"]),
    genre("heavy metal", ["metal"]),
    genre("electronic", [], ["electronica"]),
    genre("edm", ["electronic"]),
    genre("breakbeat", ["electronic"]),
    genre("drum and bass", ["edm", "breakbeat"], ["d&b", "dnb", "drum & bass"]),
    genre("jungle", ["drum and bass"]),
    genre("hip hop", [], ["hip-hop", "rap"]),
    genre("r&b", [], ["rhythm and blues"]),
    genre("jazz"),
    genre("swing", ["jazz"]),
    genre("lindy hop", ["swing"]),
    genre("noise"),
    genre("harsh noise", ["noise"]),
    genre("café music"),
  ],
};
const INDEX = buildParrotGenreIndex(CATALOG);

describe("genre keys and names (PAR-GENRE-01)", () => {
  // @req PAR-GENRE-01
  it("reads case, spaces, hyphens, accents and &/and/n alike", () => {
    const keys = ["Drum & Bass", "drum n bass", "Drum'n'Bass", "drum and bass", "DRUM-AND-BASS"].map(parrotGenreKey);
    console.info("[genres.test] drum and bass keys", keys);
    expect(new Set(keys).size).toBe(1);
    expect(new Set(["Hip-Hop", "hip hop", "HipHop"].map(parrotGenreKey)).size).toBe(1);
    expect(parrotGenreKey("Café Music")).toBe(parrotGenreKey("cafe music"));
    expect(parrotGenreKey("Rock")).not.toBe(parrotGenreKey("Pop"));
  });

  // @req PAR-LIB-07
  it("shows the catalog's English names with a capital first letter, letter words in capitals", () => {
    expect(parrotGenreLabel("drum and bass")).toBe("Drum and bass");
    expect(parrotGenreLabel("r&b")).toBe("R&B");
    expect(parrotGenreLabel("uk garage")).toBe("UK garage");
    expect(parrotGenreLabel("hip hop")).toBe("Hip hop");
    expect(parrotGenreLabel("constructor")).toBe("Constructor");
  });
});

describe("tidying a file's genre (PAR-GENRE-01)", () => {
  const cases: Array<[string | null, string[]]> = [
    ["Drum & Bass", ["Drum and bass"]],
    ["drum n bass", ["Drum and bass"]],
    ["Rock/Pop", ["Rock", "Pop"]],
    ["Rock, Pop", ["Rock", "Pop"]],
    ["AC/DC tribute", ["AC/DC tribute"]],
    ["Rock/AC-DC tribute", ["Rock/AC-DC tribute"]],
    ["Other", []],
    ["unknown", []],
    ["1997", []],
    ["", []],
    [null, []],
    ["HipHop", ["Hip hop"]],
    ["Hip-Hop; hip hop; Rap", ["Hip hop"]],
    ["Rock; Other; Jazz", ["Rock", "Jazz"]],
    ["Jazz; Swing; Lindy Hop; Rock", ["Jazz", "Swing", "Lindy hop"]],
    ["Electronica", ["Electronic"]],
    ["  Rhythm   and   Blues ", ["R&B"]],
    ["Bedroom Pop; Rock", ["Bedroom Pop", "Rock"]],
    ["Music", []],
    ["MUSIC", []],
    ["Misc", []],
    ["Miscellaneous", []],
    ["Genre", []],
    ["None", []],
    ["N/A", []],
    ["Unknown Genre", []],
    ["Undefined", []],
    ["Unclassified", []],
    ["Default", []],
    ["Various", []],
    ["Music; Rock", ["Rock"]],
    ["Rock Music", ["Rock"]],
  ];
  for (const [raw, tidy] of cases) {
    // @req PAR-GENRE-01
    it(`tidies ${JSON.stringify(raw)} to ${JSON.stringify(tidy)}`, () => {
      const got = tidyParrotGenres(raw, INDEX);
      console.info("[genres.test] tidy", JSON.stringify(raw), "→", JSON.stringify(got));
      expect(got).toEqual(tidy);
    });
  }

  // @req PAR-GENRE-01
  it("without the list only splits on ';' and drops junk, keeping each text as written", () => {
    expect(tidyParrotGenres("Rock/Pop; Other; 2001; Drum & Bass; drum n bass", null)).toEqual(["Rock/Pop", "Drum & Bass"]);
  });

  // @req PAR-GENRE-01
  it("stores up to three genres joined by '; '", () => {
    expect(joinParrotGenres(["Rock", "Pop", "Jazz", "Swing"])).toBe("Rock; Pop; Jazz");
    expect(joinParrotGenres([])).toBeNull();
  });

  // @req PAR-GENRE-01
  it("compares a stored text to a picked genre by its matched genre", () => {
    expect(parrotGenreHas("drum n bass", "Drum and bass", INDEX)).toBe(true);
    expect(parrotGenreHas("Rock/Pop", "Pop", INDEX)).toBe(true);
    expect(parrotGenreHas("AC/DC tribute", "Rock", INDEX)).toBe(false);
  });
});

describe("filling from the catalog's votes (PAR-GENRE-01)", () => {
  // @req PAR-GENRE-01
  it("fills only an album left with no genre, with at most three votes", () => {
    expect(parrotImportGenre("Other", ["jungle", "breakbeat", "edm", "electronic"], INDEX)).toBe("Jungle; Breakbeat; EDM");
    expect(parrotImportGenre(null, ["jungle"], INDEX)).toBe("Jungle");
    expect(parrotImportGenre("", [], INDEX)).toBeNull();
  });

  // @req PAR-GENRE-01
  it("keeps a file genre over the votes, known or not", () => {
    expect(parrotImportGenre("drum n bass", ["jungle"], INDEX)).toBe("Drum and bass");
    expect(parrotImportGenre("Bedroom Pop", ["pop"], INDEX)).toBe("Bedroom Pop");
  });

  // @req PAR-GENRE-01
  it("fills an album tagged only with a placeholder such as 'Music'", () => {
    expect(parrotImportGenre("Music", ["jungle", "breakbeat"], INDEX)).toBe("Jungle; Breakbeat");
    expect(parrotImportGenre("Misc; N/A", ["jazz"], INDEX)).toBe("Jazz");
  });
});

describe("the Genres tab (PAR-LIB-07)", () => {
  const albums = [
    { id: "a-dnb1", genre: "Drum & Bass", coverObjectKey: "c1" },
    { id: "a-dnb2", genre: "drum n bass", coverObjectKey: "c2" },
    { id: "a-jungle", genre: "Jungle", coverObjectKey: null },
    { id: "a-swing", genre: "Swing", coverObjectKey: "c4" },
    { id: "a-lindy", genre: "Lindy Hop", coverObjectKey: "c5" },
    { id: "a-poprock", genre: "Pop Rock", coverObjectKey: "c6" },
    { id: "a-metal", genre: "Heavy Metal", coverObjectKey: "c7" },
    { id: "a-noise", genre: "Harsh Noise", coverObjectKey: "c8" },
    { id: "a-own", genre: "AC/DC tribute", coverObjectKey: "c9" },
    { id: "a-none", genre: "Other", coverObjectKey: "c10" },
    { id: "a-mixed", genre: null, coverObjectKey: "c11" },
  ];
  const songs = [
    { id: "s-dnb1", albumId: "a-dnb1", genre: "Drum & Bass" },
    { id: "s-lindy", albumId: "a-lindy", genre: "Lindy Hop" },
    // A song with its own genre on an album with none.
    { id: "s-mixed", albumId: "a-mixed", genre: "Swing" },
  ];
  const library = buildParrotGenreLibrary(albums, songs, INDEX);

  // @req PAR-LIB-07
  it("shows one tile per family the library holds, in the families' order, Other last, with album counts and covers", () => {
    const tiles = library.tiles.map((tile) => [tile.id, tile.name, tile.albumIds.length, tile.coverAlbumIds]);
    console.info("[genres.test] tiles", JSON.stringify(tiles));
    expect(tiles).toEqual([
      ["rock", "Rock", 1, ["a-poprock"]],
      ["pop", "Pop", 1, ["a-poprock"]],
      ["electronic", "Electronic", 3, ["a-dnb1", "a-dnb2"]],
      ["jazz", "Jazz", 3, ["a-swing", "a-lindy", "a-mixed"]],
      ["metal", "Metal", 1, ["a-metal"]],
      [PARROT_GENRE_OTHER, null, 2, ["a-noise", "a-own"]],
    ]);
    expect(PARROT_GENRE_FAMILIES.length).toBeGreaterThanOrEqual(15);
  });

  // @req PAR-LIB-07
  it("opens a family's page with chips for its direct subgenres only", () => {
    const jazz = library.page(["jazz"])!;
    expect(jazz.crumbs).toEqual(["Jazz"]);
    expect(jazz.chips.map((chip) => chip.name)).toEqual(["Swing"]);
    expect(jazz.albumIds).toEqual(["a-swing", "a-lindy", "a-mixed"]);
    expect(jazz.songIds.sort()).toEqual(["s-lindy", "s-mixed"]);
  });

  // @req PAR-LIB-07
  it("a chip's page names its path and holds every genre under it", () => {
    const swing = library.page(["jazz", "swing"])!;
    console.info("[genres.test] Jazz › Swing", JSON.stringify(swing));
    expect(swing.crumbs).toEqual(["Jazz", "Swing"]);
    expect(swing.name).toBe("Swing");
    expect(swing.chips.map((chip) => chip.name)).toEqual(["Lindy hop"]);
    expect(swing.songIds.sort()).toEqual(["s-lindy", "s-mixed"]);
    expect(library.page(["jazz", "lindy hop"])).toBeNull();
    expect(library.page(["swing"])).toBeNull();
  });

  // @req PAR-LIB-07
  it("groups 'Drum & Bass' and 'drum n bass' as Drum and bass, under each of its parents inside Electronic", () => {
    const electronic = library.page(["electronic"])!;
    expect(electronic.chips.map((chip) => chip.name)).toEqual(["Breakbeat", "EDM"]);
    const viaEdm = library.page(["electronic", "edm", "drum and bass"])!;
    const viaBreakbeat = library.page(["electronic", "breakbeat", "drum and bass"])!;
    expect(viaEdm.name).toBe("Drum and bass");
    expect(viaEdm.albumIds).toEqual(["a-dnb1", "a-dnb2", "a-jungle"]);
    expect(viaBreakbeat.albumIds).toEqual(viaEdm.albumIds);
    expect(viaEdm.chips.map((chip) => chip.name)).toEqual(["Jungle"]);
  });

  // @req PAR-LIB-07
  it("a family stands alone even where the catalog places it under another", () => {
    expect(library.page(["rock"])!.chips.map((chip) => chip.id)).toEqual(["pop rock"]);
    expect(library.page(["metal"])!.chips.map((chip) => chip.id)).toEqual(["heavy metal"]);
  });

  // @req PAR-LIB-07
  it("puts parentless genres and unknown file genres under Other", () => {
    const other = library.page([PARROT_GENRE_OTHER])!;
    expect(other.crumbs).toEqual([null]);
    expect(other.chips.map((chip) => chip.name)).toEqual(["AC/DC tribute", "Noise"]);
    expect(library.page([PARROT_GENRE_OTHER, "noise", "harsh noise"])!.albumIds).toEqual(["a-noise"]);
  });

  // @req PAR-LIB-07
  it("lists every held genre for the palette with the first path to its page", () => {
    const found = Object.fromEntries(library.genres.map((one) => [one.name, one.path]));
    console.info("[genres.test] palette genres", JSON.stringify(found));
    expect(found["Drum and bass"]).toEqual(["electronic", "breakbeat", "drum and bass"]);
    expect(found["Lindy hop"]).toEqual(["jazz", "swing", "lindy hop"]);
    expect(found["AC/DC tribute"]).toEqual([PARROT_GENRE_OTHER, "?ac/dctribute"]);
    expect(found["Rock"]).toEqual(["rock"]);
    for (const one of library.genres) expect(library.page(one.path)).not.toBeNull();
  });

  // @req PAR-LIB-07
  it("without the list every genre sits under Other, still grouped by key", () => {
    const offline = buildParrotGenreLibrary(albums.slice(0, 2), [], null);
    expect(offline.tiles.map((tile) => tile.id)).toEqual([PARROT_GENRE_OTHER]);
    expect(offline.page([PARROT_GENRE_OTHER])!.chips.map((chip) => [chip.name, chip.albumIds])).toEqual([["Drum & Bass", ["a-dnb1", "a-dnb2"]]]);
  });
});

describe("the kept genre list (PAR-GENRE-01)", () => {
  // @req PAR-GENRE-01
  it("asks again after a week, and reads back only a well-formed list", () => {
    const cache = { fetchedAt: 1_000, catalog: CATALOG };
    expect(parrotGenreCatalogStale(null, 0)).toBe(true);
    expect(parrotGenreCatalogStale(cache, 1_000 + PARROT_GENRE_CATALOG_REFRESH_MS - 1)).toBe(false);
    expect(parrotGenreCatalogStale(cache, 1_000 + PARROT_GENRE_CATALOG_REFRESH_MS)).toBe(true);
    expect(parseParrotGenreCatalogCache(JSON.stringify(cache))).toEqual(cache);
    expect(parseParrotGenreCatalogCache("{")).toBeNull();
    expect(parseParrotGenreCatalogCache(JSON.stringify({ fetchedAt: 1 }))).toBeNull();
  });

  // @req PAR-GENRE-01
  it("uses the kept list under a week old, asks when stale, keeps the old one when the lookup fails, never keeps an empty one", async () => {
    let stored: string | null = null;
    const writes: string[] = [];
    const store = { read: () => stored, write: (raw: string) => void writes.push((stored = raw)) };
    let asked = 0;
    let answer: () => Promise<typeof CATALOG> = async () => CATALOG;
    const fetchCatalog = () => {
      asked += 1;
      return answer();
    };
    const lines: string[] = [];
    const first = await loadParrotGenreCatalog(store, fetchCatalog, 1_000, (line) => lines.push(line));
    const cached = await loadParrotGenreCatalog(store, fetchCatalog, 1_000 + PARROT_GENRE_CATALOG_REFRESH_MS - 1);
    answer = async () => {
      throw new Error("offline");
    };
    const failed = await loadParrotGenreCatalog(store, fetchCatalog, 1_000 + PARROT_GENRE_CATALOG_REFRESH_MS, (line) => lines.push(line));
    answer = async () => ({ version: "old-copy", genres: [] });
    const empty = await loadParrotGenreCatalog(store, fetchCatalog, 1_000 + PARROT_GENRE_CATALOG_REFRESH_MS);
    stored = null;
    const emptyFirst = await loadParrotGenreCatalog(store, fetchCatalog, 5);
    answer = async () => {
      throw new Error("offline");
    };
    const none = await loadParrotGenreCatalog(store, fetchCatalog, 6);
    console.info("[genres.test] catalog loads", JSON.stringify({ asked, writes: writes.length, lines }));
    expect(first).toEqual(CATALOG);
    expect(cached).toEqual(CATALOG);
    expect(failed).toEqual(CATALOG);
    expect(empty).toEqual(CATALOG);
    expect(emptyFirst).toEqual({ version: "old-copy", genres: [] });
    expect(none).toBeNull();
    expect(asked).toBe(5);
    expect(writes).toHaveLength(1);
  });
});
