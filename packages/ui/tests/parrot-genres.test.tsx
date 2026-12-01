// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildParrotGenreIndex, buildParrotGenreLibrary, PARROT_GENRE_OTHER } from "@space/parrot-core";
import { ParrotGenreGallery, ParrotGenrePageView, type ParrotGenreLabels } from "../src/parrot/genres";

const log = (msg: string) => console.info(`[parrot-genres.test] ${msg}`);

const genre = (name: string, parents: string[] = [], otherNames: string[] = []) => ({ name, otherNames, parents });
/** A slice of the catalog's list: two families, a chain, a genre with two parents. */
const INDEX = buildParrotGenreIndex({
  version: "test",
  genres: [
    genre("rock"),
    genre("pop"),
    genre("pop rock", ["pop", "rock"]),
    genre("electronic"),
    genre("edm", ["electronic"]),
    genre("breakbeat", ["electronic"]),
    genre("drum and bass", ["edm", "breakbeat"], ["d&b", "drum & bass", "drum n bass"]),
  ],
});
const ALBUMS = [
  { id: "al-1", genre: "Drum & Bass", coverObjectKey: "c1" },
  { id: "al-2", genre: "drum n bass", coverObjectKey: "c2" },
  { id: "al-3", genre: "Rock/Pop", coverObjectKey: null },
  { id: "al-4", genre: "AC/DC tribute", coverObjectKey: "c4" },
  { id: "al-5", genre: "Other", coverObjectKey: "c5" },
  { id: "al-6", genre: "Pop rock", coverObjectKey: "c6" },
  { id: "al-7", genre: "electronic", coverObjectKey: "c7" },
  { id: "al-8", genre: "breakbeat", coverObjectKey: "c8" },
];
const SONGS = ALBUMS.map((album) => ({ id: `s-${album.id}`, albumId: album.id, genre: album.genre }));
const LIBRARY = buildParrotGenreLibrary(ALBUMS, SONGS, INDEX);

const LABELS: ParrotGenreLabels = {
  genres: "Genres",
  other: "Other",
  kicker: "Genre",
  albums: (n) => `${n} album${n === 1 ? "" : "s"}`,
  detail: (a, s) => `${a} album${a === 1 ? "" : "s"} · ${s} song${s === 1 ? "" : "s"}`,
  subgenres: "Subgenres",
  albumsHeading: "Albums",
  songsHeading: "Songs",
  empty: "No genres yet.",
};
const cover = (id: string) => (ALBUMS.find((album) => album.id === id)?.coverObjectKey ? `blob:${id}` : null);

/**
 * @level component
 * @why PAR-LIB-07: the Genres tab is a gallery of the fixed families, each with a cover collage and an album count,
 *   Other last; a genre's page has its breadcrumb, Play and Shuffle, its direct subgenres as chips, then its albums
 *   and songs, everything under it included. The file genres here are the messy tags of PAR-GENRE-01.
 */
describe("ParrotGenreGallery (PAR-LIB-07)", () => {
  afterEach(cleanup);

  // @req PAR-LIB-07[parrot,parrot-web-player]
  it("shows the families the library holds, in the fixed order, with album counts, a collage, and Other last", () => {
    const onOpen = vi.fn();
    render(<ParrotGenreGallery tiles={LIBRARY.tiles} labels={LABELS} coverSrc={cover} onOpen={onOpen} />);
    const tiles = screen.getAllByTestId("library-genre");
    const shown = tiles.map((tile) => `${tile.getAttribute("data-genre")}: ${tile.textContent}`);
    log(`tiles: ${JSON.stringify(shown)}`);
    expect(tiles.map((tile) => tile.getAttribute("data-genre"))).toEqual(["rock", "pop", "electronic", PARROT_GENRE_OTHER]);
    const counts = screen.getAllByTestId("library-genre-count").map((count) => count.textContent);
    // Rock: Rock/Pop and Pop rock; Electronic: the two drum and bass albums, electronic, breakbeat; Other: AC/DC tribute.
    expect(counts).toEqual(["2 albums", "2 albums", "4 albums", "1 album"]);
    expect(tiles.at(-1)!.textContent).toContain("Other");
    const collages = screen.getAllByTestId("genre-collage").map((collage) => collage.getAttribute("data-covers"));
    log(`collage covers: ${JSON.stringify(collages)}`);
    // Electronic has four covered albums: a 2×2; Rock has one covered album: that cover.
    expect(collages[2]).toBe("4");
    expect(within(tiles[2]!).getAllByTestId("genre-collage-cover")).toHaveLength(4);
    expect(collages[0]).toBe("1");
    fireEvent.click(tiles[2]!);
    expect(onOpen).toHaveBeenCalledWith("electronic");
  });

  // @req PAR-LIB-07[parrot,parrot-web-player]
  it("says so when no song carries a genre", () => {
    render(<ParrotGenreGallery tiles={[]} labels={LABELS} coverSrc={cover} onOpen={vi.fn()} />);
    expect(screen.getByTestId("genres-empty").textContent).toBe("No genres yet.");
  });
});

describe("ParrotGenrePageView (PAR-LIB-07)", () => {
  afterEach(cleanup);
  const view = (path: string[], onOpen = vi.fn()) => {
    const page = LIBRARY.page(path)!;
    render(
      <ParrotGenrePageView
        page={page}
        labels={LABELS}
        coverSrc={cover}
        onOpen={onOpen}
        actions={<button data-testid="genre-shuffle">Shuffle</button>}
        albums={<ul data-testid="albums">{page.albumIds.map((id) => <li key={id}>{id}</li>)}</ul>}
        songs={<ul data-testid="songs">{page.songIds.map((id) => <li key={id}>{id}</li>)}</ul>}
      />
    );
    return { page, onOpen };
  };

  // @req PAR-LIB-07[parrot,parrot-web-player]
  it("a family's page: breadcrumb, counts, Shuffle, direct subgenre chips A–Z, and everything under it", () => {
    const { onOpen } = view(["electronic"]);
    expect(screen.getByTestId("genre-title").textContent).toBe("Electronic");
    expect(screen.getByTestId("genre-detail").textContent).toBe("4 albums · 4 songs");
    expect(screen.getByTestId("genre-shuffle")).toBeTruthy();
    const chips = screen.getAllByTestId("genre-chip").map((chip) => chip.textContent);
    log(`chips: ${JSON.stringify(chips)}`);
    expect(chips).toEqual(["Breakbeat", "EDM"]);
    expect(screen.getByTestId("albums").textContent).toBe("al-1al-2al-7al-8");
    fireEvent.click(screen.getAllByTestId("genre-chip")[0]!);
    expect(onOpen).toHaveBeenCalledWith(["electronic", "breakbeat"]);
    fireEvent.click(screen.getByTestId("genre-crumb"));
    expect(onOpen).toHaveBeenLastCalledWith([]);
  });

  // @req PAR-LIB-07[parrot,parrot-web-player]
  it("a subgenre's page: the breadcrumb walks back up, and a genre with two parents shows under each", () => {
    const { onOpen } = view(["electronic", "breakbeat", "drum and bass"]);
    const crumbs = screen.getAllByTestId("genre-crumb").map((crumb) => crumb.textContent);
    log(`crumbs: ${JSON.stringify(crumbs)} › ${screen.getByTestId("genre-crumb-current").textContent}`);
    expect(crumbs).toEqual(["Genres", "Electronic", "Breakbeat"]);
    expect(screen.getByTestId("genre-crumb-current").textContent).toBe("Drum and bass");
    expect(screen.getByTestId("genre-detail").textContent).toBe("2 albums · 2 songs");
    expect(screen.queryByTestId("genre-chips")).toBeNull();
    fireEvent.click(screen.getAllByTestId("genre-crumb")[1]!);
    expect(onOpen).toHaveBeenCalledWith(["electronic"]);
    cleanup();
    expect(LIBRARY.page(["electronic", "edm", "drum and bass"])?.albumIds).toEqual(["al-1", "al-2"]);
    expect(LIBRARY.page(["pop", "pop rock"])?.albumIds).toEqual(["al-6"]);
    expect(LIBRARY.page(["rock", "pop rock"])?.albumIds).toEqual(["al-6"]);
  });

  // @req PAR-LIB-07[parrot,parrot-web-player]
  it("Other's page holds the genres the catalog does not know, kept as written", () => {
    view([PARROT_GENRE_OTHER]);
    expect(screen.getByTestId("genre-title").textContent).toBe("Other");
    const chips = screen.getAllByTestId("genre-chip").map((chip) => chip.textContent);
    log(`Other chips: ${JSON.stringify(chips)}`);
    expect(chips).toEqual(["AC/DC tribute"]);
  });
});
