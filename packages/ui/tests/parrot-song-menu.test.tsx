// @vitest-environment jsdom
/**
 * A song row's "…" (PAR-PLAY-14), as desktop and the web player draw it: the shared action list in its order, opened by
 * the "…" or a right-click on the row, worked from the keyboard, and never playing the row (PAR-PLAY-10, PAR-PLAY-11).
 * @level component (jsdom; the real shared action list from @space/parrot-core)
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parrotSongActionList, type ParrotSongMenuContext } from "@space/parrot-core";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import { parrotSongMenuItems } from "../src/parrot/card-actions";
import { ParrotSongList } from "../src/parrot/library";

const log = (msg: string, payload?: unknown) => console.info(`[parrot-song-menu.test] ${msg}`, payload ?? "");

type Song = { id: string; title: string; artistName: string; albumTitle: string; albumId: string; artistId: string; durationMs: number };
const SONGS: Song[] = [
  { id: "t1", title: "Harbour Lights", artistName: "Test Band", albumTitle: "First Light", albumId: "alb-1", artistId: "art-1", durationMs: 200_000 },
  { id: "t2", title: "Lantern", artistName: "Test Band", albumTitle: "First Light", albumId: "alb-1", artistId: "art-1", durationMs: 180_000 },
];
const t = (key: keyof typeof SHELL_EN) => SHELL_EN[key];

function renderList(context: ParrotSongMenuContext = { kind: "list" }) {
  const onPlay = vi.fn();
  const onToggle = vi.fn();
  const picked: string[] = [];
  const pick = (what: string) => () => void picked.push(what);
  render(
    <ParrotSongList
      tracks={SONGS}
      playingId={undefined}
      playing={false}
      showAlbum
      labels={{
        song: "Song",
        artist: "Artist",
        album: "Album",
        time: "Time",
        unknownArtist: "Unknown artist",
        play: (title) => `Play ${title}`,
        pause: (title) => `Pause ${title}`,
        more: (title) => SHELL_EN["song.more"].replace("{title}", title),
      }}
      onPlay={onPlay}
      onToggle={onToggle}
      actions={() => <button type="button" data-testid="song-like" aria-label="Like" />}
      menu={(song) =>
        parrotSongMenuItems(
          parrotSongActionList(t, song, context, {
            onPlayNext: pick(`next:${song.id}`),
            onAddToQueue: pick(`queue:${song.id}`),
            onAddToPlaylist: pick(`playlist:${song.id}`),
            onGoToAlbum: (id) => void picked.push(`album:${id}`),
            onGoToArtist: (id) => void picked.push(`artist:${id}`),
            keep: { label: "Save offline", onToggle: pick(`keep:${song.id}`) },
            onEdit: pick(`edit:${song.id}`),
            onDelete: pick(`delete:${song.id}`),
            onRemoveFromPlaylist: pick(`remove:${song.id}`),
          })
        )
      }
    />
  );
  return { onPlay, onToggle, picked };
}

const rows = () => screen.getAllByTestId("library-track");
const entries = () => within(screen.getByTestId("song-menu-list")).getAllByRole("menuitem").map((item) => item.dataset.testid);

afterEach(cleanup);

describe("@req PAR-PLAY-14 a song row's \"…\" menu", () => {
  it("shows only the heart and the \"…\" at the row's end, named for the song, and lists the shared actions in order", () => {
    const { onPlay, onToggle } = renderList();
    const end = within(rows()[0]!).getByTestId("song-row-actions");
    const buttons = within(end).getAllByRole("button").map((button) => button.dataset.testid);
    log("row end", buttons);
    expect(buttons).toEqual(["song-like", "song-menu"]);
    const more = within(rows()[0]!).getByTestId("song-menu");
    expect(more.getAttribute("aria-label")).toBe("More actions for Harbour Lights");
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    // Built only when it opens.
    expect(screen.queryByTestId("song-menu-list")).toBeNull();

    fireEvent.click(more);
    log("entries", entries());
    expect(entries()).toEqual(["song-menu-play-next", "song-menu-add-to-queue", "song-menu-add-to-playlist", "song-menu-go-to-album", "song-menu-go-to-artist", "song-menu-keep", "song-menu-edit", "song-menu-delete"]);
    expect(screen.getByRole("menu").getAttribute("aria-label")).toBe("More actions for Harbour Lights");
    expect(screen.getByTestId("song-menu-delete").textContent).toBe("Delete from library");
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(onPlay).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("leaves out the page's own album or artist, and says Remove from this playlist inside a playlist", () => {
    renderList({ kind: "album", albumId: "alb-1" });
    fireEvent.click(within(rows()[0]!).getByTestId("song-menu"));
    expect(entries()).not.toContain("song-menu-go-to-album");
    expect(entries()).toContain("song-menu-go-to-artist");
    cleanup();

    renderList({ kind: "artist", artistId: "art-1" });
    fireEvent.click(within(rows()[0]!).getByTestId("song-menu"));
    expect(entries()).toContain("song-menu-go-to-album");
    expect(entries()).not.toContain("song-menu-go-to-artist");
    cleanup();

    renderList({ kind: "playlist" });
    fireEvent.click(within(rows()[0]!).getByTestId("song-menu"));
    log("playlist entries", entries());
    expect(entries().at(-1)).toBe("song-menu-remove-from-playlist");
    expect(entries()).not.toContain("song-menu-delete");
    expect(screen.getByTestId("song-menu-remove-from-playlist").textContent).toBe(SHELL_EN["playlists.remove"]);
  });

  it("a pick runs that action for that row, closes the list and never plays the row (PAR-PLAY-10)", () => {
    const { onPlay, onToggle, picked } = renderList();
    fireEvent.click(within(rows()[1]!).getByTestId("song-menu"));
    // A click on the list's edge stays in the list.
    fireEvent.click(screen.getByTestId("song-menu-list"));
    expect(screen.getByTestId("song-menu-list")).toBeTruthy();
    fireEvent.click(screen.getByTestId("song-menu-play-next"));
    log("picked", picked);
    expect(picked).toEqual(["next:t2"]);
    expect(screen.queryByTestId("song-menu-list")).toBeNull();

    fireEvent.click(within(rows()[1]!).getByTestId("song-menu"));
    fireEvent.click(screen.getByTestId("song-menu-go-to-album"));
    fireEvent.click(within(rows()[1]!).getByTestId("song-menu"));
    fireEvent.click(screen.getByTestId("song-menu-go-to-artist"));
    expect(picked).toEqual(["next:t2", "album:alb-1", "artist:art-1"]);
    expect(onPlay).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();

    // The rest of the row still plays it.
    fireEvent.click(rows()[1]!);
    expect(onPlay).toHaveBeenCalledWith(1);
  });

  it("works from the keyboard: first entry focused, arrows wrap, Home and End, Escape gives the focus back to the \"…\"", () => {
    const { onPlay } = renderList();
    const more = within(rows()[0]!).getByTestId("song-menu");
    act(() => more.focus());
    fireEvent.click(more);
    const focused = () => (document.activeElement as HTMLElement | null)?.dataset.testid;
    expect(focused()).toBe("song-menu-play-next");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(focused()).toBe("song-menu-add-to-queue");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(focused()).toBe("song-menu-delete");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(focused()).toBe("song-menu-play-next");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(focused()).toBe("song-menu-delete");
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(focused()).toBe("song-menu-play-next");
    log("keyboard walk ok", focused());

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("song-menu-list")).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(onPlay).not.toHaveBeenCalled();
  });

  it("Enter or Space on an entry picks it and never plays the row (PAR-PLAY-11); with no menu open, Space on the row plays it", () => {
    const { onPlay, picked } = renderList();
    fireEvent.click(within(rows()[0]!).getByTestId("song-menu"));
    const entry = screen.getByTestId("song-menu-add-to-queue");
    act(() => entry.focus());
    // jsdom runs no default action: the browser clicks a focused button on Space when no handler prevented it.
    const kept = fireEvent.keyDown(entry, { key: " ", code: "Space" });
    log("space on entry", { kept });
    expect(kept).toBe(true);
    if (kept) entry.click();
    expect(picked).toEqual(["queue:t1"]);
    expect(onPlay).not.toHaveBeenCalled();

    act(() => rows()[0]!.focus());
    fireEvent.keyDown(rows()[0]!, { key: " ", code: "Space" });
    expect(onPlay).toHaveBeenCalledWith(0);
  });

  it("a right-click on the row opens the same list at the pointer, never plays, and Escape gives the focus back to the row", () => {
    const { onPlay, onToggle, picked } = renderList();
    const row = rows()[1]!;
    const notPrevented = fireEvent.contextMenu(within(row).getByText("Lantern"), { clientX: 120, clientY: 80 });
    log("right-click", { notPrevented, entries: entries() });
    expect(notPrevented).toBe(false);
    expect(entries()[0]).toBe("song-menu-play-next");
    expect(entries()).toHaveLength(8);
    const list = screen.getByTestId("song-menu-list");
    expect(list.style.top).toBe("80px");
    expect(list.style.left).toBe("120px");
    expect(screen.getByRole("menu").getAttribute("aria-label")).toBe("More actions for Lantern");

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("song-menu-list")).toBeNull();
    expect(document.activeElement).toBe(row);

    // A pick from the right-click list acts on that row.
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByTestId("song-menu-edit"));
    expect(picked).toEqual(["edit:t2"]);
    expect(onPlay).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("stays open through a scroll that leaves the \"…\" where it was, and closes once a scroll moves it", () => {
    renderList();
    const more = within(rows()[0]!).getByTestId("song-menu");
    // The "…" sits in a root that jsdom measures as 0,0 unless told otherwise: the scroll moves it by changing that.
    const root = more.parentElement!;
    let top = 200;
    root.getBoundingClientRect = () => ({ top, left: 40, bottom: top + 44, right: 84, width: 44, height: 44, x: 40, y: top, toJSON: () => ({}) }) as DOMRect;
    fireEvent.click(more);
    expect(screen.getByTestId("song-menu-list")).toBeTruthy();

    // The browser nudging the page (or another list scrolling) without moving the "…" keeps the list.
    fireEvent.scroll(window);
    fireEvent.scroll(document);
    log("after still scroll", screen.queryByTestId("song-menu-list") ? "open" : "closed");
    expect(screen.getByTestId("song-menu-list")).toBeTruthy();

    top = 120;
    fireEvent.scroll(window);
    expect(screen.queryByTestId("song-menu-list")).toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });
});
