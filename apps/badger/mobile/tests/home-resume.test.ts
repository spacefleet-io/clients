/**
 * @test-id MOBILE-HOME-RESUME-001
 * @level component
 * @why Phone walk 2026-11-12: Resume on a show's Continue-watching card opened the title page instead of playing. It
 *   now plays the episode the card names (the last one played) at the saved position, as the TV does. Rendered with
 *   react-test-renderer; the store returns a show with two episodes, the last played being S1 E2.
 */
// @req UX-PHONE-01[badger-mobile]
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";

const ctl = vi.hoisted(() => {
  // Metro turns `require("../assets/mascot.webp")` into an image reference; plain node would parse the bytes as JS.
  const { extensions } = process.getBuiltinModule("node:module").createRequire(import.meta.url);
  extensions[".webp"] = (m: { exports: unknown }) => {
    m.exports = 1;
  };
  return { opened: [] as string[], navigated: [] as unknown[] };
});

const show = { id: "s", type: "tv", title: "Show", backdropPath: "/b.jpg", posterPath: "/p.jpg", progressPct: 40 };
const episode = (id: string, n: number) => ({ id, seasonNumber: 1, episodeNumber: n, name: `E${n}` });
const file = (id: string, n: number) => ({ id, season: 1, episode: n });

vi.mock("react-native", () => ({
  Dimensions: { get: () => ({ width: 390, height: 800 }) },
  Image: "Image",
  Linking: { openURL: async (url: string) => void ctl.opened.push(url) },
  Pressable: "Pressable",
  RefreshControl: "RefreshControl",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: "Text",
  View: "View",
}));
vi.mock("lucide-react-native", () => ({
  Download: "DownloadIcon",
  Headphones: "HeadphonesIcon",
  MonitorSmartphone: "MonitorSmartphoneIcon",
  MousePointerClick: "MousePointerClickIcon",
  Sparkles: "SparklesIcon",
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: (...args: unknown[]) => void ctl.navigated.push(args) }),
}));
vi.mock("@space/mobile-shell/components", async () => {
  // The real shared screen, so the test sees its texts and testIDs; the barrel would pull in every shell component.
  const shared = await import("@space/mobile-shell/empty-library");
  return { MobileEmptyLibrary: shared.MobileEmptyLibrary, MobileEmptyLibraryAction: shared.MobileEmptyLibraryAction, useSkyScroll: () => ({}) };
});
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "fr" } }) }));
vi.mock("../src/store/library", () => ({
  useLibraryData: () => ({ media: [show] }),
  useLibraryStatus: () => ({ settled: true, error: null, refresh: async () => undefined }),
  useLibraryActions: () => ({
    getMediaDetails: async () => ({
      ...show,
      episodes: [episode("e1", 1), episode("e2", 2)],
      files: [file("f1", 1), file("f2", 2)],
    }),
    // The synced resume points, saved on the computer: this phone never played the show.
    getEpisodeResumeMap: async () => ({
      e1: { progressPct: 99, positionSeconds: 2950, durationSeconds: 3000, updatedAt: "2026-12-03T21:00:00Z" },
      e2: { progressPct: 40, positionSeconds: 1200, durationSeconds: 3000, updatedAt: "2026-12-04T09:30:00Z" },
    }),
  }),
}));
vi.mock("../src/components/PosterRail", () => ({ PosterRail: "PosterRail" }));
vi.mock("../src/components/ContinueHero", () => ({ ContinueHero: "ContinueHero" }));
vi.mock("../src/lib/useHomeRails", () => ({ useHomeRails: () => [] }));
vi.mock("../src/lib/phoneHome", () => ({ phoneHomeLayout: () => ({ hero: show, rails: [] }), seeAllTarget: () => ({ tab: "library", scope: "movies" }) }));
vi.mock("@space/mobile-shell/pull-to-refresh", () => ({
  usePullToRefresh: () => ({ refreshing: false, onRefresh: () => undefined }),
  usePullRefreshScroll: (_pull: unknown, scroll: unknown) => scroll,
}));
vi.mock("../src/theme/theme", () => {
  const anyKey = new Proxy({}, { get: () => "x" });
  return { theme: { colors: anyKey, font: new Proxy({}, { get: () => anyKey }), accentTextHex: "#000" } };
});

import { HomeScreen } from "../src/screens/HomeScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("Home's Continue-watching Resume", () => {
  /**
   * @bugfix @regression-proof @req UX-PHONE-01 @req PLAY-RESUME-03
   * Chris, 2026-12-04: "Resume isn't device specific". The phone resumed the episode last played on the phone (a
   * device-local hint), so an episode watched on the computer never showed here. The target now comes from the
   * synced resume points.
   */
  it("on a show plays the episode left part-watched on another device, at its saved position", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(React.createElement(HomeScreen));
    });
    const hero = renderer.root.find((node) => (node.type as unknown) === "ContinueHero");
    await act(async () => {
      hero.props.onResume(show);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    console.info("[MOBILE-HOME-RESUME-001] navigated", JSON.stringify(ctl.navigated));
    expect(ctl.navigated).toEqual([
      ["Player", { mediaId: "s", episodeId: "e2", backdropPath: "/b.jpg", posterPath: "/p.jpg", startAt: "resume" }],
    ]);
  });
});
