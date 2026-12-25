// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-SHELL-001
 * @level integration (real Library shell, Home, player bar and now-playing page, real translator; `window.parrot` mocked)
 * @why Chris, 2026-11-09: "you should build everything in the app like the demo you had showed me". The app opens on
 *   Home with "Jump back in" (the last listening session: its song, album and artist; Resume restores the whole queue
 *   from where the song stopped; Chris 2026-11-30: no Shuffle on the card), "Recently played", "Recently added" and
 *   "Your artists" (Chris 2026-11-20: "Recently added" under "Recently played", as on Badger's Home); the
 *   player bar has shuffle, repeat, lyrics and queue; the now-playing page has Lyrics / Up next / About, and Lyrics says
 *   plainly that there are none yet; Account and Settings hold what left the top bar.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamBridgeStub } from "./streamBridge";
import { exportBridgeStub } from "./exportBridge";
import type { ParrotState } from "../src/shared/ipc";
import Library from "../src/renderer/src/Library";
import { translator } from "../src/renderer/src/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "[PARROT-DESKTOP-SHELL-001]";
const state: ParrotState = {
  setup: { step: "errorReports", done: true, language: "en", startAtLogin: false, errorReports: false },
  user: { id: "u1", email: "parrot-test@example.test" },
  hasLibraryKey: true,
  asksKeySavedBeforeSignOut: false,
  apiBaseUrl: "http://localhost:11000",
  isDevBuild: true,
  appVersion: "0.0.0",
};
const track = (id: string, title: string, albumId: string, albumTitle: string, number: number, artistId = "art-1", artistName = "Test Band") => ({
  id,
  title,
  albumId,
  albumTitle,
  artistId,
  artistName,
  disc: 1,
  number,
  durationMs: 180_000,
  fileId: `file-${id}`,
  mime: "audio/flac",
  sizeBytes: 1000,
});
const library = {
  snapshotVersion: 1,
  artists: [
    { id: "art-1", name: "Test Band", albumCount: 1, trackCount: 2 },
    { id: "art-2", name: "Other Act", albumCount: 1, trackCount: 1 },
  ],
  albums: [
    { id: "alb-1", title: "First Light", artistId: "art-1", artistName: "Test Band", year: 2020, trackCount: 2, addedAt: 1_000, coverUrl: null, coverThumbUrl: null },
    // Added after First Light: first under "Recently added".
    { id: "alb-2", title: "Second Wind", artistId: "art-2", artistName: "Other Act", year: 2022, trackCount: 1, addedAt: 2_000, coverUrl: null, coverThumbUrl: null },
  ],
  tracks: [
    track("t1", "Harbour", "alb-1", "First Light", 1),
    track("t2", "Lantern", "alb-1", "First Light", 2),
    track("t3", "Gale", "alb-2", "Second Wind", 1, "art-2", "Other Act"),
  ],
};

describe("Parrot desktop shell", () => {
  let container: HTMLDivElement;
  let root: Root;
  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
    });
  };
  const q = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const click = async (id: string, index = 0) => {
    await act(async () => q(id)[index]!.click());
    await flush();
  };
  const mount = async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<Library t={translator("en")} state={state} onState={() => undefined} />));
    await flush();
  };

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, "parrot", {
      configurable: true,
      value: {
        ...streamBridgeStub(),
        ...exportBridgeStub(),
        getLibrary: vi.fn(async () => ({ ok: true, library })),
        saveHome: vi.fn(async () => ({ ok: true, library })),
        sendFeedback: vi.fn(async () => ({ ok: true })),
        getImportStatus: vi.fn(async () => ({ running: false, phase: "idle", done: 0, total: 0, imported: 0, skipped: 0, failed: 0 })),
        getImportScan: vi.fn(async () => null),
        sourceCredits: vi.fn(async (product: "badger" | "parrot", language: string) => ({
          product,
          language,
          separator: ": ",
          entries: [{ id: "music", name: "Example Music Data", url: "https://music.example", text: "Album and artist details.", licence: null, licenceUrl: null, logo: null, notice: null }],
        })),
        getAccountStorage: vi.fn(async () => ({
          ok: true as const,
          value: {
            plan: "tier1",
            storageAddonCount: 0,
            usedBytes: 3 * 1024 ** 3,
            reservedBytes: 0,
            limitBytes: 100 * 1024 ** 3,
            usageRatio: 0.03,
            warningLevel: "ok" as const,
            lastReconciledAt: null,
            apps: [
              { appId: "badger", label: "Badger", usedBytes: 2 * 1024 ** 3 },
              { appId: "parrot", label: "Parrot", usedBytes: 1024 ** 3 },
            ],
          },
        })),
        getStorageByAlbum: vi.fn(async () => ({
          ok: true as const,
          value: { totalBytes: 1024 ** 3, titles: [{ id: "al-1", title: "Meteora", detail: "Linkin Park", usedBytes: 700_000_000 }], otherBytes: 1024 ** 3 - 700_000_000 },
        })),
        getLyrics: vi.fn(async () => null),
        fetchLyrics: vi.fn(async () => ({ ok: true as const, outcome: "none" as const, lyrics: { synced: null, plain: null, fetched: true, notFound: true as const } })),
        wantLyrics: vi.fn(async () => undefined),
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
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    container.remove();
    vi.restoreAllMocks();
  });

  // @req PAR-HOME-01
  // @req PAR-NAV-01
  it("opens on Home: with nothing played here the card offers the first album, then the album row and the artists", async () => {
    await mount();
    console.info(SUITE, "home", q("home")[0]?.textContent);
    expect(q("home-tab")[0]?.getAttribute("aria-current")).toBe("page");
    expect(q("home-jump-back-in")[0]?.textContent).toContain("Start listening");
    expect(q("home-jump-title")[0]?.textContent).toBe("First Light");
    expect(q("home-jump-back-in")[0]?.textContent).toContain("Test Band · 2020 · 2 songs");
    expect(q("home-resume")[0]?.textContent).toBe("Play");
    // Recently added shows as soon as the library has albums, before anything was played.
    expect(q("home-added")[0]?.textContent).toContain("Recently added");
    expect(q("home-recent")[0]?.textContent).toContain("Albums");
    expect(q("home-recent")[0]?.querySelectorAll('[data-testid="home-album"]')).toHaveLength(2);
    expect(q("home-artist").map((el) => el.textContent)).toEqual(["Other Act", "Test Band"]);
  });

  // @req PAR-HOME-01
  it("Recently added sits under Recently played, newest added first, and its See all opens Albums sorted Recently added", async () => {
    localStorage.setItem(
      "parrot.history.u1",
      JSON.stringify({ version: 1, albums: [{ albumId: "alb-1", trackId: "t2", positionMs: 78_000, playedAt: 1 }], artistPlays: { "art-1": 3 } })
    );
    // The user last sorted the library by title with a filter that hides every album: See all must still open all of
    // them in the row's order.
    localStorage.setItem("parrot.libraryPrefs", JSON.stringify({ albums: { sort: "title", filters: { decade: 1950 } } }));
    await mount();
    const rows = [...q("home")[0]!.querySelectorAll("section[data-testid]")].map((el) => el.getAttribute("data-testid"));
    const added = q("home-added")[0]!;
    const titles = [...added.querySelectorAll('[data-testid="home-album"]')].map((el) => el.textContent);
    console.info(SUITE, "home rows", rows, "recently added", titles);
    expect(rows).toEqual(["home-jump-back-in", "home-recent", "home-added", "home-artists"]);
    expect(added.textContent).toContain("Recently added");
    expect(titles).toHaveLength(2);
    expect(titles[0]).toContain("Second Wind");
    expect(titles[1]).toContain("First Light");
    expect(q("home-recent")[0]?.textContent).toContain("Recently played");
    await click("home-added-see-all");
    const grid = q("library-album").map((el) => el.textContent);
    console.info(SUITE, "see all: prefs", localStorage.getItem("parrot.libraryPrefs"), "grid", grid);
    expect(q("library-filter-button")[0]?.textContent).toBe("Filter");
    expect(grid[0]).toContain("Second Wind");
    expect(grid[1]).toContain("First Light");
    expect(JSON.parse(localStorage.getItem("parrot.libraryPrefs") ?? "{}").albums).toEqual({ sort: "recent", filters: {} });
  });

  // @req PAR-HOME-01
  // @req PAR-HOME-02
  it("Jump back in resumes the last song played on this computer from where it stopped", async () => {
    localStorage.setItem(
      "parrot.history.u1",
      JSON.stringify({ version: 1, albums: [{ albumId: "alb-1", trackId: "t2", positionMs: 78_000, playedAt: 1 }], artistPlays: { "art-1": 3 } })
    );
    await mount();
    expect(q("home-jump-back-in")[0]?.textContent).toContain("Jump back in");
    expect(q("home-resume")[0]?.textContent).toBe("Resume 1:18");
    // The card is the session: the song that was playing, then its album and artist as links; no Shuffle.
    console.info(SUITE, "history card", q("home-jump-title")[0]?.textContent, q("home-jump-detail")[0]?.textContent);
    expect(q("home-jump-title")[0]?.textContent).toBe("Lantern");
    expect(q("home-jump-album")[0]?.textContent).toBe("First Light");
    expect(q("home-jump-artist")[0]?.textContent).toBe("Test Band");
    expect(q("home-shuffle")).toHaveLength(0);
    expect(q("home-recent")[0]?.textContent).toContain("Recently played");
    expect(q("home-artist").map((el) => el.textContent)).toEqual(["Test Band", "Other Act"]);
    await click("home-resume");
    const audio = q("player-audio")[0] as HTMLAudioElement;
    await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
    console.info(SUITE, "resumed", q("player-title")[0]?.textContent, "at", audio.currentTime);
    expect(q("player-title")[0]?.textContent).toContain("Lantern");
    expect(audio.currentTime).toBe(78);
    // The play is written to this computer's history; the next save carries it to the library (PAR-HOME-02).
    expect(JSON.parse(localStorage.getItem("parrot.history.u1")!).albums[0].trackId).toBe("t2");
  });

  // @req PAR-HOME-01
  // @req PAR-HOME-02
  it("Jump back in restores the last queue saved on this computer: song, place, order, Up next and repeat", async () => {
    localStorage.setItem(
      "parrot.queue.u1",
      JSON.stringify({ version: 1, songs: ["t1", "t3", "t2"], queued: [0, 1, 2], position: 1, shuffle: false, repeat: "all", positionMs: 42_000, savedAt: 1 })
    );
    await mount();
    console.info(SUITE, "saved-queue card", q("home-jump-title")[0]?.textContent, q("home-jump-detail")[0]?.textContent, q("home-resume")[0]?.textContent);
    expect(q("home-jump-back-in")[0]?.textContent).toContain("Jump back in");
    expect(q("home-jump-title")[0]?.textContent).toBe("Gale");
    expect(q("home-jump-album")[0]?.textContent).toBe("Second Wind");
    expect(q("home-jump-artist")[0]?.textContent).toBe("Other Act");
    expect(q("home-shuffle")).toHaveLength(0);
    expect(q("home-resume")[0]?.textContent).toBe("Resume 0:42");
    await click("home-resume");
    const audio = q("player-audio")[0] as HTMLAudioElement;
    await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
    await flush();
    console.info(SUITE, "restored", q("player-title")[0]?.textContent, "at", audio.currentTime, "repeat", q("player-repeat")[0]?.getAttribute("data-repeat"));
    expect(q("player-title")[0]?.textContent).toContain("Gale");
    expect(audio.currentTime).toBe(42);
    expect(q("player-repeat")[0]?.getAttribute("data-repeat")).toBe("all");
    expect(q("home-resume")[0]?.textContent).toBe("Pause");
    await click("player-lyrics");
    await click("now-playing-tab-queue");
    const upNext = q("now-playing-queue-row").map((el) => el.getAttribute("aria-label"));
    console.info(SUITE, "up next", upNext);
    expect(upNext.some((row) => row?.includes("Lantern"))).toBe(true);
    expect(upNext.some((row) => row?.includes("Harbour"))).toBe(false);
  });

  // @bugfix @regression-proof
  // @req PAR-HOME-02
  // Chris 2026-12-04: "If i was listening to some songs on my computer then pause and open my phone I want the resume
  // button to pickup what was on my computer. Resume isn't device specific."
  it("Jump back in resumes the session another device saved later than this computer's", async () => {
    localStorage.setItem(
      "parrot.queue.u1",
      JSON.stringify({ version: 1, songs: ["t1", "t2"], queued: [0, 1], position: 0, shuffle: false, repeat: "off", positionMs: 5_000, savedAt: 1_000 })
    );
    const phone = { version: 1, songs: ["t2", "t3"], queued: [0, 1], position: 1, shuffle: true, repeat: "one", positionMs: 78_000, savedAt: 9_000 };
    window.parrot.getLibrary = vi.fn(async () => ({ ok: true, library: { ...library, lastSession: phone, listeningHistory: null } })) as never;
    await mount();
    console.info(SUITE, "synced card", q("home-jump-title")[0]?.textContent, q("home-resume")[0]?.textContent);
    expect(q("home-jump-title")[0]?.textContent).toBe("Gale");
    expect(q("home-resume")[0]?.textContent).toBe("Resume 1:18");
    await click("home-resume");
    const audio = q("player-audio")[0] as HTMLAudioElement;
    await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
    await flush();
    expect(q("player-title")[0]?.textContent).toContain("Gale");
    expect(audio.currentTime).toBe(78);
    expect(q("player-repeat")[0]?.getAttribute("data-repeat")).toBe("one");
    // This computer's own older session is not published over the phone's.
    expect(window.parrot.saveHome).not.toHaveBeenCalled();
  });

  // @bugfix @regression-proof
  // @req PAR-HOME-02
  it("a pause publishes this computer's session to the library, so the next device resumes it", async () => {
    localStorage.setItem(
      "parrot.queue.u1",
      JSON.stringify({ version: 1, songs: ["t1", "t3", "t2"], queued: [0, 1, 2], position: 1, shuffle: false, repeat: "all", positionMs: 42_000, savedAt: 1 })
    );
    await mount();
    await click("home-resume");
    const audio = q("player-audio")[0] as HTMLAudioElement;
    await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
    await flush();
    expect(q("home-resume")[0]?.textContent).toBe("Pause");
    const save = vi.mocked(window.parrot.saveHome);
    // The 3 s still paused pass on a fake clock: waited for real, they ate the test's time limit on a busy runner.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => q("home-resume")[0]!.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_900);
    });
    console.info(SUITE, "2.9 s after the pause", { saves: save.mock.calls.length });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    console.info(SUITE, "published", save.mock.calls.map(([home]) => home));
    expect(save).toHaveBeenCalled();
    const published = save.mock.calls.at(-1)![0].session!;
    expect(published.songs).toEqual(["t1", "t3", "t2"]);
    expect(published.position).toBe(1);
    expect(published.repeat).toBe("all");
    expect(published.positionMs).toBe(42_000);
    // The song played goes with it, so the other devices' Recently played shows it too.
    expect(save.mock.calls.at(-1)![0].history?.albums[0]?.albumId).toBe("alb-2");
  });

  // @req PAR-HOME-02
  it("hiding the window publishes the session", async () => {
    localStorage.setItem(
      "parrot.queue.u1",
      JSON.stringify({ version: 1, songs: ["t1"], queued: [0], position: 0, shuffle: false, repeat: "off", positionMs: 12_000, savedAt: 5 })
    );
    await mount();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
    }
    const save = vi.mocked(window.parrot.saveHome);
    expect(save).toHaveBeenCalledTimes(1);
    // Nothing was played here: the session goes alone.
    expect(save.mock.calls[0]![0]).toMatchObject({ session: { songs: ["t1"], positionMs: 12_000, savedAt: 5 }, history: null });
  });

  // @bugfix @regression-proof
  // @req PAR-HOME-01
  // @req PAR-HOME-02
  // Chris 2026-12-08: "that's what I recently played on this specific computer where I've just installed Parrot, but the
  // content of the sections should be account wide, not client specific."
  it("Home shows what every device played: another device's plays lead Recently played, the artists and Jump back in", async () => {
    localStorage.setItem(
      "parrot.history.u1",
      JSON.stringify({ version: 1, albums: [{ albumId: "alb-1", trackId: "t2", positionMs: 78_000, playedAt: 1_000 }], artistPlays: { "art-1": 1 } })
    );
    const phone = { version: 1, albums: [{ albumId: "alb-2", trackId: "t3", positionMs: 30_000, playedAt: 9_000 }], artistPlays: { "art-2": 5 } };
    window.parrot.getLibrary = vi.fn(async () => ({ ok: true, library: { ...library, lastSession: null, listeningHistory: phone } })) as never;
    await mount();
    const recent = [...q("home-recent")[0]!.querySelectorAll('[data-testid="home-album"]')].map((el) => el.textContent);
    console.info(SUITE, "account-wide home", { jump: q("home-jump-title")[0]?.textContent, recent, artists: q("home-artist").map((el) => el.textContent) });
    expect(q("home-recent")[0]?.textContent).toContain("Recently played");
    expect(recent).toHaveLength(2);
    expect(recent[0]).toContain("Second Wind");
    expect(recent[1]).toContain("First Light");
    expect(q("home-jump-title")[0]?.textContent).toBe("Gale");
    expect(q("home-resume")[0]?.textContent).toBe("Resume 0:30");
    expect(q("home-artist").map((el) => el.textContent)).toEqual(["Other Act", "Test Band"]);
  });

  // @bugfix @regression-proof
  // @req PAR-HOME-02
  it("hiding the window publishes this computer's plays, so the other devices' Recently played shows them", async () => {
    localStorage.setItem(
      "parrot.history.u1",
      JSON.stringify({ version: 1, albums: [{ albumId: "alb-1", trackId: "t2", positionMs: 78_000, playedAt: 1_000 }], artistPlays: { "art-1": 1 } })
    );
    await mount();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
    }
    const save = vi.mocked(window.parrot.saveHome);
    console.info(SUITE, "history published", save.mock.calls.map(([home]) => home));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0].history?.albums.map((album) => album.albumId)).toEqual(["alb-1"]);
  });

  // @req PAR-HOME-01
  it("the card's album and artist links open their pages", async () => {
    localStorage.setItem(
      "parrot.queue.u1",
      JSON.stringify({ version: 1, songs: ["t1", "t3", "t2"], queued: [0, 1, 2], position: 1, shuffle: false, repeat: "off", positionMs: 42_000, savedAt: 1 })
    );
    await mount();
    await click("home-jump-album");
    console.info(SUITE, "album link opened", q("album-title")[0]?.textContent);
    expect(q("album-title")[0]?.textContent).toBe("Second Wind");
    await click("home-tab");
    await click("home-jump-artist");
    console.info(SUITE, "artist link opened", q("artist-title")[0]?.textContent);
    expect(q("library-artist-page")).toHaveLength(1);
    expect(q("artist-title")[0]?.textContent).toBe("Other Act");
  });

  // @req PAR-HOME-01
  it("songs gone from the library are dropped from the saved queue; with none left the card is Start listening", async () => {
    localStorage.setItem(
      "parrot.queue.u1",
      JSON.stringify({ version: 1, songs: ["gone-1", "t3", "gone-2"], queued: [0, 1, 2], position: 2, shuffle: false, repeat: "off", positionMs: 42_000, savedAt: 1 })
    );
    await mount();
    console.info(SUITE, "dropped card", q("home-jump-title")[0]?.textContent, q("home-resume")[0]?.textContent);
    // The playing song is gone: the kept one before it is offered, from the top.
    expect(q("home-jump-title")[0]?.textContent).toBe("Gale");
    act(() => root.unmount());
    container.remove();
    localStorage.setItem(
      "parrot.queue.u1",
      JSON.stringify({ version: 1, songs: ["gone-1", "gone-2"], queued: [0, 1], position: 0, shuffle: false, repeat: "off", positionMs: 42_000, savedAt: 1 })
    );
    await mount();
    console.info(SUITE, "all gone card", q("home-jump-back-in")[0]?.textContent);
    expect(q("home-jump-back-in")[0]?.textContent).toContain("Start listening");
    expect(q("home-jump-title")[0]?.textContent).toBe("First Light");
  });

  // @req PAR-HOME-02
  it("playing saves the queue for this computer and user, and the next start offers it", async () => {
    await mount();
    await click("home-resume");
    const audio = q("player-audio")[0] as HTMLAudioElement;
    await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
    await flush();
    const saved = JSON.parse(localStorage.getItem("parrot.queue.u1") ?? "null");
    console.info(SUITE, "saved after play", saved);
    expect(saved?.songs).toEqual(["t1", "t2"]);
    expect(saved?.position).toBe(0);
    act(() => root.unmount());
    container.remove();
    await mount();
    console.info(SUITE, "after restart", q("home-jump-title")[0]?.textContent);
    expect(q("home-jump-back-in")[0]?.textContent).toContain("Jump back in");
    expect(q("home-jump-title")[0]?.textContent).toBe("Harbour");
  });

  // @req PAR-HOME-01
  // @bugfix @regression-proof Chris 2026-11-16: the card said "Resume 0:20" while Meltway was playing.
  it("Jump back in shows Pause while its album plays, and Resume at the live place once paused", async () => {
    localStorage.setItem(
      "parrot.history.u1",
      JSON.stringify({ version: 1, albums: [{ albumId: "alb-1", trackId: "t2", positionMs: 78_000, playedAt: 1 }], artistPlays: { "art-1": 3 } })
    );
    await mount();
    expect(q("home-resume")[0]?.textContent).toBe("Resume 1:18");
    await click("home-resume");
    const audio = q("player-audio")[0] as HTMLAudioElement;
    await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
    await flush();
    const toggle = () => q("player-toggle")[0]?.getAttribute("aria-label");
    console.info(SUITE, "after resume: bar", toggle(), "card", q("home-resume")[0]?.textContent, "at", audio.currentTime);
    expect(toggle()).toBe("Pause");
    expect(q("home-resume")[0]?.textContent).toBe("Pause");
    // Chris 2026-12-18: while it plays the card is headed Now playing; paused, Jump back in again.
    const heading = () => q("home-jump-back-in")[0]?.querySelector("p")?.textContent;
    expect(heading()).toBe("Now playing");
    // The card's Pause pauses the song in place; it never restarts it.
    await click("home-resume");
    console.info(SUITE, "after card pause: bar", toggle(), "card", q("home-resume")[0]?.textContent, "at", audio.currentTime, "heading", heading());
    expect(toggle()).toBe("Play");
    expect(q("home-resume")[0]?.textContent).toMatch(/^Resume 1:1[89]$/);
    expect(heading()).toBe("Jump back in");
    // Resume continues the same song; the card turns back to Pause.
    await click("home-resume");
    console.info(SUITE, "after card resume: bar", toggle(), "card", q("home-resume")[0]?.textContent, "title", q("player-title")[0]?.textContent);
    expect(toggle()).toBe("Pause");
    expect(q("player-title")[0]?.textContent).toContain("Lantern");
    expect(q("home-resume")[0]?.textContent).toBe("Pause");
  });

  // @req PAR-LOOK-01
  // @req PAR-LYR-04
  // @req PAR-LYR-05
  // @req PAR-META-20
  it("the player bar's shuffle and repeat switch, and Lyrics opens the now-playing page that says there are none yet", async () => {
    await mount();
    await click("home-resume");
    expect(q("player-shuffle")[0]?.getAttribute("aria-pressed")).toBe("false");
    await click("player-shuffle");
    expect(q("player-shuffle")[0]?.getAttribute("aria-pressed")).toBe("true");
    const repeats: (string | null)[] = [q("player-repeat")[0]!.getAttribute("data-repeat")];
    for (let i = 0; i < 3; i += 1) {
      await click("player-repeat");
      repeats.push(q("player-repeat")[0]!.getAttribute("data-repeat"));
    }
    console.info(SUITE, "repeat cycle", repeats);
    expect(repeats).toEqual(["off", "all", "one", "off"]);

    await click("player-lyrics");
    console.info(SUITE, "lyrics tab", q("now-playing-lyrics")[0]?.textContent);
    expect(q("now-playing-title")[0]?.textContent).toBe("Harbour");
    // A song never looked up is handed to the automatic pass at once (PAR-COPY-01: the window never looks it up itself);
    // until the pass answers, nothing is pending here, so it says there are none yet.
    expect(window.parrot.wantLyrics).toHaveBeenCalledWith("t1");
    expect(window.parrot.fetchLyrics).not.toHaveBeenCalled();
    expect(q("now-playing-lyrics")[0]?.textContent).toContain("No lyrics");
    expect(q("now-playing-lyrics")[0]?.textContent).not.toContain("Looking for lyrics");
    await click("now-playing-tab-queue");
    expect(q("now-playing-queue-row").length).toBeGreaterThan(0);
    await click("now-playing-tab-about");
    expect(q("now-playing-about")[0]?.textContent).toContain("FLAC");
    expect(q("now-playing-about")[0]?.textContent).toContain("3:00");
  });

  // @req PAR-NAV-07
  // @bugfix Chris 2026-11-26: the now-playing page ("Up next") had no Back, unlike every other page.
  it("the now-playing page has Back, which returns to the page it was opened from", async () => {
    await mount();
    const where = () => ({
      nowPlaying: q("now-playing").length,
      album: q("album-title")[0]?.textContent ?? null,
      home: q("home").length,
      back: q("library-back").map((el) => el.textContent),
    });
    // Home → First Light's page → play Lantern → Up next.
    await act(async () => q("home-album").find((el) => el.textContent?.includes("First Light"))!.click());
    await flush();
    console.info(SUITE, "album page", where());
    expect(where().album).toBe("First Light");
    const row = q("library-track").find((el) => el.textContent?.includes("Lantern"));
    await act(async () => row!.querySelector<HTMLElement>("button")!.click());
    await flush();
    await click("player-queue");
    console.info(SUITE, "up next", where());
    expect(where().nowPlaying).toBe(1);
    expect(q("now-playing-queue")).toHaveLength(1);
    // The Back of every other page, at the top of the page, above the cover and the tabs.
    const back = q("library-back")[0];
    expect(back?.textContent).toBe("Back");
    expect(back?.compareDocumentPosition(q("now-playing-cover")[0]!) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await click("library-back");
    console.info(SUITE, "after back", where());
    expect(where().nowPlaying).toBe(0);
    expect(where().album).toBe("First Light");

    // Now playing → its album (the cover) → Back comes back to Now playing, and Back again to where that was opened from.
    await click("player-queue");
    await click("now-playing-cover");
    console.info(SUITE, "cover opened", where());
    expect(where().album).toBe("First Light");
    expect(where().nowPlaying).toBe(0);
    await click("library-back");
    console.info(SUITE, "back to now playing", where());
    expect(where().nowPlaying).toBe(1);
    await click("library-back");
    console.info(SUITE, "back again", where());
    expect(where().nowPlaying).toBe(0);
    expect(where().album).toBe("First Light");
    await click("library-back");
    console.info(SUITE, "back home", where());
    expect(where().home).toBe(1);
  });

  // @req PAR-NAV-01
  // @req UX-SET-01
  // @req UX-SET-04[parrot] the common order, opening on Account with the plan and the storage used, one line per app.
  it("Settings has Badger's category rail in the common order: Account (Plan, storage used, Pair a device) first and open, then Manage offline content, General (language, Refresh), Help & feedback, About & updates (version, open source, credits)", async () => {
    await mount();
    expect(q("nav-account")).toHaveLength(0);
    await click("nav-settings");
    const rail = Array.from(container.querySelectorAll('[data-testid^="settings-nav-"]')).map((el) => el.getAttribute("data-testid"));
    console.info(SUITE, "settings rail", rail);
    expect(rail).toEqual(["settings-nav-account", "settings-nav-offline", "settings-nav-general", "settings-nav-support", "settings-nav-about"]);
    expect(q("settings-nav-account")[0]?.getAttribute("aria-current")).toBe("page");
    expect(q("library-plan")).toHaveLength(1);
    const storage = q("account-storage")[0];
    console.info(SUITE, "account storage", storage?.textContent);
    expect(window.parrot.getAccountStorage).toHaveBeenCalled();
    expect(storage?.textContent).toContain("Badger");
    expect(storage?.textContent).toContain("Parrot");
    expect(storage?.textContent).toContain("2.1 GB");
    // @req STOR-USE-01[parrot] Parrot's line opens on its albums, read only then.
    expect(window.parrot.getStorageByAlbum).not.toHaveBeenCalled();
    await click("account-storage-by-title-toggle");
    console.info(SUITE, "storage by album", q("account-storage-by-title")[0]?.textContent);
    expect(q("account-storage-title")).toHaveLength(1);
    expect(q("account-storage-title")[0]?.textContent).toContain("Meteora");
    expect(q("account-storage-title")[0]?.textContent).toContain("Linkin Park");
    expect(q("account-storage-everything-else")).toHaveLength(1);
    await click("settings-nav-general");
    for (const id of ["library-language", "library-refresh"]) expect(q(id)).toHaveLength(1);
    await click("library-refresh");
    expect(window.parrot.getLibrary).toHaveBeenLastCalledWith(true);
    await click("settings-nav-support");
    expect(q("library-feedback")).toHaveLength(1);
    // @req UX-SUP-05[parrot] @req REL-FAM-05[ci] the button opens the shared desktop form (@space/desktop-shell),
    // which sends through this window's bridge to main.
    await click("library-feedback");
    expect(q("feedback-dialog")).toHaveLength(1);
    const message = q("feedback-message")[0] as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(message, "shell feedback");
      message.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("feedback-send");
    console.info(SUITE, "feedback form", q("feedback-dialog")[0]?.textContent);
    expect(window.parrot.sendFeedback).toHaveBeenCalledWith({ message: "shell feedback" });
    expect(q("feedback-dialog")[0]?.textContent).toContain("Thanks, we got it.");
    await act(async () => [...q("feedback-dialog")[0]!.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click());
    expect(q("feedback-dialog")).toHaveLength(0);
    expect(q("settings-open-source")).toHaveLength(0);
    await click("settings-nav-about");
    // @req REL-UPD-05[parrot] the section opens on the installed version; the updater itself is tested in updates.test.tsx.
    expect(q("update-section")).toHaveLength(1);
    expect(q("settings-show-tour")).toHaveLength(1);
    // @req UX-SET-03[parrot] the open-source entry opens with the app's own licence and the link to its source code,
    // then the third-party code the app ships with its licence (Apple's ALAC decoder, Apache-2.0).
    const openSource = q("settings-open-source")[0];
    console.info(SUITE, "open source entry", openSource?.textContent);
    expect(openSource?.textContent).toMatch(/^Open-source software\s*Parrot is open source, under the GPL-3\.0 licence\. View the source code/);
    expect(openSource?.querySelector('[data-testid="open-source-link"]')?.getAttribute("href")).toBe("https://github.com/spacefleet-io/clients");
    expect(openSource?.textContent).toContain("Apache License 2.0");
    // @req UX-I18N-10[parrot] the language pickers' flag artwork is credited there too.
    expect(openSource?.textContent).toContain("Language flags: Noto Emoji artwork by Google, under the Apache License 2.0.");
    // @req UX-SET-02[parrot] @req META-SRC-09[parrot] the music data credits sit in the same place, the app's one credits
    // screen, as the metadata service sends them (main asks it for the window).
    expect(q("settings-credits")[0]?.textContent).toContain("Example Music Data");
    expect(window.parrot.sourceCredits).toHaveBeenCalledWith("parrot", "en");
    await click("settings-nav-account");
    expect(q("account-email")[0]?.textContent).toBe("Signed in as parrot-test@example.test");
    expect(q("library-plan")).toHaveLength(1);
    expect(q("library-pair-device")).toHaveLength(1);
    expect(q("settings-sign-out")).toHaveLength(1);
  });

  // @req PAR-NAV-01
  it("a finished or failed import lands in the notification tray", async () => {
    await mount();
    const listener = vi.mocked(window.parrot.onImportStatus).mock.calls[0]![0];
    await act(async () => listener({ running: false, phase: "failed", done: 0, total: 0, imported: 0, skipped: 0, failed: 0, error: "disk full" }));
    expect(q("nav-notifications-count")[0]?.textContent).toBe("1");
    await click("nav-notifications");
    console.info(SUITE, "tray", document.body.textContent?.includes("Import failed"));
    expect(document.body.textContent).toContain("Import failed");
    // The reason itself ("disk full") is on the import's card in the Jobs panel (UX-JOBS-01, import-jobs.test.tsx);
    // the strip that used to repeat it under the top bar is gone.
    expect(q("import-status")).toHaveLength(0);
  });
});
