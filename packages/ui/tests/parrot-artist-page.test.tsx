// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-ARTIST-PAGE-001
 * @level component
 * @why PAR-LIB-11 (Chris 2026-12-01: "Go with design A"): under an artist page's header a tab line reads "Albums 7" and
 *   "Songs 85", the open one underlined; the Songs tab is the pages' song table with the draft's "#" (each song's track
 *   number, in the play button's place, still playing the row) and a small album cover before each title. Album,
 *   playlist and genre pages keep their round play button and no cover.
 * @covers packages/ui/src/parrot/library.tsx
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sortParrotArtistSongs, sortParrotPageSongs } from "@space/parrot-core";
import { SHELL_EN, type ParrotShellKey } from "@space/parrot-core/shell-strings";
import { ParrotPageTabs, ParrotSongList } from "../src/parrot/library";
import { parrotLibraryToolbarLabels } from "../src/parrot/library-toolbar";
import { useParrotPageSongLists } from "../src/parrot/page-song-columns";

const log = (msg: string, payload?: unknown) => console.info(`[UI-PARROT-ARTIST-PAGE-001] ${msg}`, payload === undefined ? "" : JSON.stringify(payload));

const albums = [
  { id: "al-2", title: "Tide", year: 2021 },
  { id: "al-1", title: "Night Ferry", year: 2019 },
];
const song = (id: string, title: string, albumId: string, number: number | null, bpm: number | null) => ({
  id,
  albumId,
  title,
  artistName: "Léa Morel",
  artistId: "ar-1",
  albumTitle: albumId === "al-1" ? "Night Ferry" : "Tide",
  durationMs: 200_000,
  year: albumId === "al-1" ? 2019 : 2021,
  bpm,
  disc: 1,
  number,
});
const songs = [song("s-5", "Shore", "al-2", 1, 100), song("s-2", "Gale", "al-1", 2, null), song("s-1", "Harbour", "al-1", 1, 128)];
const t = (key: ParrotShellKey, vars?: Record<string, string | number>) => SHELL_EN[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));
const labels = parrotLibraryToolbarLabels(t);
const songLabels = { song: "Title", artist: "Artist", album: "Album", time: "Length", unknownArtist: "?", play: (title: string) => `Play ${title}`, pause: (title: string) => `Pause ${title}` };

function Page({ artist, onPlay, list = songs }: { artist: boolean; onPlay: (index: number) => void; list?: typeof songs }) {
  const page = useParrotPageSongLists(labels, [])(artist ? "artist" : "album", artist ? "artist:ar-1" : "album:al-1");
  const shown = sortParrotPageSongs(sortParrotArtistSongs(list, albums), page.order);
  return (
    <ParrotSongList
      tracks={shown}
      playingId={undefined}
      playing={false}
      showAlbum={artist}
      labels={songLabels}
      onPlay={onPlay}
      onToggle={() => undefined}
      columns={page.columns}
      lead={artist ? { heading: "#", number: (track) => track.number, coverSrc: (track) => (track.albumId === "al-1" ? "ferry.jpg" : null) } : undefined}
    />
  );
}

function Tabs() {
  const [tab, setTab] = useState<"albums" | "songs">("albums");
  return (
    <ParrotPageTabs
      label="Albums and songs"
      active={tab}
      onChange={setTab}
      tabs={[
        { id: "albums", label: "Albums", count: 7, testId: "artist-tab-albums" },
        { id: "songs", label: "Songs", count: 85, testId: "artist-tab-songs" },
      ]}
    />
  );
}

const header = () =>
  Array.from(screen.getByTestId("song-list-header").children).map((cell) => cell.textContent);
const titles = () => screen.queryAllByTestId("library-track").map((row) => row.querySelector("span.font-medium")?.textContent);

describe("an artist page (PAR-LIB-11)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  // @req PAR-LIB-11[parrot]
  it("draws the tab line with counts, Albums open, and a click opens Songs", () => {
    render(<Tabs />);
    const tabs = within(screen.getByRole("tablist", { name: "Albums and songs" })).getAllByRole("tab");
    log("tabs", tabs.map((tab) => [tab.textContent, tab.getAttribute("aria-selected")]));
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Albums7", "Songs85"]);
    expect(screen.getByTestId("artist-tab-albums").getAttribute("aria-selected")).toBe("true");
    act(() => fireEvent.click(screen.getByTestId("artist-tab-songs")));
    expect(screen.getByTestId("artist-tab-songs").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("artist-tab-albums").getAttribute("aria-selected")).toBe("false");
  });

  // @req PAR-LIB-11[parrot]
  it("lists the songs in album order with #, a small cover, Album, Year, Length and BPM; the number plays its row", () => {
    const onPlay = vi.fn();
    render(<Page artist onPlay={onPlay} />);
    log("artist songs", { header: header(), titles: titles(), numbers: screen.getAllByTestId("song-number").map((el) => el.textContent) });
    expect(header()).toEqual(["#", "Title", "Album", "Year", "Length", "BPM", ""]);
    expect(titles()).toEqual(["Harbour", "Gale", "Shore"]);
    expect(screen.getAllByTestId("song-number").map((el) => el.textContent)).toEqual(["1", "2", "1"]);
    const rows = screen.getAllByTestId("library-track");
    expect(rows.map((row) => within(row).queryAllByTestId("parrot-cover").length)).toEqual([1, 1, 1]);
    expect(within(rows[0]).getByTestId("parrot-cover").getAttribute("data-cover")).toBe("loading");
    act(() => fireEvent.click(within(rows[1]).getByTestId("song-play")));
    expect(onPlay).toHaveBeenCalledWith(1);
    expect(within(rows[1]).getByTestId("song-play").getAttribute("aria-label")).toBe("Play Gale");
    // A header click sorts; the third goes back to album order.
    for (let click = 0; click < 3; click++) act(() => fireEvent.click(screen.getByTestId("song-sort-bpm")));
    expect(titles()).toEqual(["Harbour", "Gale", "Shore"]);
  });

  // @req PAR-LIB-11[parrot]
  it("shows no number, not 0, for a song whose track number is unknown", () => {
    render(<Page artist onPlay={() => undefined} list={[song("s-1", "Harbour", "al-1", 0, null), song("s-2", "Gale", "al-1", null, null), song("s-3", "Swell", "al-1", 3, null)]} />);
    const numbers = Object.fromEntries(screen.getAllByTestId("library-track").map((row, at) => [titles()[at], within(row).getByTestId("song-number").textContent]));
    log("numbers", numbers);
    expect(numbers).toEqual({ Harbour: "", Gale: "", Swell: "3" });
  });

  // @req PAR-LIB-11[parrot]
  it("leaves an album page as it was: the round play button, no # and no cover", () => {
    render(<Page artist={false} onPlay={() => undefined} />);
    log("album page header", header());
    expect(header()[0]).toBe("");
    expect(screen.queryByTestId("song-number-heading")).toBeNull();
    expect(screen.queryAllByTestId("song-number")).toEqual([]);
    expect(screen.queryAllByTestId("parrot-cover")).toEqual([]);
    expect(screen.getAllByTestId("song-play")[0].querySelector("svg")).not.toBeNull();
  });
});
