// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParrotSearchPalette } from "../src/parrot/search-palette";

const log = (msg: string) => console.info(`[parrot-search-palette.test] ${msg}`);
Element.prototype.scrollIntoView = () => undefined;

const artists = [
  { id: "ar-lp", name: "Linnet Park" },
  { id: "ar-cp", name: "Cloudline" },
];
const albums = [
  { id: "al-ht", title: "Hollow Signal", artistName: "Linnet Park" },
  { id: "al-pa", title: "Parasails", artistName: "Cloudline" },
];
const songs = () => [
  { id: "s-saffron", title: "Saffron", artistName: "Cloudline", albumId: "al-pa", albumTitle: "Parasails" },
  { id: "s-crawl", title: "Cresting", artistName: "Linnet Park", albumId: "al-ht", albumTitle: "Hollow Signal" },
];
const playlists = [
  { id: "pl-liked", name: "Liked songs" },
  { id: "pl-road", name: "Road trip" },
];
const rows = () => screen.queryAllByTestId("search-palette-result").map((r) => r.textContent ?? "");

/**
 * @level component
 * @why Chris (2026-11-09 hand-try) asked for Parrot to get the same Alfred-style palette as Badger: Enter on an artist
 *   opens the artist, on an album the album, and a song opens its album (Parrot has no page for one song).
 */
describe("ParrotSearchPalette (UX-SEARCH-01)", () => {
  afterEach(cleanup);

  // @req UX-SEARCH-01[parrot,parrot-web-player]
  it("finds Linnet Park from 'linnt park' and Enter opens the artist", () => {
    const onOpenArtist = vi.fn();
    const onOpenAlbum = vi.fn();
    render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} language="en" onOpenArtist={onOpenArtist} onOpenAlbum={onOpenAlbum} onOpenPlaylist={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "linnt park" } });
    log(`rows: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Linnet Park");
    fireEvent.keyDown(screen.getByTestId("search-palette-input"), { key: "Enter" });
    log(`artist calls ${JSON.stringify(onOpenArtist.mock.calls)}`);
    expect(onOpenArtist).toHaveBeenCalledWith("ar-lp");
    expect(onOpenAlbum).not.toHaveBeenCalled();
  });

  // @req UX-SEARCH-01[parrot,parrot-web-player]
  it("a song opens its album, in the app's language", () => {
    const onOpenAlbum = vi.fn();
    render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} language="fr" onOpenArtist={vi.fn()} onOpenAlbum={onOpenAlbum} onOpenPlaylist={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "safron" } });
    log(`rows: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Saffron");
    fireEvent.keyDown(screen.getByTestId("search-palette-input"), { key: "Enter" });
    log(`album calls ${JSON.stringify(onOpenAlbum.mock.calls)}`);
    expect(onOpenAlbum).toHaveBeenCalledWith("al-pa");
  });

  // @req UX-SEARCH-01[parrot,parrot-web-player]
  it("finds a playlist by name and Enter opens it (the library lost its own search box, Chris 2026-11-20)", () => {
    const onOpenPlaylist = vi.fn();
    const onOpenAlbum = vi.fn();
    render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} language="en" onOpenArtist={vi.fn()} onOpenAlbum={onOpenAlbum} onOpenPlaylist={onOpenPlaylist} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "road tri" } });
    log(`rows: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Road trip");
    expect(rows()[0]).toContain("Playlist");
    fireEvent.keyDown(screen.getByTestId("search-palette-input"), { key: "Enter" });
    log(`playlist calls ${JSON.stringify(onOpenPlaylist.mock.calls)}`);
    expect(onOpenPlaylist).toHaveBeenCalledWith("pl-road");
    expect(onOpenAlbum).not.toHaveBeenCalled();
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("finds a playlist tag by name, shows it as a Tag with its playlist count, and Enter opens the tag's playlists", () => {
    const onOpenTag = vi.fn();
    const onOpenPlaylist = vi.fn();
    const tags = [
      { id: "tag-lindy", name: "Lindy hop", detail: "2 playlists" },
      { id: "tag-gym", name: "Gym", detail: "1 playlist" },
    ];
    render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} tags={tags} language="en" onOpenArtist={vi.fn()} onOpenAlbum={vi.fn()} onOpenPlaylist={onOpenPlaylist} onOpenTag={onOpenTag} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "lindy" } });
    log(`rows: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Lindy hop");
    expect(rows()[0]).toContain("Tag");
    expect(rows()[0]).toContain("2 playlists");
    fireEvent.keyDown(screen.getByTestId("search-palette-input"), { key: "Enter" });
    log(`tag calls ${JSON.stringify(onOpenTag.mock.calls)}`);
    expect(onOpenTag).toHaveBeenCalledWith("tag-lindy");
    expect(onOpenPlaylist).not.toHaveBeenCalled();
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("lists no tags when the app cannot open them, and shows the tag kind in the app's language", () => {
    const tags = [{ id: "tag-gym", name: "Gym" }];
    const { unmount } = render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} tags={tags} language="en" onOpenArtist={vi.fn()} onOpenAlbum={vi.fn()} onOpenPlaylist={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "gym" } });
    log(`rows without onOpenTag: ${JSON.stringify(rows())}`);
    expect(rows().some((row) => row.includes("Gym"))).toBe(false);
    unmount();
    render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} tags={tags} language="es" onOpenArtist={vi.fn()} onOpenAlbum={vi.fn()} onOpenPlaylist={vi.fn()} onOpenTag={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "gym" } });
    log(`rows in Spanish: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Etiqueta");
  });

  // @req PAR-LIB-07[parrot,parrot-web-player]
  it("finds a genre by name with its path under it, as a Genre, and Enter opens its page", () => {
    const onOpenGenre = vi.fn();
    const genres = [
      { id: "drum and bass", name: "Drum and bass", detail: "Electronic › Breakbeat" },
      { id: "rock", name: "Rock", detail: "3 albums" },
    ];
    render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} genres={genres} language="en" onOpenArtist={vi.fn()} onOpenAlbum={vi.fn()} onOpenPlaylist={vi.fn()} onOpenGenre={onOpenGenre} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "drum bass" } });
    log(`rows: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Drum and bass");
    expect(rows()[0]).toContain("Genre");
    expect(rows()[0]).toContain("Electronic › Breakbeat");
    fireEvent.keyDown(screen.getByTestId("search-palette-input"), { key: "Enter" });
    log(`genre calls ${JSON.stringify(onOpenGenre.mock.calls)}`);
    expect(onOpenGenre).toHaveBeenCalledWith("drum and bass");
  });

  // @req PAR-LIB-07[parrot,parrot-web-player]
  it("lists no genres when the app cannot open them, and names the kind in the app's language", () => {
    const genres = [{ id: "rock", name: "Rock" }];
    const { unmount } = render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} genres={genres} language="en" onOpenArtist={vi.fn()} onOpenAlbum={vi.fn()} onOpenPlaylist={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "rock" } });
    log(`rows without onOpenGenre: ${JSON.stringify(rows())}`);
    expect(rows().some((row) => row.includes("Rock"))).toBe(false);
    unmount();
    render(<ParrotSearchPalette open onOpenChange={() => undefined} artists={artists} albums={albums} songs={songs} playlists={playlists} genres={genres} language="es" onOpenArtist={vi.fn()} onOpenAlbum={vi.fn()} onOpenPlaylist={vi.fn()} onOpenGenre={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-palette-input"), { target: { value: "rock" } });
    log(`rows in Spanish: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Género");
  });
});
