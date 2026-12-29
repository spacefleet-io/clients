/**
 * @test-id PARROT-TV-TIME-LEFT-001
 * @level component
 * @req PAR-TV-07[parrot-tv]
 * @req PAR-TV-08[parrot-tv]
 * @req PAR-TV-09[parrot-tv]
 * @why Chris (2026-12-29): the time left reads "2:19", with no minus sign before it. Now playing and Up next draw their
 *   times with one component, the full-screen lyrics draw their own.
 * @covers apps/parrot/mobile/src/tv/TvMusicParts.tsx apps/parrot/mobile/src/tv/TvLyricsPage.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Platform: { OS: "android", isTV: true },
  ScrollView: "ScrollView",
  StyleSheet: { create: <S,>(styles: S) => styles, hairlineWidth: 1, absoluteFill: {}, absoluteFillObject: {} },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 960, height: 540 }),
}));
vi.mock("lucide-react-native", () => ({ Heart: "Heart", ListMusic: "ListMusic", MicVocal: "MicVocal", Play: "Play", Shuffle: "Shuffle" }));
vi.mock("@space/mobile-shell/components", () => ({ SkyCover: "SkyCover" }));
vi.mock("@space/mobile-shell/logger", () => ({ scopeLogger: () => ({ debug: () => undefined, info: () => undefined }) }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@space/mobile-shell/tv/TvPillButton", () => ({ TvPillButton: "TvPillButton" }));
vi.mock("@space/mobile-shell/tv/TvCardRow", () => ({ TvCardRow: "TvCardRow" }));
vi.mock("@space/mobile-shell/tv/TvFocusable", () => ({ TvFocusable: "TvFocusable" }));
vi.mock("../screens/art", () => ({ ParrotArt: "ParrotArt", WaveBars: "WaveBars" }));
vi.mock("../screens/equalizer", () => ({ ParrotEqualizer: "ParrotEqualizer", PlayingBadge: "PlayingBadge" }));
vi.mock("@space/mobile-audio-playback", () => ({}));
vi.mock("../lib/playlists", () => ({ isLikedPlaylist: () => false }));
vi.mock("../lib/nowPlaying", () => ({ nowPlayingTitles: new Map() }));
vi.mock("../lib/playback", () => ({ setPlaybackShuffle: () => undefined }));
vi.mock("../state/usePlayerState", () => ({
  useNowPlaying: () => null,
  usePlayerState: () => ({ mediaId: "t1", positionMs: 61_000, durationMs: 200_000, playing: true, shuffle: false, repeat: "off" }),
}));
vi.mock("../state/usePlay", () => ({ usePlayWith: () => ({}) }));
vi.mock("../state/useTrackLyrics", () => ({ lyricsNoneText: () => "", useTrackLyrics: () => ({ view: { kind: "searching" }, searchAgain: () => undefined }) }));
vi.mock("./TvNowPlayingPage", () => ({ TvLikeButton: "TvLikeButton", TvTransport: "TvTransport" }));

import { TvLyricsPage } from "./TvLyricsPage";
import { TvTimes } from "./TvMusicParts";

let renderer: ReactTestRenderer | null = null;
const times = async (element: React.ReactElement) => {
  await act(async () => {
    renderer = create(element);
  });
  const shown = renderer!.root
    .findAll((node) => (node.type as unknown) === "Text")
    .map((node) => [node.props.children].flat().join(""))
    .filter((text) => /\d:\d\d$/.test(text));
  console.info("[PARROT-TV-TIME-LEFT-001] phase=drawn", JSON.stringify(shown));
  return shown;
};

describe("the time left on Parrot TV", () => {
  beforeAll(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
  });

  it("has no minus sign on Now playing and Up next", async () => {
    expect(await times(<TvTimes positionMs={61_000} durationMs={200_000} />)).toEqual(["1:01", "2:19"]);
  });

  it("stays at 0:00 when the position runs past the end", async () => {
    expect(await times(<TvTimes positionMs={250_000} durationMs={200_000} />)).toEqual(["4:10", "0:00"]);
  });

  it("has no minus sign on the full-screen lyrics", async () => {
    expect(await times(<TvLyricsPage />)).toEqual(["1:01", "2:19"]);
  });
});
