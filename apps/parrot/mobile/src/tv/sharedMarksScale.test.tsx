/**
 * @test-id PARROT-TV-SHARED-SCALE-001
 * @level component
 * @bugfix @regression-proof
 * @why Parrot's playing marks and waves are the phone's, sized for a 960x540 TV. Apple TV reports 1920x1080 points for
 *   the same screen, so the green bars, the round playing badge, the wave's rounded ends and the ring around the
 *   playing album were drawn at half size there (#8003). Each is drawn in both windows: Apple TV's has to be Android
 *   TV's with every length doubled.
 * @covers apps/parrot/mobile/src/screens/equalizer.tsx apps/parrot/mobile/src/screens/art.tsx
 *   apps/parrot/mobile/src/tv/TvMusicParts.tsx apps/parrot/mobile/src/tv/TvAlbumPage.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ANDROID_TV_WINDOW, APPLE_TV_WINDOW, countLengths, drawnTree, twiceTree } from "../../../../../packages/mobile-shell/tests/tv-scale-kit";

const screen = vi.hoisted(() => ({ window: { width: 960, height: 540 } }));

vi.mock("react-native", () => {
  // Prototype methods: two values at rest compare equal, whatever tree they come from.
  class Value {
    constructor(public value: number) {}
    setValue(next: number) {
      this.value = next;
    }
    interpolate({ outputRange }: { outputRange: unknown[] }) {
      return outputRange[0];
    }
  }
  return {
    AccessibilityInfo: { isReduceMotionEnabled: () => new Promise(() => undefined), addEventListener: () => ({ remove: () => undefined }) },
    Animated: { Value, View: "AnimatedView", timing: () => ({}), loop: () => ({ start: () => undefined, stop: () => undefined }) },
    Easing: { linear: (t: number) => t },
    FlatList: "FlatList",
    Image: "Image",
    Platform: { OS: "android", isTV: true },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: <S,>(styles: S) => styles, hairlineWidth: 1, absoluteFill: {}, absoluteFillObject: {} },
    Text: "Text",
    TVFocusGuideView: "TVFocusGuideView",
    View: "View",
    useWindowDimensions: () => screen.window,
  };
});
vi.mock("react-native-svg", () => ({ default: "Svg", Circle: "Circle", Defs: "Defs", LinearGradient: "LinearGradient", Rect: "Rect", Stop: "Stop" }));
vi.mock("lucide-react-native", () => ({ Heart: "Heart", ListMusic: "ListMusic", Play: "Play", Shuffle: "Shuffle" }));
vi.mock("@space/mobile-shell/components", () => ({ MobileSkeletonPulse: "MobileSkeletonPulse", SkyCover: "SkyCover", useSkyScroll: () => ({}) }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@space/mobile-shell/tv/TvPillButton", () => ({ TvPillButton: "TvPillButton" }));
vi.mock("@space/mobile-shell/tv/TvCardRow", () => ({ TvCardRow: "TvCardRow" }));
vi.mock("@space/mobile-shell/tv/TvFocusable", () => ({ TvFocusable: "TvFocusable" }));
vi.mock("../lib/covers", () => ({ phoneCoverFace: () => null, phoneCoverSource: () => null }));
vi.mock("../lib/playlists", () => ({ isLikedPlaylist: () => false }));
vi.mock("../state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, localChanges: 0 }) }));
vi.mock("../state/usePlayerState", () => ({ useNowPlaying: () => ({ albumId: "al-1", trackId: "t1" }), usePlayerState: () => null }));
vi.mock("../state/usePlay", () => ({ usePlayWith: () => ({ play: async () => undefined, starting: null }) }));
vi.mock("../lib/library", () => ({
  albumHeader: async () => ({ title: "Blue", artistName: "Nova", year: 2020 }),
  listAlbumTracks: async () => [{ id: "t1", title: "One", albumId: "al-1", durationMs: 1000, number: 1 }],
  listAlbumTracklist: async () => null,
  listPlaylistSongs: async () => [],
  playlistExists: async () => true,
}));

import { PARROT_ART_RING, WaveBars } from "../screens/art";
import { ParrotEqualizer, PlayingBadge } from "../screens/equalizer";
import { TvAlbumPage } from "./TvAlbumPage";
import { TvPlayingBars } from "./TvMusicParts";
import { TvPagesContext } from "./tvPages";

const T = "[PARROT-TV-SHARED-SCALE-001]";
type Window = { width: number; height: number };
const factor = (window: Window) => window.height / ANDROID_TV_WINDOW.height;

/** `size` and `height` come from the TV screen, which scales them itself. */
const cases: Array<[string, (scale: number) => React.ReactElement]> = [
  ["the playing bars", () => <ParrotEqualizer animated />],
  ["the playing bars of a song row", () => <TvPlayingBars animated />],
  ["the smallest playing badge", (scale) => <PlayingBadge size={60 * scale} animated={false} />],
  ["the largest playing badge", (scale) => <PlayingBadge size={400 * scale} animated={false} />],
  ["the wave", (scale) => <WaveBars seed="t1" progress={0.5} bars={24} height={20 * scale} />],
  ["a wave so low that its bars are at their minimum", (scale) => <WaveBars seed="t1" progress={0.5} bars={24} height={2 * scale} />],
];

let renderer: ReactTestRenderer | null = null;
const mount = async (element: React.ReactElement, window: Window) => {
  screen.window = window;
  await act(async () => {
    renderer = create(element);
  });
  return renderer!;
};
const unmount = () => {
  act(() => renderer?.unmount());
  renderer = null;
};
const draw = async (element: React.ReactElement, window: Window) => {
  const tree = drawnTree(await mount(element, window));
  unmount();
  return tree;
};

describe("Parrot's shared marks on Apple TV", () => {
  beforeAll(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });
  afterEach(unmount);

  it.each(cases)("draws %s at twice Android TV's sizes", async (name, element) => {
    const androidTv = await draw(element(factor(ANDROID_TV_WINDOW)), ANDROID_TV_WINDOW);
    const appleTv = await draw(element(factor(APPLE_TV_WINDOW)), APPLE_TV_WINDOW);
    const lengths = countLengths(androidTv);
    console.info(`${T} phase=drawn`, JSON.stringify({ name, lengths }));
    expect(lengths).toBeGreaterThan(0);
    expect(appleTv).toEqual(twiceTree(androidTv));
  });

  it("draws the ring around the playing album's cover twice as thick", async () => {
    const ring = async (window: Window) => {
      const page = await mount(
        <TvPagesContext.Provider value={{ push: () => undefined, pop: () => undefined }}>
          <TvAlbumPage source={{ kind: "album", albumId: "al-1" }} shown />
        </TvPagesContext.Provider>,
        window,
      );
      const widths = page.root
        .findAll((node) => typeof (node.type as unknown) === "string")
        .map((node) => Object.assign({}, ...[node.props.style].flat(Infinity).filter((style) => style && typeof style === "object")) as { borderWidth?: number })
        .flatMap((style) => (style.borderWidth ? [style.borderWidth] : []));
      unmount();
      return widths;
    };
    const androidTv = await ring(ANDROID_TV_WINDOW);
    const appleTv = await ring(APPLE_TV_WINDOW);
    console.info(`${T} phase=ring`, JSON.stringify({ androidTv, appleTv }));
    expect(androidTv).toContain(PARROT_ART_RING);
    expect(appleTv).toEqual(androidTv.map((width) => width * 2));
  });
});
