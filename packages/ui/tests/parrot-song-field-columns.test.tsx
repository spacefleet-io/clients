// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-SONG-FIELD-COLUMNS-001
 * @level component
 * @why Chris (2026-12-01) wants the user's own song fields (PAR-FIELD-01) and the measured BPM (PAR-FIELD-02) to work
 *   in the Songs list exactly like the built-in columns: each is offered in the ⚙ chooser, shows its values, sorts
 *   from its header with unset songs last, and filters by range (numbers, dates, BPM), by picks (a choice) or by
 *   "Only yes" (yes/no). A song with no BPM shows "—", sorts last and is left out of a BPM range.
 * @covers packages/ui/src/parrot/library.tsx
 * @covers packages/ui/src/parrot/library-toolbar.tsx
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parrotDayOf, parseHistory, PARROT_LIBRARY_PREFS_STORAGE_KEY, type ParrotLibraryTab, type ParrotSongFieldDef, type ParrotSongFieldStored } from "@space/parrot-core";
import { SHELL_EN, type ParrotShellKey } from "@space/parrot-core/shell-strings";
import { ParrotSongList } from "../src/parrot/library";
import { ParrotLibraryToolbar, parrotLibraryToolbarLabels, parrotSongColumnsControl, useParrotLibraryShown } from "../src/parrot/library-toolbar";

const log = (msg: string, payload?: unknown) => console.info(`[UI-PARROT-SONG-FIELD-COLUMNS-001] ${msg}`, payload === undefined ? "" : JSON.stringify(payload));

const defs: ParrotSongFieldDef[] = [
  { id: "energy", name: "Energy", kind: "number", choices: [], position: 0 },
  { id: "mood", name: "Mood", kind: "choice", choices: ["Calm", "Bright", "Dark"], position: 1 },
  { id: "dj", name: "DJ set", kind: "yesno", choices: [], position: 2 },
  { id: "bought", name: "Bought", kind: "date", choices: [], position: 3 },
  { id: "memo", name: "Memo", kind: "note", choices: [], position: 4 },
];
const song = (id: string, title: string, bpm: number | null, fields: Record<string, ParrotSongFieldStored>) => ({
  id,
  albumId: `al-${id}`,
  title,
  artistName: "Juniper Skies",
  artistId: "ar-1",
  albumTitle: "Anchor",
  durationMs: 200_000,
  year: 2000,
  genre: null,
  lossless: false,
  hasLyrics: false,
  bpm,
  fields,
});
// Gale was never measured (no BPM) and has no values: it shows "—", sorts last and drops out of every filter.
const songs = [
  song("s-1", "Harbour", 128.4, { energy: 8, mood: ["Calm"], dj: true, bought: parrotDayOf("2026-03-12")!, memo: "Live take" }),
  song("s-2", "Gale", null, {}),
  song("s-3", "Atlas", 92, { energy: 4.5, mood: ["Bright", "Dark"], dj: false, bought: parrotDayOf("2025-01-02")! }),
  song("s-4", "Bloom", 174, { energy: 10, mood: ["Dark"] }),
];
const history = parseHistory(null);
const t = (key: ParrotShellKey, vars?: Record<string, string | number>) => SHELL_EN[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));
const labels = parrotLibraryToolbarLabels(t);
const songLabels = { song: "Song", artist: "Artist", album: "Album", time: "Time", unknownArtist: "?", play: (title: string) => `Play ${title}`, pause: (title: string) => `Pause ${title}` };

function Page() {
  const [tab, setTab] = useState<ParrotLibraryTab>("songs");
  const shown = useParrotLibraryShown({ tab, albums: [], artists: [], songs, history, likedSongIds: new Set(), songFields: defs });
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
        songFields={shown.songFields}
        labels={labels}
        pinTop={64}
      />
      <ParrotSongList
        tracks={shown.shownSongs}
        playingId={undefined}
        playing={false}
        showAlbum
        labels={songLabels}
        onPlay={() => undefined}
        onToggle={() => undefined}
        columns={parrotSongColumnsControl(shown.prefs, shown.setPrefs, labels, shown.songFields)}
      />
    </>
  );
}

const titles = () => screen.queryAllByTestId("library-track").map((row) => row.querySelector("span.font-medium")?.textContent);
const press = (testId: string) => act(() => fireEvent.click(screen.getByTestId(testId)));
const type = (testId: string, value: string) => act(() => fireEvent.change(screen.getByTestId(testId), { target: { value } }));
const cells = (testId: string) => screen.getAllByTestId(testId).map((cell) => cell.textContent);
const showColumns = (...columns: string[]) => {
  press("song-columns-button");
  const modal = screen.getByTestId("library-columns-modal");
  for (const column of columns) act(() => fireEvent.click(within(modal).getByTestId(`library-column-${column}`)));
  press("library-columns-done");
};
const headerButton = (field: string) => screen.getByTestId(`song-sort-${field}`);

describe("the user's fields and BPM in the Songs list (PAR-FIELD-01, PAR-FIELD-02)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  // @req PAR-FIELD-01[parrot,parrot-web-player]
  // @req PAR-FIELD-02[parrot,parrot-web-player]
  it("offers BPM and every field in the ⚙ chooser and shows their values, with — for a song not measured", () => {
    render(<Page />);
    press("song-columns-button");
    const modal = screen.getByTestId("library-columns-modal");
    const offered = within(modal)
      .getAllByRole("checkbox")
      .map((box) => box.getAttribute("data-testid"));
    log("chooser", offered);
    expect(offered).toEqual(["library-column-title", "library-column-artist", "library-column-album", "library-column-year", "library-column-duration", "library-column-bpm", "library-column-f:energy", "library-column-f:mood", "library-column-f:dj", "library-column-f:bought", "library-column-f:memo"]);
    expect(within(modal).getByText("BPM")).toBeTruthy();
    expect(within(modal).getByText("Energy")).toBeTruthy();
    press("library-columns-done");
    showColumns("bpm", "f:energy", "f:mood", "f:dj", "f:bought", "f:memo");
    log("rows", { titles: titles(), bpm: cells("song-bpm") });
    expect(titles()).toEqual(["Atlas", "Bloom", "Gale", "Harbour"]);
    expect(cells("song-bpm")).toEqual(["92", "174", "—", "128"]);
    expect(cells("song-field-energy")).toEqual(["4.5", "10", "", "8"]);
    expect(cells("song-field-mood")).toEqual(["Bright, Dark", "Dark", "", "Calm"]);
    expect(cells("song-field-dj")).toEqual(["No", "", "", "Yes"]);
    expect(cells("song-field-bought")).toEqual(["2025-01-02", "", "", "2026-03-12"]);
    expect(cells("song-field-memo")).toEqual(["", "", "", "Live take"]);
    const stored = JSON.parse(localStorage.getItem(PARROT_LIBRARY_PREFS_STORAGE_KEY) ?? "{}").songs;
    expect(stored.columns).toEqual(["artist", "album", "duration", "bpm", "f:energy", "f:mood", "f:dj", "f:bought", "f:memo"]);
  });

  // @req PAR-FIELD-01[parrot,parrot-web-player]
  // @req PAR-FIELD-02[parrot,parrot-web-player]
  it("sorts by BPM and by a number field from the header, with the unmeasured or unset song last both ways", () => {
    render(<Page />);
    showColumns("bpm", "f:energy");
    act(() => fireEvent.click(headerButton("bpm")));
    log("bpm asc", titles());
    expect(titles()).toEqual(["Atlas", "Harbour", "Bloom", "Gale"]);
    act(() => fireEvent.click(headerButton("bpm")));
    log("bpm desc", titles());
    expect(titles()).toEqual(["Bloom", "Harbour", "Atlas", "Gale"]);
    press("library-sort-button");
    expect(screen.getByTestId("library-sort-column").textContent).toBe("BPM (highest first)");
    press("library-sort-done");
    act(() => fireEvent.click(headerButton("f:energy")));
    expect(titles()).toEqual(["Atlas", "Harbour", "Bloom", "Gale"]);
    act(() => fireEvent.click(headerButton("f:energy")));
    expect(titles()).toEqual(["Bloom", "Harbour", "Atlas", "Gale"]);
    press("library-sort-button");
    expect(screen.getByTestId("library-sort-column").textContent).toBe("Energy (highest first)");
  });

  // @req PAR-FIELD-01[parrot,parrot-web-player]
  it("filters a number field by range: Energy 7 to 10 keeps the two songs in it", () => {
    render(<Page />);
    press("library-filter-button");
    expect(screen.getByTestId("library-filter-range-f:energy").textContent).toContain("Energy");
    type("library-range-f:energy-min", "7");
    type("library-range-f:energy-max", "10");
    press("library-filter-apply");
    log("energy 7–10", titles());
    expect(titles()).toEqual(["Bloom", "Harbour"]);
  });

  // @req PAR-FIELD-02[parrot,parrot-web-player]
  it("leaves the song with no BPM out of a BPM range", () => {
    render(<Page />);
    press("library-filter-button");
    expect(screen.getByTestId("library-range-bpm-min").getAttribute("placeholder")).toBe("92");
    type("library-range-bpm-min", "0");
    type("library-range-bpm-max", "999");
    press("library-filter-apply");
    log("bpm 0–999", titles());
    expect(titles()).toEqual(["Atlas", "Bloom", "Harbour"]);
  });

  // @req PAR-FIELD-01[parrot,parrot-web-player]
  it("filters a choice field by picks, a yes/no field by Only yes, and a date field by a day range", () => {
    render(<Page />);
    press("library-filter-button");
    const picks = screen.getByTestId("library-filter-picks-mood");
    expect(within(picks).getAllByRole("button").map((pill) => pill.textContent)).toEqual(["Calm", "Bright", "Dark"]);
    press("library-filter-pick-mood-Dark");
    press("library-filter-apply");
    log("mood Dark", titles());
    expect(titles()).toEqual(["Atlas", "Bloom"]);
    press("library-filter-button");
    press("library-filter-pick-mood-Calm");
    press("library-filter-apply");
    expect(titles()).toEqual(["Atlas", "Bloom", "Harbour"]);
    expect(screen.getByTestId("library-filter-button").textContent).toContain("1");

    press("library-filter-button");
    press("library-filter-reset");
    press("library-filter-yes-dj-on");
    press("library-filter-apply");
    log("dj yes", titles());
    expect(titles()).toEqual(["Harbour"]);

    press("library-filter-button");
    press("library-filter-reset");
    const from = screen.getByTestId("library-range-f:bought-min") as HTMLInputElement;
    expect(from.type).toBe("date");
    type("library-range-f:bought-min", "2026-01-01");
    press("library-filter-apply");
    log("bought since 2026", titles());
    expect(titles()).toEqual(["Harbour"]);
  });

  // @req PAR-FIELD-01[parrot,parrot-web-player]
  it("offers no filter for a free note", () => {
    render(<Page />);
    press("library-filter-button");
    expect(screen.queryByTestId("library-filter-range-f:memo")).toBeNull();
    expect(screen.queryByTestId("library-filter-picks-memo")).toBeNull();
    expect(screen.queryByTestId("library-filter-yes-memo")).toBeNull();
  });
});
