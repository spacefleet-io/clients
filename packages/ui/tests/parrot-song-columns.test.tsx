// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-SONG-COLUMNS-001
 * @level component
 * @why Chris (2026-11-30) wants the Songs list to sort by a click on a column's name (ascending, descending, then the
 *   tab's default order) with an arrow on the column in use, the Sort panel marking the same order (one extra marked
 *   line for an order it has no name for), a ⚙ column chooser at the header row's end whose pick is remembered, a
 *   from–to range filter for every number field, a Filter panel that opens hiding no song, and panels that never grow
 *   past the window: their body scrolls while the title and buttons stay in view.
 * @covers packages/ui/src/parrot/library.tsx
 * @covers packages/ui/src/parrot/library-toolbar.tsx
 * @covers packages/ui/src/library-row.tsx
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PARROT_LIBRARY_PREFS_STORAGE_KEY, parseHistory, type ParrotLibraryTab } from "@space/parrot-core";
import { SHELL_EN, type ParrotShellKey } from "@space/parrot-core/shell-strings";
import { ParrotSongList } from "../src/parrot/library";
import { ParrotLibraryToolbar, parrotLibraryToolbarLabels, parrotSongColumnsControl, useParrotLibraryShown } from "../src/parrot/library-toolbar";

const log = (msg: string, payload?: unknown) => console.info(`[UI-PARROT-SONG-COLUMNS-001] ${msg}`, payload === undefined ? "" : JSON.stringify(payload));

const song = (id: string, title: string, artistName: string, albumTitle: string, year: number | null, seconds: number) => ({
  id,
  albumId: `al-${id}`,
  title,
  artistName,
  artistId: `ar-${artistName}`,
  albumTitle,
  durationMs: seconds * 1000,
  year,
  genre: null,
  lossless: false,
  hasLyrics: false,
});
// Bloom: no year (sorts last both ways; a year range leaves it out).
const songs = [
  song("s-1", "Harbour", "Juniper Skies", "Anchor", 1998, 245),
  song("s-2", "Gale", "Juniper Skies", "Weather", 2004, 181),
  song("s-3", "Atlas", "Copper Fern", "Maps", 2012, 312),
  song("s-4", "Bloom", "Copper Fern", "Seeds", null, 128),
];
const history = parseHistory(null);
const t = (key: ParrotShellKey, vars?: Record<string, string | number>) => SHELL_EN[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));
const labels = parrotLibraryToolbarLabels(t);
const songLabels = { song: "Song", artist: "Artist", album: "Album", time: "Time", unknownArtist: "?", play: (title: string) => `Play ${title}`, pause: (title: string) => `Pause ${title}` };

/** The Library page as the desktop and the web player draw its Songs tab: the row, then the list with its columns. */
function Page() {
  const [tab, setTab] = useState<ParrotLibraryTab>("songs");
  const shown = useParrotLibraryShown({ tab, albums: [], artists: [], songs, history, likedSongIds: new Set() });
  return (
    <>
      <ParrotLibraryToolbar
        tab={tab}
        onTab={setTab}
        counts={[{ n: shown.shownCount, text: `${shown.shownCount} shown` }]}
        language="en"
        prefs={shown.prefs}
        onPrefs={shown.setPrefs}
        genres={shown.genres}
        decades={shown.decades}
        rangeBounds={shown.rangeBounds}
        labels={labels}
        pinTop={64}
      />
      {tab === "songs" && (
        <ParrotSongList
          tracks={shown.shownSongs}
          playingId={undefined}
          playing={false}
          showAlbum
          labels={songLabels}
          onPlay={() => undefined}
          onToggle={() => undefined}
          columns={parrotSongColumnsControl(shown.prefs, shown.setPrefs, labels)}
        />
      )}
    </>
  );
}

const titles = () => screen.queryAllByTestId("library-track").map((row) => row.querySelector("span.font-medium")?.textContent);
const press = (testId: string) => act(() => fireEvent.click(screen.getByTestId(testId)));
const header = () =>
  within(screen.getByTestId("song-list-header"))
    .queryAllByTestId(/^song-sort-/)
    .filter((el) => el.tagName === "BUTTON")
    .map((el) => `${el.textContent}${el.getAttribute("data-sort") === "none" ? "" : `:${el.getAttribute("data-sort")}`}`);
const arrows = () => screen.queryAllByTestId("song-sort-arrow").length;
/** The Sort panel's lines, the marked one starred; Done closes it again. */
const sortPanel = () => {
  press("library-sort-button");
  const modal = screen.getByTestId("library-sort-modal");
  const lines = within(modal)
    .getAllByRole("button")
    .filter((el) => el.hasAttribute("aria-pressed"))
    .map((el) => `${el.getAttribute("aria-pressed") === "true" ? "*" : ""}${el.textContent}`);
  press("library-sort-done");
  return lines;
};
const stored = () => JSON.parse(localStorage.getItem(PARROT_LIBRARY_PREFS_STORAGE_KEY) ?? "{}").songs;
const type = (testId: string, value: string) => act(() => fireEvent.change(screen.getByTestId(testId), { target: { value } }));

describe("Songs list columns, sorting and ranges (PAR-LIB-08)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("keeps today's columns by default: Title, Artist, Album, Length, with the ⚙ chooser at the header row's end", () => {
    render(<Page />);
    log("phase: first draw", { header: header(), titles: titles() });
    expect(header()).toEqual(["Song", "Artist", "Album", "Time"]);
    expect(arrows()).toBe(0);
    expect(screen.queryAllByTestId("song-year")).toHaveLength(0);
    expect(screen.getAllByTestId("song-duration").map((cell) => cell.textContent)).toEqual(["5:12", "2:08", "3:01", "4:05"]);
    const head = screen.getByTestId("song-list-header");
    expect(head.lastElementChild?.contains(screen.getByTestId("song-columns-button"))).toBe(true);
    expect(screen.getByTestId("song-columns-button").getAttribute("aria-label")).toBe("Choose columns");
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("shows and hides columns from the ⚙ panel at once, keeps Title always on, and remembers the pick", () => {
    const { unmount } = render(<Page />);
    press("song-columns-button");
    const modal = screen.getByTestId("library-columns-modal");
    const boxes = ["title", "artist", "album", "year", "duration"].map((column) => within(modal).getByTestId(`library-column-${column}`) as HTMLInputElement);
    log("phase: chooser open", boxes.map((box) => ({ id: box.dataset.testid, checked: box.checked, disabled: box.disabled })));
    expect(boxes.map((box) => box.checked)).toEqual([true, true, true, false, true]);
    expect(boxes[0]!.disabled).toBe(true);

    act(() => fireEvent.click(boxes[3]!));
    act(() => fireEvent.click(boxes[4]!));
    log("phase: year on, length off", { header: header(), stored: stored() });
    expect(header()).toEqual(["Song", "Artist", "Album", "Year"]);
    expect(screen.getAllByTestId("song-year").map((cell) => cell.textContent)).toEqual(["2012", "", "2004", "1998"]);
    expect(screen.queryAllByTestId("song-duration")).toHaveLength(0);
    expect(stored().columns).toEqual(["artist", "album", "year"]);
    press("library-columns-done");
    expect(screen.queryByTestId("library-columns-modal")).toBeNull();

    // Remembered like the row's picks: a new page draws the same columns.
    unmount();
    render(<Page />);
    log("phase: drawn again", { header: header() });
    expect(header()).toEqual(["Song", "Artist", "Album", "Year"]);
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("cycles a column's sort on three clicks (ascending, descending, the default order), with its arrow, and the Sort panel marks the same order", () => {
    render(<Page />);
    press("song-columns-button");
    act(() => fireEvent.click(screen.getByTestId("library-column-year")));
    press("library-columns-done");
    expect(titles()).toEqual(["Atlas", "Bloom", "Gale", "Harbour"]);
    expect(sortPanel()).toEqual(["*Title (A–Z)", "Artist (A–Z)", "Album (A–Z)", "Release year (newest first)", "Longest first"]);

    press("song-sort-year");
    log("phase: one click", { header: header(), titles: titles(), stored: stored() });
    expect(header()).toEqual(["Song", "Artist", "Album", "Year:asc", "Time"]);
    expect(arrows()).toBe(1);
    expect(screen.getByTestId("song-sort-year").getAttribute("aria-label")).toBe("Year, sorted ascending");
    expect(titles()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]); // oldest first, no year last
    // No named order for it: one extra marked line naming it.
    const ascending = sortPanel();
    log("phase: Sort panel after one click", ascending);
    expect(ascending).toEqual(["Title (A–Z)", "Artist (A–Z)", "Album (A–Z)", "Release year (newest first)", "Longest first", "*Release year (oldest first)"]);

    press("song-sort-year");
    log("phase: two clicks", { header: header(), titles: titles() });
    expect(header()).toEqual(["Song", "Artist", "Album", "Year:desc", "Time"]);
    expect(screen.getByTestId("song-sort-year").getAttribute("aria-label")).toBe("Year, sorted descending");
    expect(titles()).toEqual(["Atlas", "Gale", "Harbour", "Bloom"]); // newest first, no year still last
    // Newest first is the panel's named "Release year (newest first)": that line is marked, no extra line.
    expect(sortPanel()).toEqual(["Title (A–Z)", "Artist (A–Z)", "Album (A–Z)", "*Release year (newest first)", "Longest first"]);

    press("song-sort-year");
    log("phase: three clicks", { header: header(), titles: titles(), stored: stored() });
    expect(header()).toEqual(["Song", "Artist", "Album", "Year", "Time"]);
    expect(arrows()).toBe(0);
    expect(titles()).toEqual(["Atlas", "Bloom", "Gale", "Harbour"]);
    expect(sortPanel()).toEqual(["*Title (A–Z)", "Artist (A–Z)", "Album (A–Z)", "Release year (newest first)", "Longest first"]);
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("names Title Z–A in the Sort panel as the extra line, and a named sort picked there replaces it", () => {
    render(<Page />);
    press("song-sort-title");
    expect(header()[0]).toBe("Song:asc");
    expect(sortPanel()).toEqual(["*Title (A–Z)", "Artist (A–Z)", "Album (A–Z)", "Release year (newest first)", "Longest first"]);
    press("song-sort-title");
    log("phase: title descending", { titles: titles() });
    expect(titles()).toEqual(["Harbour", "Gale", "Bloom", "Atlas"]);
    expect(sortPanel()).toEqual(["Title (A–Z)", "Artist (A–Z)", "Album (A–Z)", "Release year (newest first)", "Longest first", "*Title (Z–A)"]);

    press("library-sort-button");
    act(() => fireEvent.click(within(screen.getByTestId("library-sort-modal")).getByRole("button", { name: "Longest first" })));
    press("library-sort-done");
    log("phase: named sort picked", { header: header(), titles: titles(), stored: stored() });
    expect(stored().order).toBeUndefined();
    expect(header()).toEqual(["Song", "Artist", "Album", "Time:desc"]);
    expect(titles()).toEqual(["Atlas", "Harbour", "Gale", "Bloom"]);
    expect(sortPanel()).toEqual(["Title (A–Z)", "Artist (A–Z)", "Album (A–Z)", "Release year (newest first)", "*Longest first"]);
    // A click on the arrow's column carries on from the named sort: descending goes back to the default order.
    press("song-sort-duration");
    expect(header()).toEqual(["Song", "Artist", "Album", "Time"]);
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("opens the Filter panel hiding no song: nothing ticked, every range empty, and Apply as it opens keeps every song", () => {
    render(<Page />);
    press("library-filter-button");
    const modal = screen.getByTestId("library-filter-modal");
    const pressed = within(modal)
      .queryAllByRole("button")
      .filter((el) => el.getAttribute("aria-pressed") === "true");
    const ticked = within(modal)
      .queryAllByRole("checkbox")
      .filter((el) => (el as HTMLInputElement).checked);
    const ranges = within(modal).queryAllByTestId(/^library-range-/) as HTMLInputElement[];
    log("phase: Filter as it opens", { pressed: pressed.length, ticked: ticked.length, ranges: ranges.map((input) => [input.dataset.testid, input.value, input.placeholder]) });
    expect(pressed).toHaveLength(0);
    expect(ticked).toHaveLength(0);
    expect(ranges.map((input) => input.value)).toEqual(["", "", "", ""]);
    expect(ranges.map((input) => input.placeholder)).toEqual(["1998", "2012", "2:08", "5:12"]);
    press("library-filter-apply");
    expect(titles()).toHaveLength(songs.length);
    expect(screen.queryByTestId("library-filter-clear")).toBeNull();
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("narrows year and length to ranges: ends included, one end open, reversed ends swapped, songs with no value left out", () => {
    render(<Page />);
    press("library-filter-button");
    expect(within(screen.getByTestId("library-filter-range-year")).getByText("Release year")).toBeTruthy();
    expect(within(screen.getByTestId("library-filter-range-duration")).getByText("Length")).toBeTruthy();
    type("library-range-year-min", "2004");
    type("library-range-year-max", "2012");
    press("library-filter-apply");
    log("phase: year 2004–2012", { titles: titles(), stored: stored() });
    expect(titles()).toEqual(["Atlas", "Gale"]);
    expect(stored().filters.ranges).toEqual({ year: { min: 2004, max: 2012 } });

    // Reopened, the boxes show the range on; reversed ends swap; one end open.
    press("library-filter-button");
    expect((screen.getByTestId("library-range-year-min") as HTMLInputElement).value).toBe("2004");
    type("library-range-year-min", "2005");
    type("library-range-year-max", "1990");
    type("library-range-duration-min", "3:00");
    press("library-filter-apply");
    log("phase: year 1990–2005 swapped, length from 3:00", { titles: titles(), stored: stored() });
    expect(stored().filters.ranges).toEqual({ year: { min: 1990, max: 2005 }, duration: { min: 180 } });
    expect(titles()).toEqual(["Gale", "Harbour"]);

    // Something that is not a value marks its box and holds Apply back.
    press("library-filter-button");
    type("library-range-duration-max", "soon");
    const box = screen.getByTestId("library-range-duration-max");
    log("phase: invalid end", { invalid: box.getAttribute("aria-invalid"), applyDisabled: (screen.getByTestId("library-filter-apply") as HTMLButtonElement).disabled });
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect((screen.getByTestId("library-filter-apply") as HTMLButtonElement).disabled).toBe(true);

    // Reset empties every box; Apply then shows every song.
    press("library-filter-reset");
    expect((within(screen.getByTestId("library-filter-modal")).queryAllByTestId(/^library-range-/) as HTMLInputElement[]).map((input) => input.value)).toEqual(["", "", "", ""]);
    press("library-filter-apply");
    log("phase: reset", { titles: titles(), stored: stored() });
    expect(titles()).toHaveLength(songs.length);
    expect(stored().filters.ranges).toBeUndefined();
  });

  // @req PAR-LIB-08[parrot,parrot-web-player]
  it("caps panels at the window's height: the body scrolls while the title and the buttons stay outside it", () => {
    render(<Page />);
    for (const [button, modalId, buttonId] of [
      ["library-filter-button", "library-filter-modal", "library-filter-apply"],
      ["library-sort-button", "library-sort-modal", "library-sort-done"],
      ["song-columns-button", "library-columns-modal", "library-columns-done"],
    ] as const) {
      press(button);
      const modal = screen.getByTestId(modalId);
      const body = screen.getByTestId(`${modalId}-body`);
      const title = within(modal).getByRole("heading");
      log("phase: panel layout", { modalId, modal: modal.className, body: body.className });
      expect(modal.className).toContain("max-h-[calc(100dvh-2rem)]");
      expect(modal.className).toContain("flex-col");
      expect(body.className).toContain("overflow-y-auto");
      expect(body.className).toContain("min-h-0");
      expect(body.contains(title)).toBe(false);
      expect(body.contains(screen.getByTestId(buttonId))).toBe(false);
      act(() => fireEvent.keyDown(modal, { key: "Escape" }));
    }
  });
});
