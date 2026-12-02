// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-PLAYLISTS-001
 * @level integration (real Library shell, real shared playlist logic and dialogs, real translator; `window.parrot` mocked)
 * @why Chris, 2026-11-09: "you should build everything in the app like the demo you had showed me ... When a validate a
 *   design I expect you to follow it". The demo has a Playlists tab, a Playlists chip in the library, the heart on the
 *   album page and next to the playing song, and "Add to playlist". Liked songs comes first and is what the heart
 *   fills; a playlist can be made, renamed, filled from an album, emptied song by song and deleted; a save that fails
 *   says so and puts the playlists back. Tags (PAR-PL-06): a tag made on one playlist is picked on another, the tags
 *   line filters All playlists, By tag plays a tag's playlists, and the search palette opens a tag's playlists.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamBridgeStub } from "./streamBridge";
import { exportBridgeStub } from "./exportBridge";
import { applyPlaylistEditsLocally, PARROT_LIKED_PLAYLIST_ID, type ParrotPlaylist, type ParrotPlaylistEdit } from "@space/parrot-core";
import type { ParrotLibrary, ParrotState } from "../src/shared/ipc";
import Library from "../src/renderer/src/Library";
import { translator } from "../src/renderer/src/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "[PARROT-DESKTOP-PLAYLISTS-001]";
const state: ParrotState = {
  setup: { step: "errorReports", done: true, language: "en", folders: [], startAtLogin: false, errorReports: false },
  user: { id: "u1", email: "parrot-test@example.test" },
  hasLibraryKey: true,
  asksKeySavedBeforeSignOut: false,
  apiBaseUrl: "http://localhost:11000",
  isDevBuild: true,
  musicFolder: null,
  appVersion: "0.0.0",
};
const track = (id: string, title: string, number: number) => ({
  id,
  title,
  albumId: "alb-1",
  albumTitle: "First Light",
  artistId: "art-1",
  artistName: "Test Band",
  disc: 1,
  number,
  durationMs: 180_000,
  fileId: `file-${id}`,
  mime: "audio/flac",
  sizeBytes: 1000,
});
const playlist = (id: string, name: string, trackIds: string[]): ParrotPlaylist => ({ id, name, createdAt: 1, updatedAt: 1, trackIds, trackCount: trackIds.length });
const baseLibrary = (playlists: ParrotPlaylist[]): ParrotLibrary => ({
  snapshotVersion: 1,
  artists: [{ id: "art-1", name: "Test Band", albumCount: 1, trackCount: 3 }],
  albums: [{ id: "alb-1", title: "First Light", artistId: "art-1", artistName: "Test Band", year: 2020, trackCount: 3, coverUrl: null, coverThumbUrl: null }],
  tracks: [track("t1", "Harbour", 1), track("t2", "Lantern", 2), track("t3", "Gale", 3)],
  playlists,
  tags: [],
});

describe("Parrot desktop playlists", () => {
  let container: HTMLDivElement;
  let root: Root;
  let server: ParrotLibrary;
  let failSaves: boolean;
  let saved: ParrotPlaylistEdit[][];
  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
    });
  };
  // Dialogs render outside the app's root, so look in the whole document.
  const q = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const click = async (element: HTMLElement | undefined) => {
    expect(element).toBeTruthy();
    await act(async () => element!.click());
    await flush();
  };
  /** Picks `item` in the "…" menu of the `index`th song row (PAR-PLAY-14). */
  const pick = async (index: number, item: string) => {
    await click(q("song-menu")[index]);
    await click(q(`song-menu-${item}`)[0]);
  };
  const type = async (id: string, value: string) => {
    const input = q(id)[0] as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submitName = async (name: string) => {
    await type("playlist-name-input", name);
    await click(q("playlist-name-submit")[0]);
  };
  const titles = (listId: string) => [...document.querySelectorAll(`[data-testid="${listId}"] [data-testid="library-track"]`)].map((row) => row.textContent ?? "");
  const tileNames = () => q("library-playlist").map((tile) => tile.querySelector("p")?.textContent);
  const tile = (name: string) => q("library-playlist").find((el) => el.querySelector("p")?.textContent === name);
  const mount = async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<Library t={translator("en")} state={state} onState={() => undefined} />));
    await flush();
  };

  beforeEach(() => {
    localStorage.clear();
    server = baseLibrary([playlist("pl-gym", "Gym", ["t3"])]);
    failSaves = false;
    saved = [];
    Object.defineProperty(window, "parrot", {
      configurable: true,
      value: {
        ...streamBridgeStub(),
        ...exportBridgeStub(),
        getLibrary: vi.fn(async () => ({ ok: true, library: server })),
        getImportStatus: vi.fn(async () => ({ running: false, phase: "idle", done: 0, total: 0, imported: 0, skipped: 0, failed: 0 })),
        getImportScan: vi.fn(async () => null),
        getLyrics: vi.fn(async () => null),
        // A playing song without lyrics asks main for them, once (PAR-LYR-05).
        wantLyrics: vi.fn(async () => undefined),
        fetchLyrics: vi.fn(async () => ({ ok: true as const, outcome: "none" as const, lyrics: null })),
        onLyricsChanged: vi.fn(() => () => undefined),
        onLibraryChanged: vi.fn(() => () => undefined),
        onLibraryPatch: vi.fn(() => () => undefined),
        onImportStatus: vi.fn(() => () => undefined),
        getCoversWaiting: vi.fn(async () => []),
        onCoversWaiting: vi.fn(() => () => undefined),
        getImportJobs: vi.fn(async () => []),
        onImportJobs: vi.fn(() => () => undefined),
        dismissImportJob: vi.fn(async () => []),
        getBackgroundWork: vi.fn(async () => []),
        onBackgroundWork: vi.fn(() => () => undefined),
        getKept: vi.fn(async () => ({ entries: [], songs: [], downloading: false })),
        onKept: vi.fn(() => () => undefined),
        playbackUrl: vi.fn(async () => "blob:none"),
        editPlaylists: vi.fn(async (edits: ParrotPlaylistEdit[]) => {
          saved.push(edits);
          if (failSaves) return { ok: false, error: "network down" };
          server = { ...server, snapshotVersion: (server.snapshotVersion ?? 0) + 1, ...applyPlaylistEditsLocally({ playlists: server.playlists, tags: server.tags }, edits, Date.now()) };
          return { ok: true, library: server };
        }),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  // @req PAR-PL-02
  // @req PAR-NAV-06[parrot]
  it("the Playlists tab lists the playlists under no title and a new playlist made there opens empty", async () => {
    await mount();
    await click(q("playlists-tab")[0]);
    expect(q("playlists-tab")[0]!.getAttribute("aria-current")).toBe("page");
    expect(q("playlists-page")).toHaveLength(1);
    expect(q("playlists-heading")).toHaveLength(0);
    console.log(SUITE, "tiles", tileNames());
    expect(tileNames()).toEqual(["Liked songs", "Gym"]);

    await click(q("playlist-new")[0]);
    await submitName("Road trip");
    console.log(SUITE, "saved", JSON.stringify(saved));
    expect(saved).toHaveLength(1);
    expect(saved[0]![0]).toMatchObject({ kind: "create", name: "Road trip", trackIds: [] });
    expect(q("playlist-title")[0]!.textContent).toBe("Road trip");
    expect(q("playlist-empty")[0]!.textContent).toContain("No songs here yet");
    // The tab stays lit on a playlist page.
    expect(q("playlists-tab")[0]!.getAttribute("aria-current")).toBe("page");
  });

  // @req PAR-PL-02
  it("adds a song from the album page, then removes it, renames and deletes the playlist", async () => {
    await mount();
    await click(q("library-tab")[0]);
    await click(q("library-album")[0]);
    // "Add to playlist" on Lantern (row 2) → Gym.
    await pick(1, "add-to-playlist");
    expect(q("add-to-playlist-dialog")[0]!.textContent).toContain("Add “Lantern” to a playlist");
    await click(q("add-to-playlist-choice").find((row) => row.dataset.playlistId === "pl-gym"));
    expect(saved.at(-1)).toEqual([{ kind: "add", id: "pl-gym", trackIds: ["t2"] }]);

    await click(q("playlists-tab")[0]);
    await click(tile("Gym"));
    console.log(SUITE, "Gym", titles("playlist-tracks"));
    expect(titles("playlist-tracks").map((row) => row.includes("Gale") || row.includes("Lantern"))).toEqual([true, true]);
    expect(titles("playlist-tracks")[1]).toContain("Lantern");

    await pick(0, "remove-from-playlist");
    expect(saved.at(-1)).toEqual([{ kind: "remove", id: "pl-gym", position: 0, trackId: "t3" }]);
    expect(titles("playlist-tracks")).toHaveLength(1);
    expect(titles("playlist-tracks")[0]).toContain("Lantern");

    await click(q("playlist-rename")[0]);
    await submitName("Gym 2");
    expect(saved.at(-1)).toEqual([{ kind: "rename", id: "pl-gym", name: "Gym 2" }]);
    expect(q("playlist-title")[0]!.textContent).toBe("Gym 2");

    await click(q("playlist-delete")[0]);
    expect(q("playlist-confirm-dialog")[0]!.textContent).toContain("Delete “Gym 2”?");
    await click(q("playlist-confirm")[0]);
    expect(saved.at(-1)).toEqual([{ kind: "delete", id: "pl-gym" }]);
    expect(q("playlists-page")).toHaveLength(1);
    expect(tileNames()).toEqual(["Liked songs"]);
  });

  // @req PAR-PL-02
  it("“New playlist” in the picker makes a playlist that starts with the song", async () => {
    await mount();
    await click(q("library-tab")[0]);
    await click(q("library-chip-songs")[0]);
    await pick(0, "add-to-playlist");
    await click(q("add-to-playlist-new")[0]);
    await submitName("Calm");
    // The Songs list opens by title (PAR-LIB-06), so its first row is Gale (t3).
    expect(saved.at(-1)![0]).toMatchObject({ kind: "create", name: "Calm", trackIds: ["t3"] });
    await click(q("playlists-tab")[0]);
    expect(tileNames()).toEqual(["Liked songs", "Calm", "Gym"]);
  });

  // @req PAR-PL-02
  // @bugfix #5510: Chris 2026-12-02 (chat): "it's not in the playlists page, that's where I looked for it".
  it("Liked songs is first on the Playlists page before any like, opens empty, and takes a song from the picker", async () => {
    // The library has no Liked songs row: it is only stored on the first like.
    expect(server.playlists.some((p) => p.id === PARROT_LIKED_PLAYLIST_ID)).toBe(false);
    await mount();
    await click(q("playlists-tab")[0]);
    console.log(SUITE, "tiles before any like", tileNames());
    expect(tileNames()).toEqual(["Liked songs", "Gym"]);
    expect(q("library-playlist")[0]!.dataset.liked).toBe("true");
    // Liked songs and Gym: no "how to make one" hint.
    expect(q("playlists-empty")).toHaveLength(0);

    await click(q("library-playlist")[0]);
    expect(q("playlist-title")[0]!.textContent).toBe("Liked songs");
    expect(q("playlist-empty")[0]!.textContent).toContain("No songs here yet");
    expect(q("playlist-rename")).toHaveLength(0);
    expect(q("playlist-delete")).toHaveLength(0);

    // "Add to playlist" lists Liked songs first and fills it although the library has no row for it yet.
    await click(q("library-tab")[0]);
    await click(q("library-album")[0]);
    await pick(1, "add-to-playlist");
    const choices = q("add-to-playlist-choice").map((row) => row.dataset.playlistId);
    console.log(SUITE, "picker", choices);
    expect(choices).toEqual([PARROT_LIKED_PLAYLIST_ID, "pl-gym"]);
    await click(q("add-to-playlist-choice")[0]);
    expect(saved.at(-1)).toEqual([{ kind: "add", id: PARROT_LIKED_PLAYLIST_ID, trackIds: ["t2"] }]);
    expect(server.playlists.find((p) => p.id === PARROT_LIKED_PLAYLIST_ID)?.trackIds).toEqual(["t2"]);
    await click(q("playlists-tab")[0]);
    expect(tileNames()).toEqual(["Liked songs", "Gym"]);
    await click(q("library-playlist")[0]);
    expect(titles("playlist-tracks")[0]).toContain("Lantern");
  });

  // @req PAR-PL-02
  it("with no playlist but Liked songs the Playlists page shows Liked songs and says how to make one", async () => {
    server = baseLibrary([]);
    await mount();
    await click(q("playlists-tab")[0]);
    expect(tileNames()).toEqual(["Liked songs"]);
    expect(q("playlists-empty")[0]!.textContent).toContain("No playlists yet");
  });

  // @req PAR-PL-04
  it("the heart fills, puts the song in Liked songs listed first, and empties it again", async () => {
    await mount();
    await click(q("library-tab")[0]);
    await click(q("library-album")[0]);
    const heart = () => q("song-like")[0]!;
    expect(heart().dataset.liked).toBe("false");
    expect(heart().getAttribute("aria-label")).toBe("Add to Liked songs");
    await click(heart());
    expect(saved.at(-1)).toEqual([{ kind: "like", trackId: "t1", liked: true }]);
    expect(heart().dataset.liked).toBe("true");
    expect(heart().getAttribute("aria-label")).toBe("Remove from Liked songs");
    expect(heart().querySelector("svg")!.getAttribute("class")).toContain("fill-current");

    await click(q("playlists-tab")[0]);
    console.log(SUITE, "tiles after like", tileNames());
    expect(tileNames()).toEqual(["Liked songs", "Gym"]);
    expect(q("library-playlist")[0]!.dataset.liked).toBe("true");
    await click(q("library-playlist")[0]);
    // Liked songs can be neither renamed nor deleted.
    expect(q("playlist-rename")).toHaveLength(0);
    expect(q("playlist-delete")).toHaveLength(0);
    expect(titles("playlist-tracks")[0]).toContain("Harbour");
    await click(q("song-like")[0]);
    expect(saved.at(-1)).toEqual([{ kind: "like", trackId: "t1", liked: false }]);
    expect(server.playlists.find((p) => p.id === PARROT_LIKED_PLAYLIST_ID)?.trackIds).toEqual([]);
  });

  // @req PAR-PL-04
  it("the now-playing page has the heart next to the title", async () => {
    await mount();
    await click(q("library-tab")[0]);
    await click(q("library-album")[0]);
    await click(q("library-play-all")[0]);
    const hearts = q("like-button");
    console.log(SUITE, "hearts in the player", hearts.length);
    expect(hearts.length).toBeGreaterThan(0);
    await click(hearts[0]);
    expect(saved.at(-1)).toEqual([{ kind: "like", trackId: "t1", liked: true }]);
    expect(q("like-button")[0]!.dataset.liked).toBe("true");
  });

  // @req PAR-PL-03
  it("a save that fails says so and puts the playlists back", async () => {
    await mount();
    failSaves = true;
    await click(q("playlists-tab")[0]);
    await click(tile("Gym"));
    await pick(0, "remove-from-playlist");
    console.log(SUITE, "after failed save", titles("playlist-tracks"));
    expect(titles("playlist-tracks")).toHaveLength(1);
    expect(titles("playlist-tracks")[0]).toContain("Gale");
    expect(q("nav-notifications-count")[0]?.textContent).toBe("1");
    await click(q("nav-notifications")[0]);
    expect(document.body.textContent).toContain("Your playlist change was not saved");
  });
  // @req PAR-PL-06[parrot]
  it("tags: make one, put it on two playlists, filter All playlists, play it from By tag, find it in search", async () => {
    server = baseLibrary([playlist("pl-gym", "Gym", ["t3"]), playlist("pl-quiet", "Quiet", ["t2"]), playlist("pl-road", "Road trip", ["t1", "t3"])]);
    await mount();
    await click(q("playlists-tab")[0]);
    console.log(SUITE, "tiles", tileNames(), "mode", q("playlists-mode")[0]?.dataset.mode);
    expect(tileNames()).toEqual(["Liked songs", "Gym", "Quiet", "Road trip"]);
    // No tags yet: no tags line, no stamps.
    expect(q("tag-chip-line")).toHaveLength(0);

    // Make "Workout" on Gym from its page.
    await click(tile("Gym"));
    await click(q("playlist-tag-add")[0]);
    expect(q("tag-picker-dialog")[0]!.textContent).toContain("Gym");
    await type("tag-picker-input", "  Workout ");
    await click(q("tag-picker-make")[0]);
    console.log(SUITE, "saved after make", JSON.stringify(saved.at(-1)));
    expect(saved.at(-1)).toEqual([{ kind: "tag", id: "pl-gym", tagId: expect.stringMatching(/^tag-/), name: "Workout" }]);
    const tagId = server.tags[0]!.id;
    expect(server.tags).toEqual([expect.objectContaining({ id: tagId, name: "Workout", playlistIds: ["pl-gym"] })]);
    expect(q("playlist-tag-chip").map((chip) => chip.textContent)).toEqual(["Workout"]);
    await click(q("library-back")[0]);

    // Put the same tag on Road trip by picking it, not by making a second one.
    await click(tile("Road trip"));
    await click(q("playlist-tag-add")[0]);
    await click(q("tag-picker-choice").find((row) => row.textContent?.includes("Workout")));
    console.log(SUITE, "saved after pick", JSON.stringify(saved.at(-1)));
    expect(saved.at(-1)).toEqual([{ kind: "tag", id: "pl-road", tagId }]);
    expect(server.tags).toHaveLength(1);
    expect(server.tags[0]!.playlistIds.toSorted()).toEqual(["pl-gym", "pl-road"]);

    // All playlists: stamps on the tagged tiles, the chip filters.
    await click(q("playlists-tab")[0]);
    const stamps = q("library-playlist").map((tile) => [tile.querySelector("p")?.textContent, tile.querySelector('[data-testid="library-playlist-tags"]')?.textContent ?? ""]);
    console.log(SUITE, "stamps", JSON.stringify(stamps));
    expect(stamps).toEqual([["Liked songs", ""], ["Gym", "Workout"], ["Quiet", ""], ["Road trip", "Workout"]]);
    await click(q("tag-chip").find((chip) => chip.dataset.tagId === tagId));
    console.log(SUITE, "filtered", tileNames());
    expect(tileNames()).toEqual(["Gym", "Road trip"]);
    expect(saved.at(-1)).toEqual([{ kind: "useTag", tagIds: [tagId] }]);
    await click(q("tag-chip").find((chip) => chip.dataset.tagId === tagId));
    expect(tileNames()).toEqual(["Liked songs", "Gym", "Quiet", "Road trip"]);

    // By tag: one tile, its count, ▶ plays Gym then Road trip, each song once.
    await click(q("playlists-mode-by-tag")[0]);
    expect(q("tag-tile").map((tile) => tile.textContent)).toEqual([expect.stringContaining("Workout")]);
    expect(q("tag-tile-count")[0]!.textContent).toBe("2 playlists");
    await click(q("tag-tile-play")[0]);
    const queued = q("player-title")[0]?.textContent;
    console.log(SUITE, "playing", queued);
    // Gym (Gale) first, then Road trip's Harbour; Gale is not queued twice (the order itself is the shared hook's test).
    expect(queued).toMatch(/^Gale/);

    // The search palette finds the tag and opens All playlists with only it picked.
    await click(q("library-tab")[0]);
    await act(async () => q("parrot-top-nav-search")[0]!.click());
    await type("search-palette-input", "work");
    const row = q("search-palette-result").find((el) => el.textContent?.includes("Workout"));
    console.log(SUITE, "palette rows", q("search-palette-result").map((el) => el.textContent));
    expect(row?.textContent).toContain("2 playlists");
    await click(row);
    expect(q("playlists-page")).toHaveLength(1);
    expect(q("playlists-mode")[0]!.dataset.mode).toBe("all");
    expect(q("tag-chip").filter((chip) => chip.dataset.picked === "true").map((chip) => chip.dataset.tagId)).toEqual([tagId]);
    expect(tileNames()).toEqual(["Gym", "Road trip"]);

    // Untagging the last playlist keeps the tag, at 0 playlists (PAR-PL-06); deleting it from All tags removes the line.
    for (const name of ["Gym", "Road trip"]) {
      await click(tile(name));
      await click(q("playlist-tag-remove")[0]);
      await click(q("playlists-tab")[0]);
    }
    console.log(SUITE, "tags after untagging", JSON.stringify(server.tags), JSON.stringify(saved.slice(-2)));
    expect(server.tags).toEqual([expect.objectContaining({ id: tagId, name: "Workout", playlistIds: [] })]);
    expect(q("tag-chip-line")).toHaveLength(1);
    console.log(SUITE, "tiles with the empty tag picked", tileNames());
    await click(q("tag-chip-all")[0]);
    expect(q("all-tags-count").map((count) => count.textContent)).toEqual(["0 playlists"]);
    await click(q("all-tags-delete")[0]);
    await click(q("all-tags-delete-confirm")[0]);
    console.log(SUITE, "tags after delete", JSON.stringify(server.tags), JSON.stringify(saved.at(-1)));
    expect(saved.at(-1)).toEqual([{ kind: "deleteTag", tagId }]);
    expect(server.tags).toEqual([]);
    expect(q("tag-chip-line")).toHaveLength(0);
    expect(tileNames()).toEqual(["Liked songs", "Gym", "Quiet", "Road trip"]);
  });
});
