/**
 * @test-id PARROT-TV-HOME-001
 * @level unit
 * @req PAR-TV-03[parrot-tv]
 * @why Chris 2026-11-30: the TV's "Jump back in" card is the phone's and the desktop's (PAR-HOME-01): the song that was
 *   playing as the title, its album and artist under it as links the remote can focus (they open the album and the
 *   artist pages), Resume at the time the song was left at, and no Shuffle. Resume puts the whole saved queue back on
 *   the player: the list in queued order with the restored song to start on (Previous goes back through the songs
 *   before it), the saved play order when shuffle was on, and repeat as it was. Nothing saved yet: "Start listening"
 *   with Play on the library's first album. The section is called as a function against a mocked React Native, with
 *   translation keys standing for the texts.
 */
import { describe, expect, it, vi } from "vitest";
import type { ListeningHistory, SavedQueue } from "@space/parrot-core";

const state = vi.hoisted(() => ({
  data: null as null | { albums: unknown[]; artists: unknown[]; songs: unknown[] },
  history: { version: 1, albums: [], artistPlays: {} } as ListeningHistory,
  savedQueue: null as unknown,
  played: [] as unknown[][],
  toggles: [] as string[],
  pushed: [] as unknown[],
  player: null as unknown,
}));
const log = (step: string, detail: unknown) => console.info(`[PARROT-TV-HOME-001] ${step}`, JSON.stringify(detail));

vi.mock("react-native", () => ({
  ScrollView: "ScrollView",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  Text: "Text",
  View: "View",
}));
vi.mock("lucide-react-native", () => ({ Pause: "Icon:Pause", Play: "Icon:Play" }));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: (scope: string) => ({
    info: (event: string, data?: unknown) => console.info(`[${scope}] ${event}`, JSON.stringify(data ?? {})),
    warn: (event: string, data?: unknown) => console.warn(`[${scope}] ${event}`, JSON.stringify(data ?? {})),
    error: (event: string, data?: unknown) => console.error(`[${scope}] ${event}`, JSON.stringify(data ?? {})),
    debug: () => undefined,
  }),
}));
vi.mock("@space/mobile-shell/components", () => ({ SkyCover: "SkyCover", useSkyScroll: () => ({}), MobileLibraryLoading: "MobileLibraryLoading" }));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number; time?: string }) =>
      options?.time !== undefined ? `${key}@${options.time}` : options?.count === undefined ? key : `${key}#${options.count}`,
  }),
}));
vi.mock("@space/mobile-shell/tv/TvPillButton", () => ({ TvPillButton: "TvPillButton" }));
vi.mock("@space/mobile-shell/tv/TvFocusable", () => ({ TvFocusable: "TvFocusable" }));
vi.mock("@space/mobile-shell/tv/TvText", () => ({ TvBody: "TvBody", TvEyebrow: "TvEyebrow", TvTitle: "TvTitle" }));
vi.mock("@space/mobile-shell/tv/TvCardRow", () => ({ TvCardRow: "TvCardRow" }));
vi.mock("@space/mobile-shell/tv/tokens", () => ({ TV_COLOR: {}, TV_SPACE: { screenX: 36, posterGap: 12 }, TV_TYPE: { hero: {} } }));
vi.mock("@space/mobile-shell/tv/layout", () => ({ tvHomeCardWidth: () => 100 }));
vi.mock("@space/mobile-shell/tv/tvScale", () => ({ useTvScale: () => 1, useTvStyles: <T,>(styles: T) => styles }));
vi.mock("../src/brand", () => ({ PARROT_MASCOT: 9 }));
vi.mock("../src/screens/art", () => ({ ParrotArt: "ParrotArt" }));
vi.mock("../src/tv/TvMusicParts", () => ({ TvAlbumCard: "TvAlbumCard", TvArtistCard: "TvArtistCard", TvWave: "TvWave", tvCardHeight: () => 140 }));
vi.mock("../src/tv/tvPages", () => ({
  useTvPages: () => ({ push: (page: unknown) => void state.pushed.push(page) }),
  useTvPlay: () => ({ play: async (...args: unknown[]) => (state.played.push(args), true), starting: null }),
}));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", error: null, version: 1 } }) }));
vi.mock("../src/state/useQuery", () => ({ useQuery: () => ({ data: state.data, error: null, loading: false, answered: true }) }));
vi.mock("../src/state/usePlayerState", () => ({ usePlayerState: () => state.player }));
vi.mock("../src/state/history", () => ({ useListeningHistory: () => state.history, useSavedQueue: () => state.savedQueue }));
vi.mock("../src/lib/library", () => ({ listAlbums: async () => [], listArtists: async () => [], listSongs: async () => [] }));
vi.mock("@space/mobile-audio-playback", () => ({
  AudioPlayback: {
    play: async () => void state.toggles.push("play"),
    pause: async () => void state.toggles.push("pause"),
    setRepeatMode: async (mode: string) => void state.toggles.push(`repeat:${mode}`),
  },
  showsPause: (s: { playWhenReady: boolean; suppressed: boolean; state: string }) => s.playWhenReady && !s.suppressed && s.state !== "ended",
}));

import { TvHomeSection } from "../src/tv/TvHomeSection";
import { nowPlayingTitles } from "../src/lib/nowPlaying";

type Element = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const all = (node: unknown, match: (el: Element) => boolean, out: Element[] = []): Element[] => {
  if (Array.isArray(node)) node.forEach((child) => all(child, match, out));
  else if (node && typeof node === "object") {
    const element = node as Element;
    if (match(element)) out.push(element);
    all(element.props?.children, match, out);
  }
  return out;
};
const byTestId = (node: unknown, id: string) => all(node, (el) => el.props?.testID === id)[0];
const textOf = (node: unknown): string =>
  typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : node && typeof node === "object" ? textOf((node as Element).props?.children) : "";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const albums = [
  { id: "alb-ht", title: "Hollow Signal", artistName: "Linnet Park", year: 2000, kind: "album", trackCount: 12, addedAt: 2 },
  { id: "alb-me", title: "Meltway", artistName: "Linnet Park", year: 2003, kind: "album", trackCount: 13, addedAt: 1 },
  { id: "alb-fm", title: "The Turning Tied", artistName: "Fern Minor", year: null, kind: "album", trackCount: 1, addedAt: 3 },
];
const artists = [
  { id: "art-fm", name: "Fern Minor", albumCount: 1, trackCount: 1 },
  { id: "art-lp", name: "Linnet Park", albumCount: 2, trackCount: 3 },
];
const songs = [
  { id: "t-nook", title: "Nook", albumId: "alb-me", albumTitle: "Meltway", artistId: "art-lp", artistName: "Linnet Park", disc: 1, number: 13, durationMs: 185_000 },
  { id: "t-end", title: "At the Gate", albumId: "alb-ht", albumTitle: "Hollow Signal", artistId: "art-lp", artistName: "Linnet Park", disc: 1, number: 8, durationMs: 216_000 },
  { id: "t-rem", title: "Remember the Harbor", albumId: "alb-fm", albumTitle: "The Turning Tied", artistId: "art-fm", artistName: "Fern Minor", disc: 1, number: 1, durationMs: 230_000 },
];
const render = () => TvHomeSection({ onSeeAll: () => undefined }) as unknown as Element;

describe("the TV's Jump back in card", () => {
  it("with a saved queue: the song as title, album and artist as remote links, no Shuffle, and Resume puts the queue back with its order", async () => {
    log("phase", "session:start");
    state.data = { albums, artists, songs };
    state.played = [];
    state.toggles = [];
    state.pushed = [];
    // Queued Remember the Harbor, At the Gate, Nook; shuffled into At the Gate, Nook, Remember the Harbor; on Nook.
    state.savedQueue = { version: 1, songs: ["t-end", "t-nook", "t-rem"], queued: [2, 0, 1], position: 1, shuffle: true, repeat: "all", positionMs: 61_000, savedAt: 5 } satisfies SavedQueue;
    const jump = byTestId(render(), "tv-home-jump")!;
    const album = byTestId(jump, "tv-home-jump-album")!;
    const artist = byTestId(jump, "tv-home-jump-artist")!;
    log("card", { title: textOf(byTestId(jump, "tv-home-jump-title")), detail: textOf(byTestId(jump, "tv-home-jump-detail")), resume: byTestId(jump, "tv-home-resume")!.props.label });
    expect(textOf(all(jump, (el) => el.type === "TvEyebrow")[0])).toBe("shell.home.jumpBackIn");
    expect(textOf(byTestId(jump, "tv-home-jump-title"))).toBe("Nook");
    expect(textOf(byTestId(jump, "tv-home-jump-detail"))).toBe("Meltway·Linnet Park");
    // Both are their own remote focus targets, read as links.
    expect(album.type).toBe("TvFocusable");
    expect(artist.type).toBe("TvFocusable");
    expect(album.props).toMatchObject({ accessibilityRole: "link", disabled: false });
    expect(artist.props).toMatchObject({ accessibilityRole: "link", disabled: false });
    expect(byTestId(jump, "tv-home-shuffle")).toBeUndefined();
    expect(all(jump, (el) => el.type === "TvPillButton")).toHaveLength(1);
    expect(byTestId(jump, "tv-home-resume")!.props).toMatchObject({ label: "shell.home.resume@1:01", icon: "Icon:Play" });
    expect(all(jump, (el) => el.type === "TvWave")[0]!.props.progress).toBeCloseTo(61_000 / 185_000, 5);

    (album.props.onPress as () => void)();
    (artist.props.onPress as () => void)();
    log("pages", state.pushed);
    expect(state.pushed).toEqual([
      { kind: "album", albumId: "alb-me" },
      { kind: "artist", artistId: "art-lp", name: "Linnet Park" },
    ]);

    (byTestId(jump, "tv-home-resume")!.props.onPress as () => void)();
    await flush();
    const [queue, index, cover, options] = state.played.at(-1) as [{ title: string }[], number, unknown, Record<string, unknown>];
    log("resume", { queue: queue.map((s) => s.title), index, options, toggles: state.toggles });
    expect(queue.map((s) => s.title)).toEqual(["Remember the Harbor", "At the Gate", "Nook"]);
    expect(index).toBe(2);
    expect(cover).toBeUndefined();
    expect(options).toEqual({ shuffle: true, order: [1, 2, 0], startPositionMs: 61_000 });
    expect(state.toggles).toEqual(["repeat:all"]);
    log("phase", "session:end");
  });

  // @req PAR-HOME-01
  // @bugfix @regression-proof Chris 2026-12-18: during playback the card was still called "Jump back in".
  it("is headed Now playing while its song plays, Jump back in once paused", () => {
    state.data = { albums, artists, songs };
    state.savedQueue = null;
    nowPlayingTitles.set("t-nook", { title: "Nook", artist: "Linnet Park", album: "Meltway", albumId: "alb-me" });
    const base = { mediaId: "t-nook", positionMs: 92_500, durationMs: 185_000, suppressed: false, state: "ready", index: 0, count: 2 };
    state.player = { ...base, playing: true, playWhenReady: true };
    const playing = textOf(all(byTestId(render(), "tv-home-jump")!, (el) => el.type === "TvEyebrow")[0]);
    state.player = { ...base, playing: false, playWhenReady: false };
    const paused = textOf(all(byTestId(render(), "tv-home-jump")!, (el) => el.type === "TvEyebrow")[0]);
    log("headings", { playing, paused });
    state.player = null;
    nowPlayingTitles.clear();
    expect([playing, paused]).toEqual(["shell.home.nowPlaying", "shell.home.jumpBackIn"]);
  });

  it("shuffle off: the list with the songs before the restored one, no order", async () => {
    state.data = { albums, artists, songs };
    state.played = [];
    state.toggles = [];
    state.savedQueue = { version: 1, songs: ["t-end", "t-nook", "t-rem"], queued: [0, 1, 2], position: 2, shuffle: false, repeat: "off", positionMs: 9_000, savedAt: 5 } satisfies SavedQueue;
    const jump = byTestId(render(), "tv-home-jump")!;
    expect(textOf(byTestId(jump, "tv-home-jump-title"))).toBe("Remember the Harbor");
    (byTestId(jump, "tv-home-resume")!.props.onPress as () => void)();
    await flush();
    const [queue, index, , options] = state.played.at(-1) as [{ title: string }[], number, unknown, Record<string, unknown>];
    log("resume", { queue: queue.map((s) => s.title), index, options });
    expect(queue.map((s) => s.title)).toEqual(["At the Gate", "Nook", "Remember the Harbor"]);
    expect(index).toBe(2);
    expect(options).toEqual({ shuffle: false, startPositionMs: 9_000 });
    expect(options.order).toBeUndefined();
    expect(state.toggles).toEqual(["repeat:off"]);
  });

  it("nothing saved or played: Start listening with Play on the library's first album, no links, no Shuffle", async () => {
    state.data = { albums, artists, songs };
    state.played = [];
    state.savedQueue = null;
    const jump = byTestId(render(), "tv-home-jump")!;
    log("start", { title: textOf(byTestId(jump, "tv-home-jump-title")), detail: textOf(byTestId(jump, "tv-home-jump-detail")) });
    expect(textOf(all(jump, (el) => el.type === "TvEyebrow")[0])).toBe("shell.home.startListening");
    expect(textOf(byTestId(jump, "tv-home-jump-title"))).toBe("Hollow Signal");
    expect(textOf(byTestId(jump, "tv-home-jump-detail"))).toBe("Linnet Park · 2000 · parrot.library.songs#12");
    expect(byTestId(jump, "tv-home-jump-album")).toBeUndefined();
    expect(byTestId(jump, "tv-home-shuffle")).toBeUndefined();
    expect(byTestId(jump, "tv-home-resume")!.props.label).toBe("player.controls.play");
    (byTestId(jump, "tv-home-resume")!.props.onPress as () => void)();
    await flush();
    const [queue, index, cover, options] = state.played.at(-1) as [{ title: string }[], number, { title: string }, Record<string, unknown>];
    expect(queue.map((s) => s.title)).toEqual(["At the Gate"]);
    expect(index).toBe(0);
    expect(cover.title).toBe("Hollow Signal");
    expect(options).toEqual({ shuffle: false, startPositionMs: 0 });
  });
});
