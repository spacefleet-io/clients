// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParrotCentralSearchSource } from "@space/parrot-core";
import { SHELL_EN, SHELL_FR, type ParrotShellKey } from "@space/parrot-core/shell-strings";
import { searchPaletteStrings } from "@space/shared/searchPaletteStrings";
import { PARROT_CENTRAL_SEARCH_ROWS_STEP, ParrotCentralSearchPalette, type ParrotCentralSearchPaletteProps } from "../src/parrot/central-search";

const log = (msg: string) => console.info(`[parrot-central-search.test] ${msg}`);
Element.prototype.scrollIntoView = () => undefined;

const translate =
  (strings: Record<string, string>) =>
  (key: ParrotShellKey, vars?: Record<string, string | number>) =>
    Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), strings[key] ?? key);

const source: ParrotCentralSearchSource = {
  artists: [{ kind: "artist", id: "ar-gym", name: "Gymnopedie Trio" }],
  albums: [{ kind: "album", id: "al-gym", title: "Gym Tapes", artistName: "Gymnopedie Trio", artistId: "ar-gym" }],
  songs: [
    { kind: "song", id: "s-1", title: "Gym Floor", artistName: "Gymnopedie Trio", artistId: "ar-gym", albumId: "al-gym", albumTitle: "Gym Tapes" },
    { kind: "song", id: "s-2", title: "Saffron", artistName: "Cloudline", albumId: "al-pa", albumTitle: "Parasails" },
  ],
  playlists: Array.from({ length: 8 }, (_, n) => ({ kind: "playlist" as const, id: `pl-${n}`, name: `Gym mix ${n + 1}` })),
  genres: [{ kind: "genre", id: "lindy", name: "Lindy hop", detail: "3 albums" }],
  tags: [{ kind: "tag", id: "tg-dance", name: "Dance", detail: "2 playlists" }],
  filters: [
    { kind: "filter", filter: { kind: "decade", decade: 1990 }, field: "Decade", value: "1990s", keywords: ["1990", "90s"] },
    { kind: "filter", filter: { kind: "pick", fieldId: "user:style" as never, option: "Balboa" }, field: "Style", value: "Balboa" },
  ],
};

const renderPalette = (props: Partial<ParrotCentralSearchPaletteProps> = {}) => {
  const handlers = {
    onOpenArtist: vi.fn(),
    onOpenAlbum: vi.fn(),
    onOpenPlaylist: vi.fn(),
    onOpenGenre: vi.fn(),
    onOpenTag: vi.fn(),
    onApplyFilter: vi.fn(),
  };
  render(<ParrotCentralSearchPalette open onOpenChange={() => undefined} source={source} page={null} language="en" t={translate(SHELL_EN)} {...handlers} {...props} />);
  return handlers;
};
const input = () => screen.getByTestId("search-palette-input") as HTMLInputElement;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const groups = () => screen.queryAllByTestId("search-palette-group").map((g) => g.textContent ?? "");
const rows = () => screen.queryAllByTestId("search-palette-result").map((r) => r.textContent ?? "");
const kinds = () => screen.queryAllByTestId("search-palette-kind-option").map((r) => r.textContent ?? "");
const stamp = () => screen.queryByTestId("search-palette-stamp")?.textContent ?? null;
const indexed = () => waitFor(() => expect(screen.getByTestId("search-palette-status").textContent).toBe(searchPaletteStrings("parrot", "en").hint));

/**
 * @level component
 * @why Chris (UX-SEARCH-03, #5510): the computer app has one search, the palette; results come grouped with the page's
 *   kind first and "Show all"; filters are offered as filters; "/" + a kind's name sets an "In:" stamp.
 */
describe("ParrotCentralSearchPalette (UX-SEARCH-03)", () => {
  afterEach(cleanup);

  // @req UX-SEARCH-03[parrot]
  it("on the Playlists page 'gym' lists playlists first, five of them and Show all 8", async () => {
    renderPalette({ page: "playlists" });
    await indexed();
    type("gym");
    await waitFor(() => expect(groups().length).toBeGreaterThan(0));
    log(`groups ${JSON.stringify(groups())} rows ${JSON.stringify(rows())}`);
    expect(groups()[0]).toBe("Playlists");
    expect(groups()).toEqual(expect.arrayContaining(["Artists", "Albums", "Songs"]));
    expect(screen.getAllByTestId("search-palette-result").filter((r) => r.dataset.kind === "playlist")).toHaveLength(5);
    const showAll = screen.getAllByTestId("search-palette-show-all").map((s) => s.textContent);
    log(`show all ${JSON.stringify(showAll)}`);
    expect(showAll).toEqual(["Show all 8 playlists"]);
  });

  // @req UX-SEARCH-03[parrot]
  it("Show all sets the kind's stamp with the same words; its ✕ brings every kind back", async () => {
    renderPalette({ page: "playlists" });
    await indexed();
    type("gym");
    fireEvent.click(await screen.findByTestId("search-palette-show-all"));
    log(`stamp ${stamp()} input '${input().value}' rows ${rows().length}`);
    expect(stamp()).toBe("In: Playlists");
    expect(input().value).toBe("gym");
    await waitFor(() => expect(rows()).toHaveLength(8));
    expect(screen.queryByTestId("search-palette-show-all")).toBeNull();
    fireEvent.click(screen.getByTestId("search-palette-stamp-remove"));
    await waitFor(() => expect(groups().length).toBeGreaterThan(1));
    log(`after ✕ groups ${JSON.stringify(groups())}`);
    expect(stamp()).toBeNull();
  });

  // @req UX-SEARCH-03[parrot]
  it("'/' lists the kinds and narrows them; Tab, a space or Enter sets the stamp; Backspace in the empty field removes it", async () => {
    renderPalette();
    await indexed();
    type("/");
    log(`kinds ${JSON.stringify(kinds())}`);
    expect(kinds()).toHaveLength(6);
    type("/p");
    log(`kinds /p ${JSON.stringify(kinds())}`);
    expect(kinds()).toEqual(["/playlistsPlaylists"]);
    fireEvent.keyDown(input(), { key: "Tab" });
    expect(stamp()).toBe("In: Playlists");
    expect(input().value).toBe("");
    fireEvent.keyDown(input(), { key: "Backspace" });
    log(`after Backspace stamp ${stamp()}`);
    expect(stamp()).toBeNull();
    type("/al");
    fireEvent.keyDown(input(), { key: " " });
    expect(stamp()).toBe("In: Albums");
    fireEvent.click(screen.getByTestId("search-palette-stamp-remove"));
    type("/ar");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(stamp()).toBe("In: Artists");
  });

  // @req UX-SEARCH-03[parrot]
  it("typing or pasting '/playlists gym' stamps and searches only playlists", async () => {
    renderPalette();
    await indexed();
    type("/playlists gym");
    expect(stamp()).toBe("In: Playlists");
    expect(input().value).toBe("gym");
    await waitFor(() => expect(rows()).toHaveLength(8));
    log(`groups ${JSON.stringify(groups())}`);
    expect(groups()).toEqual(["Playlists"]);
  });

  // @req UX-SEARCH-03[parrot]
  it("the French app takes /morceaux and the English /songs alike", async () => {
    renderPalette({ language: "fr", t: translate(SHELL_FR) });
    await waitFor(() => expect(screen.getByTestId("search-palette-status").textContent).not.toBe(SHELL_FR["search.loading"]));
    type(`/${SHELL_FR["search.slash.songs"]} `);
    log(`fr stamp ${stamp()}`);
    expect(stamp()).toBe(SHELL_FR["search.in"].replace("{kind}", SHELL_FR["search.group.songs"]));
    fireEvent.click(screen.getByTestId("search-palette-stamp-remove"));
    type("/songs ");
    expect(stamp()).toBe(SHELL_FR["search.in"].replace("{kind}", SHELL_FR["search.group.songs"]));
  });

  // @req UX-SEARCH-03[parrot]
  it("offers genres, tags, decades and field values as filters", async () => {
    const handlers = renderPalette();
    await indexed();
    type("lindy");
    await waitFor(() => expect(rows()).toContain("Genre: Lindy hop3 albums"));
    type("dance");
    await waitFor(() => expect(rows()).toContain("Tag: Dance2 playlists"));
    type("90s");
    await waitFor(() => expect(rows()).toContain("Decade: 1990s"));
    fireEvent.keyDown(input(), { key: "Enter" });
    log(`filter calls ${JSON.stringify(handlers.onApplyFilter.mock.calls)}`);
    expect(handlers.onApplyFilter).toHaveBeenCalledWith({ kind: "decade", decade: 1990 });
    cleanup();
    const more = renderPalette();
    await indexed();
    type("balboa");
    await waitFor(() => expect(rows()).toContain("Style: Balboa"));
    fireEvent.click(screen.getAllByTestId("search-palette-result")[0]!);
    expect(more.onApplyFilter).toHaveBeenCalledWith({ kind: "pick", fieldId: "user:style", option: "Balboa" });
    cleanup();
    const tag = renderPalette();
    await indexed();
    type("dance");
    fireEvent.click(await screen.findByText("Tag: Dance"));
    expect(tag.onOpenTag).toHaveBeenCalledWith("tg-dance");
  });

  // @req UX-SEARCH-03[parrot]
  it("mentions the slash only in its one footer tip", async () => {
    renderPalette();
    await indexed();
    const text = screen.getByTestId("search-palette").textContent ?? "";
    log(`palette text '${text}'`);
    expect(screen.getByTestId("search-palette-tip").textContent).toBe("Tip: type / to search one kind");
    expect(text.split("/").length - 1).toBe(1);
    expect(input().placeholder).not.toContain("/");
  });

  // Speed (PAR-PERF-01) is asserted by what no runner's load changes, and the times are only logged: promote run 65605
  // measured one key at 51 ms on a loaded runner, where it takes at most 6 ms alone. The search's pauses themselves (at
  // least one per 256 items scored) are counted by packages/parrot-core/tests/centralSearch.test.ts.
  // @req UX-SEARCH-03[parrot]
  it("a 100k-song library: each key is answered before any search, which runs in slices and finds the song", async () => {
    const songs = Array.from({ length: 100_000 }, (_, n) => ({ kind: "song" as const, id: `s-${n}`, title: `Track ${n}`, artistName: `Artist ${n % 4000}`, albumId: `al-${n % 8000}`, albumTitle: `Album ${n % 8000}` }));
    const big: ParrotCentralSearchSource = { ...source, songs };
    const spy = vi.spyOn(console, "info");
    const logged = (label: string) => spy.mock.calls.filter(([name]) => name === label).map(([, json]) => JSON.parse(String(json)) as { sliced?: number; longest?: number; ms: number });
    renderPalette({ source: big });
    await waitFor(() => expect(logged("central-search.index")).toHaveLength(1), { timeout: 20_000 });
    log(`index ${JSON.stringify(logged("central-search.index")[0])}`);
    let longestKey = 0;
    for (const query of ["t", "tr", "tra", "trac", "track", "track 9", "track 99", "track 999"]) {
      const before = logged("central-search.results").length;
      const at = performance.now();
      act(() => type(query));
      longestKey = Math.max(longestKey, performance.now() - at);
      // The key is answered first: no search ran while it was handled, and the list it draws stays short.
      expect(logged("central-search.results")).toHaveLength(before);
      expect(input().value).toBe(query);
      expect(rows().length).toBeLessThanOrEqual(PARROT_CENTRAL_SEARCH_ROWS_STEP);
    }
    await waitFor(() => expect(rows().some((row) => row.includes("Track 999"))).toBe(true), { timeout: 20_000 });
    const lines = logged("central-search.results");
    const index = logged("central-search.index");
    spy.mockRestore();
    const longestSlice = Math.max(...lines.map((line) => line.longest ?? 0));
    log(`keys answered in ≤ ${Math.round(longestKey)} ms; searches ${JSON.stringify(lines)}; longest slice ${longestSlice} ms`);
    // A library past PARROT_CENTRAL_SEARCH_AT_ONCE_MAX is indexed and searched in slices, never at once.
    expect(index[0]?.sliced).toBe(1);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.sliced === 1)).toBe(true);
  }, 60_000);
});
