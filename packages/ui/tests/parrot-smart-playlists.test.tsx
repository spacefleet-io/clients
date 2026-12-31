// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-SMART-PLAYLISTS-001
 * @level component
 * @req PAR-PL-07
 * @why With filters on in Songs, Léa saves the list as a playlist that keeps the filters: the toolbar offers "Save as
 *   playlist" only then, the name dialog says what such a playlist does and offers a name made of the filters, the
 *   tile says "Updates itself", "Add to playlist" never offers it, Remove does nothing on it, and its page's Sort and
 *   "Change filters" run on its own filters. A slip here lets songs be added by hand to a list that is worked out.
 * @covers packages/ui/src/parrot/library-toolbar.tsx packages/ui/src/parrot/playlists.tsx
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyPlaylistEditsLocally,
  parseHistory,
  parrotSmartPlaylistName,
  parrotSmartPlaylistSongs,
  withParrotSmartPlaylistSongs,
  type ParrotPlaylist,
  type ParrotPlaylistEdit,
  type ParrotPlaylistLibrary,
  type ParrotSmartPlaylistSort,
} from "@space/parrot-core";
import { SHELL_EN, type ParrotShellKey } from "@space/parrot-core/shell-strings";
import { ParrotLibraryToolbar, ParrotSmartPlaylistControls, parrotLibraryToolbarLabels, useParrotLibraryShown } from "../src/parrot/library-toolbar";
import { ParrotPlaylistTile, useParrotPlaylistEditor } from "../src/parrot/playlists";

const T = "[UI-PARROT-SMART-PLAYLISTS-001]";
Element.prototype.scrollIntoView = () => undefined;

const t = (key: string, vars?: Record<string, string | number>) => {
  const text = (SHELL_EN as Record<string, string>)[key];
  if (!text) throw new Error(`missing string ${key}`);
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));
};
const labels = parrotLibraryToolbarLabels((key: ParrotShellKey, vars) => t(key, vars));

const song = (id: string, title: string, genre: string, bpm: number | null, addedAt: number, year: number) => ({
  id,
  albumId: "al-1",
  title,
  artistName: "Count Basie",
  artistId: "ar-c",
  albumTitle: "April in Paris",
  durationMs: 180000,
  year,
  genre,
  bpm,
  addedAt,
});
const songs = [
  song("s-1", "Shiny Stockings", "Lindy hop", 124, 100, 1957),
  song("s-2", "Corner Pocket", "Lindy hop", 128, 300, 1955),
  song("s-3", "Li'l Darlin'", "Lindy hop", 70, 200, 1958),
  song("s-4", "Blue Monk", "Bebop", 126, 400, 1954),
];
const albums = [{ id: "al-1", title: "April in Paris", artistName: "Count Basie", artistId: "ar-c", year: 1957, addedAt: 1, genre: "Lindy hop" }];
const artists = [{ id: "ar-c", name: "Count Basie", albumCount: 1, trackCount: 4 }];
const history = parseHistory(null);
const context = { likedSongIds: new Set<string>() };

const startLibrary = (): ParrotPlaylistLibrary => ({
  playlists: [
    { id: "liked-songs", name: "Liked songs", createdAt: 1, updatedAt: 1, trackIds: [], trackCount: 0 },
    { id: "pl-friday", name: "Friday social", createdAt: 1, updatedAt: 1, trackIds: ["s-4"], trackCount: 1 },
  ],
  tags: [],
});

/** Songs, the Playlists grid and a playlist's page as an app wires them; saved edits apply at once. */
function App({ saves }: { saves: ParrotPlaylistEdit[][] }) {
  const [library, setLibrary] = useState(startLibrary);
  const [page, setPage] = useState<string | null>(null);
  const [sorted, setSorted] = useState<ParrotSmartPlaylistSort | null>(null);
  const shown = useParrotLibraryShown({ tab: "songs", albums, artists, songs, history, likedSongIds: context.likedSongIds });
  const playlists: ParrotPlaylist[] = withParrotSmartPlaylistSongs(library.playlists, songs, context);
  const editor = useParrotPlaylistEditor<(typeof songs)[number]>({
    playlists,
    save: async (edits) => {
      saves.push(edits);
      console.log(T, "save", JSON.stringify(edits));
      setLibrary((now) => applyPlaylistEditsLocally(now, edits, 1000 + saves.length));
      return { ok: true };
    },
    t,
    detail: (p) => `${p.trackCount} songs`,
    notify: () => undefined,
    onCreated: (id) => {
      setSorted(null);
      setPage(id);
    },
  });
  const open = page ? playlists.find((p) => p.id === page) : undefined;
  return (
    <>
      <ParrotLibraryToolbar
        tab="songs"
        onTab={() => undefined}
        counts={[]}
        language="en"
        prefs={shown.prefs}
        onPrefs={shown.setPrefs}
        genres={shown.genres}
        decades={shown.decades}
        rangeBounds={shown.rangeBounds}
        labels={labels}
        onSaveAsPlaylist={() => editor.saveSmart(shown.prefs.filters, parrotSmartPlaylistName(shown.prefs.filters, [], (key, vars) => t(key, vars)))}
      />
      <button type="button" data-testid="add-blue-monk" onClick={() => editor.addTo([songs[3]!])}>
        add
      </button>
      <ul data-testid="tiles">
        {playlists.map((p) => (
          <ParrotPlaylistTile key={p.id} id={p.id} name={editor.name(p)} detail={`${p.trackCount} songs`} liked={p.id === "liked-songs"} onOpen={() => setPage(p.id)} smartLabel={p.filters ? t("playlists.updatesItself") : undefined} />
        ))}
      </ul>
      {open?.filters && (
        <section data-testid="page">
          <h1>{open.name}</h1>
          <ParrotSmartPlaylistControls
            filters={open.filters}
            onFilters={(filters) => void editor.save([{ kind: "setFilters", id: open.id, filters }])}
            sorted={sorted}
            onSorted={setSorted}
            genres={shown.genres}
            decades={shown.decades}
            rangeBounds={shown.rangeBounds}
            labels={labels}
          />
          {editor.pageActions(open)}
          <button type="button" data-testid="remove-first" onClick={() => editor.removeSong(open, open.trackIds[0]!, 0)}>
            remove
          </button>
          <ol data-testid="page-songs">
            {parrotSmartPlaylistSongs(songs, open.filters, context, sorted).map((s) => (
              <li key={s.id}>{s.title}</li>
            ))}
          </ol>
        </section>
      )}
      {editor.dialogs}
    </>
  );
}

const press = (testId: string) => act(() => fireEvent.click(screen.getByTestId(testId)));
const type = (testId: string, value: string) => act(() => fireEvent.change(screen.getByTestId(testId), { target: { value } }));
const pageSongs = () => [...screen.getByTestId("page-songs").querySelectorAll("li")].map((li) => li.textContent);
const tile = (name: string) => screen.getAllByTestId("playlist-tile").find((el) => el.querySelector("p")?.textContent === name);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("saving the Songs filters as a playlist that keeps itself up to date (PAR-PL-07)", () => {
  it("@req PAR-PL-07 saves a genre and BPM range, marks the tile, sorts and changes filters on its page, and is never offered in Add to playlist", async () => {
    const saves: ParrotPlaylistEdit[][] = [];
    render(<App saves={saves} />);

    // No filters on: nothing to save.
    expect(screen.queryByTestId("library-save-playlist")).toBeNull();

    // Filter Songs by Lindy hop and BPM 120–130.
    press("library-filter-button");
    act(() => fireEvent.click(within(screen.getByTestId("library-filter-genre")).getByRole("button", { name: "Lindy hop" })));
    type("library-range-bpm-min", "120");
    type("library-range-bpm-max", "130");
    press("library-filter-apply");
    expect(screen.getByTestId("library-save-playlist")).toBeTruthy();

    // The name dialog says what it does and offers the filters as a name.
    press("library-save-playlist");
    const dialog = screen.getByTestId("playlist-name-dialog");
    expect(within(dialog).getByText(SHELL_EN["playlists.smartTitle"])).toBeTruthy();
    expect(within(dialog).getByText(SHELL_EN["playlists.smartBody"])).toBeTruthy();
    const input = screen.getByTestId<HTMLInputElement>("playlist-name-input");
    console.log(T, "offered name", input.value);
    expect(input.value).toBe("Lindy hop · BPM 120–130");
    expect(screen.getByTestId("playlist-name-submit").textContent).toBe(SHELL_EN["playlists.save"]);
    type("playlist-name-input", "Fast swing");
    await act(async () => fireEvent.click(screen.getByTestId("playlist-name-submit")));

    const created = saves[0]![0]!;
    expect(created).toMatchObject({ kind: "create", name: "Fast swing", filters: { genre: "Lindy hop", ranges: { bpm: { min: 120, max: 130 } } } });
    if (created.kind !== "create") throw new Error(`expected a create edit, got ${created.kind}`);

    // Its tile is marked, and its page opened at once: newest added first.
    const smartTile = tile("Fast swing")!;
    expect(smartTile.getAttribute("data-smart")).toBe("true");
    expect(within(smartTile).getByTestId("playlist-tile-smart").textContent).toBe(SHELL_EN["playlists.updatesItself"]);
    expect(tile("Friday social")!.hasAttribute("data-smart")).toBe(false);
    expect(within(smartTile).getByText("2 songs")).toBeTruthy();
    expect(pageSongs()).toEqual(["Corner Pocket", "Shiny Stockings"]);

    // Sort by title, then back to Recently added.
    press("smart-playlist-sort-button");
    press("smart-playlist-sort-title");
    press("smart-playlist-sort-done");
    expect(pageSongs()).toEqual(["Corner Pocket", "Shiny Stockings"].sort());
    press("smart-playlist-sort-button");
    press("smart-playlist-sort-year");
    expect(screen.getByTestId("smart-playlist-sort-year").getAttribute("aria-pressed")).toBe("true");
    press("smart-playlist-sort-done");
    expect(pageSongs()).toEqual(["Shiny Stockings", "Corner Pocket"]);
    press("smart-playlist-sort-button");
    press("smart-playlist-sort-recent");
    press("smart-playlist-sort-done");
    expect(pageSongs()).toEqual(["Corner Pocket", "Shiny Stockings"]);

    // Remove does nothing on it.
    press("remove-first");
    expect(saves).toHaveLength(1);

    // Change filters: the panel starts from its filters; the edit saves them.
    press("playlist-change-filters");
    const panel = screen.getByTestId("smart-playlist-filter-modal");
    expect(within(panel).getByText(SHELL_EN["playlists.changeFilters"])).toBeTruthy();
    expect(screen.getByTestId<HTMLInputElement>("library-range-bpm-min").value).toBe("120");
    type("library-range-bpm-min", "60");
    type("library-range-bpm-max", "");
    await act(async () => fireEvent.click(screen.getByTestId("library-filter-apply")));
    expect(saves[1]).toEqual([{ kind: "setFilters", id: created.id, filters: { genre: "Lindy hop", ranges: { bpm: { min: 60 } } } }]);
    expect(pageSongs()).toEqual(["Corner Pocket", "Li'l Darlin'", "Shiny Stockings"]);

    // Add to playlist offers Liked songs and Friday social, never the playlist that keeps itself up to date.
    press("add-blue-monk");
    const offered = screen.getAllByTestId("add-to-playlist-choice").map((el) => el.getAttribute("data-playlist-id"));
    console.log(T, "offered in Add to playlist", offered);
    expect(offered).toEqual(["liked-songs", "pl-friday"]);
  });
});
