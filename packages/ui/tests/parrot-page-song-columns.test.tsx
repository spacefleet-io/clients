// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-PAGE-SONG-COLUMNS-001
 * @level component
 * @why Chris (2026-12-01): "it shouldn't be just in that board, if I open an album's details the song list should
 *   work the same". An album's, a playlist's and a genre's song list get the Songs list's ⚙ chooser (Year, BPM, his
 *   own fields) and header sorts whose third click goes back to the page's own order (track order on an album); each
 *   kind of page remembers one column choice, shared by all its pages.
 * @covers packages/ui/src/parrot/page-song-columns.tsx
 * @covers packages/ui/src/parrot/library.tsx
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PARROT_PAGE_SONG_COLUMNS_STORAGE_KEY,
  sortParrotPageSongs,
  type ParrotPageSongList,
  type ParrotSongFieldDef,
  type ParrotSongFieldStored,
} from "@space/parrot-core";
import { SHELL_EN, type ParrotShellKey } from "@space/parrot-core/shell-strings";
import { ParrotSongList } from "../src/parrot/library";
import { parrotLibraryToolbarLabels } from "../src/parrot/library-toolbar";
import { useParrotPageSongLists } from "../src/parrot/page-song-columns";

const log = (msg: string, payload?: unknown) => console.info(`[UI-PARROT-PAGE-SONG-COLUMNS-001] ${msg}`, payload === undefined ? "" : JSON.stringify(payload));

const defs: ParrotSongFieldDef[] = [{ id: "energy", name: "Energy", kind: "number", choices: [], position: 0 }];
const song = (id: string, title: string, albumId: string, year: number | null, bpm: number | null, fields: Record<string, ParrotSongFieldStored>) => ({
  id,
  albumId,
  title,
  artistName: "Léa Morel",
  artistId: "ar-1",
  albumTitle: albumId === "al-1" ? "Night Ferry" : "Tide",
  durationMs: 200_000,
  year,
  genre: null,
  lossless: false,
  hasLyrics: false,
  bpm,
  fields,
});
// Track order on the album: Harbour, Gale, Atlas, Bloom. Gale was never measured: "—", last both ways.
const ferry = [
  song("s-1", "Harbour", "al-1", 2019, 128, { energy: 8 }),
  song("s-2", "Gale", "al-1", null, null, {}),
  song("s-3", "Atlas", "al-1", 2019, 92, { energy: 4 }),
  song("s-4", "Bloom", "al-1", 2019, 174, {}),
];
const tide = [song("s-5", "Shore", "al-2", 2021, 100, {}), song("s-6", "Reef", "al-2", 2021, 80, {})];
const t = (key: ParrotShellKey, vars?: Record<string, string | number>) => SHELL_EN[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));
const labels = parrotLibraryToolbarLabels(t);
const songLabels = { song: "Song", artist: "Artist", album: "Album", time: "Time", unknownArtist: "?", play: (title: string) => `Play ${title}`, pause: (title: string) => `Pause ${title}`, missing: "Missing" };

/** A page as the desktop and the web player draw it: the kind of page, the page's key and its songs in its own order. */
function Page({ list, pageKey, songs }: { list: ParrotPageSongList; pageKey: string; songs: typeof ferry }) {
  const page = useParrotPageSongLists(labels, defs)(list, pageKey);
  const shown = sortParrotPageSongs(songs, page.order);
  return (
    <ParrotSongList
      tracks={shown}
      playingId={undefined}
      playing={false}
      showAlbum={list !== "album"}
      labels={songLabels}
      onPlay={() => undefined}
      onToggle={() => undefined}
      columns={page.columns}
    />
  );
}

const titles = () => screen.queryAllByTestId("library-track").map((row) => row.querySelector("span.font-medium")?.textContent);
const cells = (testId: string) => screen.queryAllByTestId(testId).map((cell) => cell.textContent);
const press = (testId: string) => act(() => fireEvent.click(screen.getByTestId(testId)));
const header = () =>
  within(screen.getByTestId("song-list-header"))
    .queryAllByTestId(/^song-sort-/)
    .filter((el) => el.tagName === "BUTTON")
    .map((el) => `${el.textContent}${el.getAttribute("data-sort") === "none" ? "" : `:${el.getAttribute("data-sort")}`}`);
const showColumns = (...columns: string[]) => {
  press("song-columns-button");
  for (const column of columns) act(() => fireEvent.click(within(screen.getByTestId("library-columns-modal")).getByTestId(`library-column-${column}`)));
  press("library-columns-done");
};
const stored = () => JSON.parse(localStorage.getItem(PARROT_PAGE_SONG_COLUMNS_STORAGE_KEY) ?? "{}");

describe("Page song lists' columns and sorts (PAR-LIB-08)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("offers the ⚙ chooser on an album with Year, BPM and the user's fields, without the album column by default", () => {
    render(<Page list="album" pageKey="album:al-1" songs={ferry} />);
    log("first draw", { header: header(), titles: titles() });
    expect(header()).toEqual(["Song", "Artist", "Time"]);
    expect(titles()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);
    press("song-columns-button");
    const offered = within(screen.getByTestId("library-columns-modal"))
      .queryAllByTestId(/^library-column-/)
      .map((el) => el.getAttribute("data-testid"));
    expect(offered).toEqual(expect.arrayContaining(["library-column-year", "library-column-bpm", "library-column-f:energy"]));
    press("library-columns-done");
    expect(screen.queryByTestId("library-filter-button")).toBeNull();
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("sorts an album by BPM ascending, descending, then back to track order, the empty value last both ways", () => {
    render(<Page list="album" pageKey="album:al-1" songs={ferry} />);
    showColumns("bpm", "year");
    log("columns shown", { header: header(), bpm: cells("song-bpm"), year: cells("song-year") });
    expect(header()).toEqual(["Song", "Artist", "Year", "Time", "BPM"]);
    expect(cells("song-bpm")).toEqual(["128", "—", "92", "174"]);
    expect(cells("song-year")).toEqual(["2019", "", "2019", "2019"]);

    press("song-sort-bpm");
    log("bpm asc", { titles: titles(), header: header() });
    expect(titles()).toEqual(["Atlas", "Harbour", "Bloom", "Gale"]);
    expect(screen.getByTestId("song-sort-bpm").getAttribute("data-sort")).toBe("asc");
    press("song-sort-bpm");
    log("bpm desc", titles());
    expect(titles()).toEqual(["Bloom", "Harbour", "Atlas", "Gale"]);
    expect(screen.getByTestId("song-sort-bpm").getAttribute("data-sort")).toBe("desc");
    press("song-sort-bpm");
    log("third click", titles());
    expect(titles()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);
    expect(screen.getByTestId("song-sort-bpm").getAttribute("data-sort")).toBe("none");
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("keeps one column choice for all albums, apart from playlists' and genres', and remembers it", () => {
    const first = render(<Page list="album" pageKey="album:al-1" songs={ferry} />);
    showColumns("bpm", "year");
    log("stored", stored());
    expect(stored().album).toEqual(["artist", "year", "duration", "bpm"]);
    first.unmount();

    // Another album, drawn afresh as after a restart: the same columns.
    render(<Page list="album" pageKey="album:al-2" songs={tide} />);
    expect(screen.queryAllByTestId("song-bpm")).toHaveLength(2);
    expect(screen.queryAllByTestId("song-year")).toHaveLength(2);
    cleanup();

    // A playlist keeps its own choice: the Songs list's defaults until picked.
    render(<Page list="playlist" pageKey="playlist:p-1" songs={ferry} />);
    expect(header()).toEqual(["Song", "Artist", "Album", "Time"]);
    expect(screen.queryAllByTestId("song-bpm")).toHaveLength(0);
    showColumns("f:energy");
    expect(cells("song-field-energy")).toEqual(["8", "", "4", ""]);
    expect(stored()).toEqual({ album: ["artist", "year", "duration", "bpm"], playlist: ["artist", "album", "duration", "f:energy"] });
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("forgets a page's order when another page opens: it opens in its own order", () => {
    const view = render(<Page list="album" pageKey="album:al-1" songs={ferry} />);
    showColumns("bpm");
    press("song-sort-bpm");
    expect(titles()).toEqual(["Atlas", "Harbour", "Bloom", "Gale"]);
    view.rerender(<Page list="album" pageKey="album:al-2" songs={tide} />);
    log("other album", titles());
    expect(titles()).toEqual(["Shore", "Reef"]);
    expect(screen.getByTestId("song-sort-bpm").getAttribute("data-sort")).toBe("none");
    view.rerender(<Page list="album" pageKey="album:al-1" songs={ferry} />);
    expect(titles()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);
  });
});
