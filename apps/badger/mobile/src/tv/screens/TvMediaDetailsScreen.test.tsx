/**
 * @test-id TV-DETAILS-RESUME-001
 * @level component
 * @why A show's Play button on the TV details offers the show's episode to resume ("Resume S1E02"), picked from the
 *   synced resume points (PLAY-RESUME-03: under the profile's Play button rule). Back from the player, the details
 *   screen is the same instance (it only regains focus), and it read the points on mount only: after finishing E1 and
 *   watching E2 past both resume thresholds, Play still offered the episode played before it (seen on the Apple TV
 *   simulator 2026-10-23: "Resume S1E01" after E2 stopped at 304 s). Rendered with react-test-renderer: react-native is
 *   replaced by host-element stand-ins, the library and its synced resume points by fakes.
 *
 * @bugfix @regression-proof
 * @req PLAY-RESUME-01[badger-tv]
 * @req PLAT-TV-02[badger-tv]
 * @req UX-TV-06[badger-tv]
 * @req LIB-OPS-05[badger-tv]
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, initI18n } from "@space/mobile-shell/i18n";
import { getStorageUnitBase, setStorageUnitBase } from "@space/shared/format";
import type { MediaDetails, MediaFormat } from "@space/shared/libraryTypes";
import type { EpisodeResume } from "@space/shared/playbackResume";
import type { SubtitleFetchCandidate, SubtitleFetchRequest } from "@space/shared/subtitleFetch";
import { subtitlePickPatch } from "@space/shared/trackPrefs";
import { bumpLibraryRevision } from "../../lib/libraryRevision";
import { TV_FOCUS, tvFocusRing } from "@space/mobile-shell/tv/tokens";
import { setCurrentTvSection } from "@space/mobile-shell/tv/tvSection";
import type * as TvSectionModule from "@space/mobile-shell/tv/tvSection";
import { TV_DETAILS_POSTER_WIDTH, TvMediaDetailsScreen } from "./TvMediaDetailsScreen";

const DURATION = 13698;

const ctl = vi.hoisted(() => ({
  mediaId: "show-1",
  resume: {} as Record<string, unknown>,
  focusListeners: [] as Array<() => void>,
  transitionListeners: [] as Array<(event: { data: { closing: boolean } }) => void>,
  backListeners: [] as Array<() => boolean>,
  details: {} as Record<string, unknown>,
  library: null as unknown,
  navigated: [] as Array<{ name: string; params: unknown }>,
  wentBack: 0,
  openedUrls: [] as string[],
  focused: [] as string[],
  /** How often a scroll view was sent to its end. */
  scrolledToEnd: 0,
  failingUrls: new Set<string>(),
  youtubeAppInstalled: true,
  /** Android packages reported as installed by `isAndroidAppInstalled`. */
  androidInstalledPackages: new Set<string>(["com.google.android.youtube.tv"]),
  androidCheckedPackages: [] as string[],
  androidOpenedAppUris: [] as Array<{ pkg: string; uri: string }>,
  androidOpenedStores: [] as string[],
  androidOpenAppFails: false,
  androidOpenStoreFails: false,
  /** What the screen registered on AppState "change": the app leaving and coming back. */
  appStateListeners: [] as Array<(state: string) => void>,
  queriedUrls: [] as string[],
  os: "android" as "android" | "ios",
  warmed: [] as Array<{ token: string | null; mediaId: string; episodeId: string | null }>,
  token: null as string | null,
  /** the catalog's synopsis per language ("de", "en", …), what the metadata service answers (LIB-LANG-01). */
  catalogOverviews: {} as Record<string, string>,
  askedOverviews: [] as string[],
  /** the catalog's episodes per language, what the metadata service's tv details answer carries (LIB-LANG-01). */
  catalogEpisodes: {} as Record<string, Array<{ seasonNumber: number; episodeNumber: number; name: string | null; overview: string | null }>>,
  askedEpisodes: [] as string[],
  /** The library rows "More like this" picks from (UX-TV-40). */
  media: [] as unknown[],
  playlists: [] as Array<{ id: string; name: string }>,
  contains: {} as Record<string, boolean>,
  toggled: [] as string[],
  sections: [] as string[],
  /** The `file://` URL the image hook answers for a backdrop path (null: not on disk). */
  backdropUrl: null as string | null,
  /** Every `deleteSeason(mediaId, seasonNumber)` the screen asked the library for (LIB-OPS-05). */
  seasonDeletes: [] as Array<{ mediaId: string; seasonNumber: number }>,
  seasonDeleteError: null as Error | null,
  detailsReads: 0,
  online: true,
  /** What the metadata service answers a subtitle search with (PLAY-SUBGET-01). */
  searchSubtitles: null as null | ((request: unknown) => Promise<unknown>),
  subtitleSearches: [] as unknown[],
  subtitleDownloads: [] as number[],
  /** Every vault write of "Get subtitles", in order. */
  stored: [] as Array<{ call: string; args: unknown[] }>,
}));

vi.mock("react-native", async () => {
  const host = (name: string) => name;
  return {
    ...(await import("../../../tests/setup/reactNativeMock")).reactNativeBase(),
    View: host("View"),
    Text: host("Text"),
    Image: host("Image"),
    ScrollView: host("ScrollView"),
    ActivityIndicator: host("ActivityIndicator"),
    Pressable: host("Pressable"),
    TVFocusGuideView: host("TVFocusGuideView"),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFillObject: {}, absoluteFill: {} },
    Platform: {
      isTV: true,
      get OS() {
        return ctl.os;
      },
      constants: {},
    },
    BackHandler: {
      addEventListener: (_name: string, listener: () => boolean) => {
        ctl.backListeners.push(listener);
        return { remove: () => ctl.backListeners.splice(ctl.backListeners.indexOf(listener), 1) };
      },
    },
    AppState: {
      currentState: "active",
      addEventListener: (_name: string, listener: (state: string) => void) => {
        ctl.appStateListeners.push(listener);
        return { remove: () => ctl.appStateListeners.splice(ctl.appStateListeners.indexOf(listener), 1) };
      },
    },
    Linking: {
      openURL: async (url: string) => {
        ctl.openedUrls.push(url);
        if (ctl.failingUrls.has(url)) throw new Error(`No activity for ${url}`);
      },
      canOpenURL: async (url: string) => {
        ctl.queriedUrls.push(url);
        return ctl.youtubeAppInstalled;
      },
    },
    useWindowDimensions: () => ({ width: 960, height: 540 }),
  };
});
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Defs: "Defs",
  G: "G",
  Image: "SvgImage",
  LinearGradient: "LinearGradient",
  Mask: "Mask",
  Path: "Path",
  Rect: "Rect",
  Stop: "Stop",
}));
vi.mock("lucide-react-native", () => ({
  ArrowLeft: "ArrowLeftIcon",
  Captions: "CaptionsIcon",
  Check: "CheckIcon",
  ChevronLeft: "ChevronLeftIcon",
  ChevronRight: "ChevronRightIcon",
  Clapperboard: "ClapperboardIcon",
  Ellipsis: "EllipsisIcon",
  Film: "FilmIcon",
  Home: "HomeIcon",
  Library: "LibraryIcon",
  ListPlus: "ListPlusIcon",
  Play: "PlayIcon",
  RotateCw: "RotateCwIcon",
  Search: "SearchIcon",
  Settings: "SettingsIcon",
  Tag: "TagIcon",
  Tv: "TvIcon",
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));
vi.mock("@space/mobile-media-proxy/app-info", () => ({
  isAndroidAppInstalled: async (pkg: string) => {
    ctl.androidCheckedPackages.push(pkg);
    return ctl.androidInstalledPackages.has(pkg);
  },
  openAndroidAppUri: async (pkg: string, uri: string) => {
    ctl.androidOpenedAppUris.push({ pkg, uri });
    return !ctl.androidOpenAppFails;
  },
  openAndroidStoreListing: async (pkg: string) => {
    ctl.androidOpenedStores.push(pkg);
    return !ctl.androidOpenStoreFails;
  },
}));
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/i18n")>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { get language() { return actual.getCurrentLanguage(); } } }) };
});
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: (name: string, params: unknown) => ctl.navigated.push({ name, params }),
    canGoBack: () => true,
    reset: () => undefined,
    push: (name: string, params: unknown) => ctl.navigated.push({ name: `push:${name}`, params }),
    goBack: () => {
      ctl.wentBack += 1;
    },
    addListener: (name: string, listener: () => void) => {
      if (name === "transitionEnd") {
        ctl.transitionListeners.push(listener);
        return () => {
          ctl.transitionListeners = ctl.transitionListeners.filter((entry) => entry !== listener);
        };
      }
      if (name !== "focus") return () => undefined;
      ctl.focusListeners.push(listener);
      return () => ctl.focusListeners.splice(ctl.focusListeners.indexOf(listener), 1);
    },
  }),
  useRoute: () => ({ params: { mediaId: ctl.mediaId } }),
}));
vi.mock("../../lib/useMediaImage", () => ({
  useMediaImageSource: (path: string | null, kind: string) =>
    kind === "backdrop" && path && ctl.backdropUrl ? { kind: "url", url: ctl.backdropUrl } : { kind: "none" },
}));
vi.mock("../../lib/artworkReread", () => ({ reportArtworkDrawFailed: () => undefined }));
vi.mock("../../components/MediaArtwork", () => ({ MediaArtwork: () => null }));
vi.mock("@space/mobile-shell/tv/TvFocusable", () => ({ TvFocusable: "TvFocusable", FOCUS_SCALE: 1.05 }));
vi.mock("@space/mobile-shell/tv/TvListDialog", () => ({ TvListDialog: "TvListDialog" }));
vi.mock("../components/TvPosterCard", () => ({ TvPosterCard: "TvPosterCard", tvPosterCardHeight: () => 132 }));
vi.mock("../ui/BadgerTvTopBar", () => ({ BadgerTvTopBar: "TvTopBar" }));
vi.mock("@space/mobile-shell/tv/TvTopBar", () => ({ TvTopBar: "TvTopBar", tvBrowseTabs: () => [], TV_SETTINGS_TAB: "settings" }));
vi.mock("@space/mobile-shell/tv/TvSky", () => ({ TvSky: "TvSky" }));
vi.mock("@space/mobile-shell/tv/TvRow", () => ({ TvRow: "TvRow", TvRowList: "TvRowList", TvToggle: "TvToggle" }));
vi.mock("@space/mobile-shell/tv/tvSection", async (importOriginal) => {
  const actual = await importOriginal<typeof TvSectionModule>();
  return {
    ...actual,
    requestTvSection: (section: string) => {
      ctl.sections.push(section);
    },
  };
});
vi.mock("../../lib/usePlaylistMembership", () => ({
  usePlaylistMembership: () => ({
    playlists: ctl.playlists,
    contains: ctl.contains,
    toggle: async (id: string) => {
      ctl.toggled.push(id);
    },
  }),
}));
vi.mock("../../store/library", () => ({
  useLibraryActions: () => ctl.library,
  useLibraryStatus: () => ctl.library,
  useLibraryData: () => ({ media: ctl.media, playlists: ctl.playlists }),
}));
vi.mock("../../store/auth", () => ({ useAuth: () => ({ token: ctl.token }) }));
vi.mock("../../lib/metadata/runtime", () => ({
  fetchOverview: async (type: string, id: number, language: string) => {
    ctl.askedOverviews.push(`${type}:${id}:${language}`);
    return ctl.catalogOverviews[language] ?? null;
  },
  fetchEpisodes: async (id: number, language: string) => {
    ctl.askedEpisodes.push(`${id}:${language}`);
    return ctl.catalogEpisodes[language] ?? [];
  },
  metadataClient: {
    subtitles: async (request: unknown) => {
      ctl.subtitleSearches.push(request);
      return ctl.searchSubtitles?.(request);
    },
    subtitleFile: async (fileId: number) => {
      ctl.subtitleDownloads.push(fileId);
      return { format: "srt", content: "1\n00:00:01,000 --> 00:00:02,000\nBonjour\n" };
    },
  },
}));
vi.mock("../../lib/networkListener", () => ({ useNetworkOnline: () => ctl.online }));
vi.mock("../../lib/playback/playStartWarm", () => ({
  warmPlayStart: (input: { token: string | null; mediaId: string; episodeId: string | null }) => {
    ctl.warmed.push({ token: input.token, mediaId: input.mediaId, episodeId: input.episodeId });
  },
}));

const episode = (id: string, episodeNumber: number, seasonNumber = 1) => ({
  id,
  seasonNumber,
  episodeNumber,
  name: `Episode ${episodeNumber}`,
  overview: `Synopsis of episode ${episodeNumber}.`,
  stillPath: null,
  airDate: "2022-02-18",
});

const season = (seasonNumber: number, episodeCount: number) => ({
  id: `season-${seasonNumber}`,
  seasonNumber,
  name: seasonNumber === 0 ? "Specials" : `Season ${seasonNumber}`,
  overview: null,
  posterPath: null,
  episodeCount,
  airDate: "2022-02-18",
});

const format = (id: string, fileId: string, quality: string, codec: string, extra: Partial<MediaFormat> = {}) => ({
  id,
  mediaId: "x",
  fileId,
  quality,
  codec,
  codecString: null,
  bitrateKbps: null,
  sizeMb: 2200,
  initKey: null,
  initSize: null,
  durationSeconds: 3120,
  totalSize: null,
  chunks: [],
  isSource: false,
  ...extra,
});

const track = (id: string, label: string, scope: { fileId?: string; episodeId?: string }, language = "en") => ({
  id,
  mediaId: "x",
  fileId: scope.fileId ?? null,
  episodeId: scope.episodeId ?? null,
  language,
  label,
  isDefault: false,
  source: "ingest",
  codec: null,
  initKey: null,
  initSize: null,
  durationSeconds: null,
  totalSize: null,
  chunks: [],
  objectKey: null,
  format: "vtt",
  createdAt: "2026-10-01T00:00:00Z",
});

const cast = [
  { id: "c1", personId: "p1", catalogId: null, name: "Adam Scott", role: "Mark", profilePath: null },
  { id: "c2", personId: "p2", catalogId: null, name: "Britt Lower", role: "Helly", profilePath: null },
];

const show = {
  id: "show-1",
  type: "tv",
  title: "Game of Thrones",
  year: "2011",
  rating: 8.4,
  originalLanguage: "en",
  addedAt: "2026-10-25T10:00:00Z",
  overview: "Nine noble families fight for control.",
  genres: [],
  cast,
  trailers: [],
  seasons: [season(1, 2)],
  episodes: [episode("e1", 1), episode("e2", 2)],
  files: [
    { id: "f1", season: 1, episode: 1 },
    { id: "f2", season: 1, episode: 2 },
  ],
  formats: [
    format("e1-1080", "f1", "1080p", "h264", { isSource: true }),
    format("e1-720", "f1", "720p", "h264"),
    format("e2-2160", "f2", "2160p", "hevc", { isSource: true, codecString: "dvh1.05.06", sizeMb: 8090 }),
    format("e2-1080", "f2", "1080p", "h264"),
  ],
  audioTracks: [track("a1", "English 5.1", { episodeId: "e1" }), track("a2", "English 5.1 Atmos", { episodeId: "e2" })],
  subtitleTracks: [track("s2", "French", { episodeId: "e2" }, "fr")],
  progressPct: 0,
} as unknown as MediaDetails;

/**
 * Like a long-running sitcom in a real library: the catalog knows the specials and three seasons, the library has files for S1E1 and S1E2
 * only. Season 2 has episodes but no file; season 3 has none listed yet.
 */
const partialShow = {
  ...show,
  id: "show-2",
  title: "Harbour Lights",
  seasons: [season(0, 1), season(1, 3), season(2, 2), season(3, 0)],
  episodes: [episode("x1", 1, 0), episode("e1", 1), episode("e2", 2), episode("e3", 3), episode("f1", 1, 2), episode("f2", 2, 2)],
} as unknown as MediaDetails;

const movie = {
  id: "movie-1",
  type: "movie",
  title: "The Orchard House",
  year: "2005",
  rating: 7.8,
  originalLanguage: "en",
  addedAt: "2026-10-25T10:00:00Z",
  overview: "A retired gardener and her estranged son spend one last summer saving the family orchard.",
  genres: [],
  cast,
  trailers: [{ provider: "youtube", key: "abcDEF12345", name: "Trailer", language: "en" }],
  seasons: [],
  episodes: [],
  files: [{ id: "mf", season: null, episode: null }],
  formats: [
    format("m-720", "mf", "720p", "h264", { sizeMb: 1200, durationSeconds: 7740 }),
    format("m-src", "mf", "2160p", "hevc", { isSource: true, codecString: "dvh1.05.06", sizeMb: 18841.6, durationSeconds: 7740 }),
    format("m-1080", "mf", "1080p", "h264", { durationSeconds: 7740 }),
  ],
  audioTracks: [track("ma1", "English 5.1", { fileId: "mf" }), track("ma2", "French 5.1", { fileId: "mf" }, "fr")],
  subtitleTracks: [track("ms1", "English SDH", { fileId: "mf" })],
  progressPct: 40,
} as unknown as MediaDetails;

/** A synced resume point, as any device saved it (`episode_resume_v1`); `updatedAt` is when it was saved. */
const watched = (positionSeconds: number, updatedAt = "2026-10-23T10:00:00Z"): EpisodeResume => ({
  progressPct: (positionSeconds / DURATION) * 100,
  positionSeconds,
  durationSeconds: DURATION,
  updatedAt,
});

const byId = (renderer: ReactTestRenderer, testID: string): ReactTestInstance[] =>
  renderer.root.findAll((node) => node.props.testID === testID && typeof node.type === "string");
const one = (renderer: ReactTestRenderer, testID: string): ReactTestInstance => {
  const found = byId(renderer, testID);
  if (found.length !== 1) throw new Error(`expected one ${testID}, found ${found.length}`);
  return found[0]!;
};
const playLabel = (renderer: ReactTestRenderer): string => one(renderer, "tv-details-play").props.accessibilityLabel as string;
/** Every string the tree renders (text, labels, test ids): what the TV could show or read out. */
const allText = (renderer: ReactTestRenderer): string => JSON.stringify(renderer.toJSON());
const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
const tabIds = (renderer: ReactTestRenderer): string[] =>
  renderer.root
    .findAll((node) => typeof node.props.testID === "string" && node.props.testID.startsWith("tv-details-tab-") && typeof node.type === "string")
    .map((node) => (node.props.testID as string).replace("tv-details-tab-", ""));

/** Let the screen's async loads (details, last-played episode, episode progress) land. */
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

/** Native views stand in as objects that record a focus request, so callback refs and focus guides can be checked. */
const render = async (mediaId: string): Promise<ReactTestRenderer> => {
  ctl.mediaId = mediaId;
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<TvMediaDetailsScreen />, {
      createNodeMock: (element) => {
        const props: unknown = element.props;
        const testID = props && typeof props === "object" && "testID" in props && typeof props.testID === "string" ? props.testID : undefined;
        return { testID, requestTVFocus: () => ctl.focused.push(String(testID)), scrollToEnd: () => (ctl.scrolledToEnd += 1) };
      },
    });
  });
  await settle();
  return renderer;
};

beforeAll(async () => {
  await initI18n("en");
  // The format sizes below are written for 1024-based units ("18.4 GB" for 18841.6 MiB); the TV's own 1000-based
  // reading is tested in detailsMedia.test.ts (STOR-UNIT-01).
  setStorageUnitBase(1024);
  console.info("[TvMediaDetailsScreen] storage unit base", getStorageUnitBase());
  ctl.details = { "show-1": show, "show-2": partialShow, "movie-1": movie };
  ctl.library = {
    getEpisodeResumeMap: async () => ctl.resume,
    awaitDatasetReady: async () => undefined,
    datasetStatus: { metadata: true },
    getMediaDetails: async (id: string) => {
      ctl.detailsReads += 1;
      return ctl.details[id] ?? null;
    },
    deleteMedia: async () => undefined,
    deleteSeason: async (mediaId: string, seasonNumber: number) => {
      ctl.seasonDeletes.push({ mediaId, seasonNumber });
      if (ctl.seasonDeleteError) throw ctl.seasonDeleteError;
    },
    uploadSubtitleContent: async (...args: unknown[]) => {
      ctl.stored.push({ call: "upload", args });
      return "obj-new";
    },
    addSubtitleTrack: async (...args: unknown[]) => {
      ctl.stored.push({ call: "addTrack", args });
      return "track-new";
    },
    setTrackPrefs: async (...args: unknown[]) => {
      ctl.stored.push({ call: "prefs", args });
    },
    writeSetting: async (...args: unknown[]) => {
      ctl.stored.push({ call: "setting", args });
    },
    removeSubtitleTrack: async () => undefined,
    subtitleObjectInUse: async () => false,
    deleteStoredObjects: async () => undefined,
  };
});

beforeEach(() => {
  ctl.focusListeners.length = 0;
  ctl.backListeners.length = 0;
  ctl.appStateListeners.length = 0;
  ctl.navigated.length = 0;
  ctl.openedUrls.length = 0;
  ctl.focused.length = 0;
  ctl.failingUrls.clear();
  ctl.youtubeAppInstalled = true;
  ctl.androidInstalledPackages = new Set(["com.google.android.youtube.tv"]);
  ctl.androidCheckedPackages.length = 0;
  ctl.androidOpenedAppUris.length = 0;
  ctl.androidOpenedStores.length = 0;
  ctl.androidOpenAppFails = false;
  ctl.androidOpenStoreFails = false;
  ctl.queriedUrls.length = 0;
  ctl.os = "android";
  ctl.resume = {};
  ctl.warmed.length = 0;
  ctl.media = [];
  ctl.playlists = [];
  ctl.contains = {};
  ctl.toggled.length = 0;
  ctl.sections.length = 0;
  ctl.seasonDeletes.length = 0;
  ctl.seasonDeleteError = null;
  ctl.online = true;
  ctl.searchSubtitles = null;
  ctl.subtitleSearches.length = 0;
  ctl.subtitleDownloads.length = 0;
  ctl.stored.length = 0;
});

describe("TV details Play button after the player (TV-DETAILS-RESUME-001)", () => {
  it("offers the episode just watched once the details regain focus", async () => {
    ctl.resume = { e1: watched(5205) };
    const renderer = await render("show-1");
    console.info("[TV-DETAILS-RESUME-001] on mount: Play reads", JSON.stringify(playLabel(renderer)));
    expect(playLabel(renderer)).toBe("Resume S1E01");

    // The player finished E1 and played E2 past both thresholds (304 s of 13698 s: 15 s and 2%), then Back returned here.
    ctl.resume = { e1: watched(13650), e2: watched(304, "2026-10-23T11:00:00Z") };
    bumpLibraryRevision();
    await act(async () => {
      ctl.focusListeners.slice().forEach((listener) => listener());
    });
    await settle();
    console.info("[TV-DETAILS-RESUME-001] back from the player: Play reads", JSON.stringify(playLabel(renderer)));
    expect(playLabel(renderer)).toBe("Resume S1E02");
  });

  it("keeps Resume on the part-watched episode when another was only touched below a threshold", async () => {
    ctl.resume = { e1: watched(5205) };
    const renderer = await render("show-1");

    // E2 played from the start for 21 s: past 15 s but below 2% (274 s), so no resume point: a ghost touch does not
    // take Play away from E1, still part-watched (synced saves, not this device's last played).
    ctl.resume = { e1: watched(5205), e2: watched(21, "2026-10-23T11:00:00Z") };
    bumpLibraryRevision();
    await act(async () => {
      ctl.focusListeners.slice().forEach((listener) => listener());
    });
    await settle();
    console.info("[TV-DETAILS-RESUME-001] after 21 s of E2: Play reads", JSON.stringify(playLabel(renderer)));
    expect(playLabel(renderer)).toBe("Resume S1E01");
  });

  // #934: opening the details starts the reads Play waits on, for the episode Play would start.
  it("@req PLAY-ABR-05[badger-tv] warms the play start for the episode Play offers", async () => {
    ctl.resume = { e1: watched(13650), e2: watched(304, "2026-10-23T11:00:00Z") };
    const renderer = await render("show-1");
    console.info("[TV-DETAILS-RESUME-001] warmed on open", JSON.stringify(ctl.warmed), JSON.stringify(playLabel(renderer)));
    expect(playLabel(renderer)).toBe("Resume S1E02");
    expect(ctl.warmed).toEqual([{ token: null, mediaId: "show-1", episodeId: "e2" }]);
  });

  /** @req PERF-MOBILE-04[badger-tv] */
  it("reads nothing again when focus returns and the library did not change (#957)", async () => {
    ctl.resume = { e1: watched(5205) };
    const reads = { resume: 0, details: 0 };
    const library = ctl.library as Record<string, unknown>;
    const { getEpisodeResumeMap, getMediaDetails } = library;
    library.getEpisodeResumeMap = async () => {
      reads.resume += 1;
      return ctl.resume;
    };
    library.getMediaDetails = async (id: string) => {
      reads.details += 1;
      return ctl.details[id] ?? null;
    };
    try {
      const renderer = await render("show-1");
      const afterMount = { ...reads };
      // A dialog, the player or another screen took the focus and handed it back; nothing was written meanwhile.
      ctl.resume = { e1: watched(5205), e2: watched(304, "2026-10-23T11:00:00Z") };
      await act(async () => {
        ctl.focusListeners.slice().forEach((listener) => listener());
      });
      await settle();
      console.info("[PERF-MOBILE-04] reads after mount", JSON.stringify(afterMount), "after focus", JSON.stringify(reads));
      expect(reads).toEqual(afterMount);
      expect(playLabel(renderer)).toBe("Resume S1E01");

      // The player wrote progress: the next focus reads it.
      bumpLibraryRevision();
      await act(async () => {
        ctl.focusListeners.slice().forEach((listener) => listener());
      });
      await settle();
      expect(reads.resume).toBe(afterMount.resume + 1);
    } finally {
      library.getEpisodeResumeMap = getEpisodeResumeMap;
      library.getMediaDetails = getMediaDetails;
    }
  });
});

/**
 * TV-DETAILS-LOAD-FAIL-001: a details read that throws left the page blank (the phone sheet showed nothing at all). The
 * shared details hook (`useMediaDetailsState`, phone and TV) turns it into "Could not load this title." with Retry, and
 * Retry reads again.
 *
 * @bugfix @regression-proof
 */
describe("TV details when the title cannot be read (TV-DETAILS-LOAD-FAIL-001)", () => {
  it("says it could not load, and Retry reads again", async () => {
    const library = ctl.library as { getMediaDetails: (id: string) => Promise<unknown> };
    const { getMediaDetails } = library;
    let calls = 0;
    library.getMediaDetails = async (id: string) => {
      calls += 1;
      if (calls === 1) throw new Error("db closed");
      return getMediaDetails(id);
    };
    try {
      const renderer = await render("show-1");
      console.info("[phase:failed]", JSON.stringify({ calls, failed: byId(renderer, "tv-details-failed").length }));
      expect(byId(renderer, "tv-details-failed")).toHaveLength(1);
      expect(allText(renderer)).toContain("Could not load this title.");
      await act(async () => {
        (one(renderer, "tv-details-retry").props.onPress as () => void)();
      });
      await settle();
      console.info("[phase:retried]", JSON.stringify({ calls, play: playLabel(renderer) }));
      expect(calls).toBe(2);
      expect(byId(renderer, "tv-details-failed")).toHaveLength(0);
      expect(byId(renderer, "tv-details-play")).toHaveLength(1);
    } finally {
      library.getMediaDetails = getMediaDetails;
    }
  });
});

/**
 * TV-DETAILS-FOCUS-002: on Apple TV the page opened with "Back to Home" selected instead of Play. While the page slides in,
 * Home is still mounted under it; a library sync landing then lays Home's Resume button (`hasTVPreferredFocus`) out again, and
 * react-native-tvos keeps one preferred view for the whole app, so Resume replaced Play there and tvOS fell back to the first
 * control of the page, Back (Apple TV simulator 2026-12-24: 6 of 6 openings from a Home row with a sync, 0 of 6 without).
 * The page therefore asks for its first button itself once it has finished appearing, or once it has loaded if that is later.
 *
 * @bugfix @regression-proof
 * @req UX-TV-06[badger-tv]
 */
describe("TV details open on Play (TV-DETAILS-FOCUS-002)", () => {
  const appear = () => act(() => ctl.transitionListeners.slice().forEach((listener) => listener({ data: { closing: false } })));
  beforeEach(() => {
    ctl.os = "ios";
    ctl.focused.length = 0;
    ctl.transitionListeners = [];
  });

  it("asks for Play when the page has finished appearing, and not again when the player hands the page back", async () => {
    await render("movie-1");
    console.info("[TV-DETAILS-FOCUS-002] loaded, still sliding in: requests", JSON.stringify(ctl.focused));
    expect(ctl.focused).toEqual([]);
    appear();
    console.info("[TV-DETAILS-FOCUS-002] after transitionEnd: requests", JSON.stringify(ctl.focused));
    expect(ctl.focused).toEqual(["tv-details-play"]);
    appear();
    console.info("[TV-DETAILS-FOCUS-002] after a second transitionEnd: requests", JSON.stringify(ctl.focused));
    expect(ctl.focused).toEqual(["tv-details-play"]);
  });

  it("asks for Play as soon as the title loads when that is after the page appeared", async () => {
    const library = ctl.library as { getMediaDetails: (id: string) => Promise<unknown> };
    const getMediaDetails = library.getMediaDetails;
    let load: () => void = () => undefined;
    library.getMediaDetails = (id) => new Promise((resolve) => (load = () => resolve(getMediaDetails(id))));
    try {
      const renderer = await render("movie-1");
      appear();
      console.info("[TV-DETAILS-FOCUS-002] appeared, still loading: requests", JSON.stringify(ctl.focused));
      expect(byId(renderer, "tv-details-play")).toHaveLength(0);
      expect(ctl.focused).toEqual([]);
      load();
      await settle();
      console.info("[TV-DETAILS-FOCUS-002] loaded: requests", JSON.stringify(ctl.focused));
      expect(ctl.focused).toEqual(["tv-details-play"]);
      // The slide is over, so this blur is the viewer pressing an arrow: Play must not take the focus back.
      act(() => one(renderer, "tv-details-play").props.onBlur());
      console.info("[TV-DETAILS-FOCUS-002] viewer moved off Play: requests", JSON.stringify(ctl.focused));
      expect(ctl.focused).toEqual(["tv-details-play"]);
    } finally {
      library.getMediaDetails = getMediaDetails;
    }
  });

  it("takes Play back once when tvOS moves the focus to Back as the slide ends", async () => {
    const renderer = await render("movie-1");
    appear();
    act(() => one(renderer, "tv-details-play").props.onBlur());
    console.info("[TV-DETAILS-FOCUS-002] blur right after the slide: requests", JSON.stringify(ctl.focused));
    expect(ctl.focused).toEqual(["tv-details-play", "tv-details-play"]);
    act(() => one(renderer, "tv-details-play").props.onBlur());
    expect(ctl.focused).toHaveLength(2);
  });

  it("leaves the focus to the preferred button alone on Android TV", async () => {
    ctl.os = "android";
    const renderer = await render("movie-1");
    appear();
    expect(one(renderer, "tv-details-play").props.hasTVPreferredFocus).toBe(true);
    expect(ctl.focused).toEqual([]);
  });
});

/**
 * TV-DETAILS-FOCUS-001 (UX-TV-01: every control is reachable with the arrows). tvOS moves the focus only to what lies in the
 * pressed direction: from the season chip "S1" (at the left, under the poster), UP found nothing, because Play and Delete sit
 * right of the poster, and the focus stayed on S1 however often UP was pressed (Apple TV simulator, 2026-10-23, run 5: 23 UP
 * presses). The page top (poster and buttons, full width) is therefore a `TVFocusGuideView` with `autoFocus`: a move into it
 * lands on its last focused button (Play at first).
 *
 * @bugfix @regression-proof
 * @req UX-TV-01[badger-tv]
 */
describe("TV details hero focus (TV-DETAILS-FOCUS-001)", () => {
  it("puts Play and More in a TVFocusGuideView with autoFocus that also spans the poster", async () => {
    const renderer = await render("show-1");
    const guides = renderer.root.findAll((node) => (node.type as unknown) === "TVFocusGuideView" && node.props.autoFocus === true);
    const hero = guides.find((guide) => guide.findAll((node) => node.props.testID === "tv-details-play").length > 0);
    console.info("[TV-DETAILS-FOCUS-001] autoFocus guides:", guides.length, "holding Play:", hero !== undefined);
    expect(hero).toBeDefined();
    expect(hero!.findAll((node) => node.props.testID === "tv-details-more").length).toBeGreaterThan(0);
    // The guide is the full top row, so it lies above the tabs and content at the left (under the poster).
    expect(
      hero!.findAll((node) => (node.type as unknown) === "View" && node.props.style?.width === TV_DETAILS_POSTER_WIDTH).length,
    ).toBeGreaterThan(0);
  });
});

/**
 * @test-id TV-DETAILS-TABS-001
 * @level component
 * @why The approved TV title page (Chris 2026-10-28, design demo screens 3 and 4): one Play button (the player asks
 *   "Resume at …" / "Start over"), Trailer playing full screen inside the app, tabs below the buttons that open as soon as the highlight
 *   lands on them, and DOWN/UP between buttons, open tab and the tab's content.
 * @req UX-TV-06[badger-tv]
 */
describe("TV title page tabs and buttons (TV-DETAILS-TABS-001)", () => {
  it("gives a movie Cast & crew and Versions and a show Episodes and Cast & crew, with no About tab", async () => {
    const movieRenderer = await render("movie-1");
    const showRenderer = await render("show-1");
    console.info("[TV-DETAILS-TABS-001] tabs", JSON.stringify({ movie: tabIds(movieRenderer), show: tabIds(showRenderer) }));
    expect(tabIds(movieRenderer)).toEqual(["cast", "versions"]);
    expect(tabIds(showRenderer)).toEqual(["episodes", "cast"]);
    expect(byId(movieRenderer, "tv-details-tabbody-cast")).toHaveLength(1);
    expect(byId(showRenderer, "tv-details-tabbody-episodes")).toHaveLength(1);
    expect(textOf(one(movieRenderer, "tv-details-tab-versions"))).toBe("Versions");
  });

  it("opens a tab when the highlight lands on it, without OK", async () => {
    const renderer = await render("movie-1");
    await act(async () => {
      one(renderer, "tv-details-tab-cast").props.onFocus();
    });
    console.info("[TV-DETAILS-TABS-001] after focus on Cast:", byId(renderer, "tv-details-tabbody-cast").length);
    expect(byId(renderer, "tv-details-tabbody-cast")).toHaveLength(1);
    expect(textOf(one(renderer, "tv-details-cast"))).toContain("Adam Scott");
    expect(one(renderer, "tv-details-tab-cast").props.accessibilityState).toEqual({ selected: true });
  });

  it("shows one Play button and never separate Resume / Start over buttons", async () => {
    const renderer = await render("movie-1");
    const text = allText(renderer);
    console.info("[TV-DETAILS-TABS-001] movie buttons", JSON.stringify(byId(renderer, "tv-details-play").map((n) => n.props.accessibilityLabel)));
    expect(byId(renderer, "tv-details-play")).toHaveLength(1);
    expect(playLabel(renderer)).toBe("Play");
    expect(text).not.toMatch(/start over|start-over/i);
    expect(text).not.toMatch(/tv-details-resume/);
    expect(text).toContain("40% watched · 77 min left");
    await act(async () => {
      one(renderer, "tv-details-play").props.onPress();
    });
    console.info("[TV-DETAILS-TABS-001] navigated", JSON.stringify(ctl.navigated));
    expect(ctl.navigated).toEqual([
      { name: "Player", params: { mediaId: "movie-1", episodeId: null, backdropPath: null, posterPath: null } },
    ]);
  });

  // Chris 2026-12-27: Android TV matches Apple TV — open the trailer directly in the YouTube app (never a QR code or browser).
  it("@req UX-TV-06 @bugfix on Android TV hands the trailer directly to the installed YouTube app, and shows an error if it fails", async () => {
    const renderer = await render("movie-1");
    await settle();
    console.info("[TV-DETAILS-TABS-001] android checked", JSON.stringify(ctl.androidCheckedPackages));
    expect(ctl.androidCheckedPackages).toEqual(["com.google.android.youtube.tv"]);

    await act(async () => {
      one(renderer, "tv-details-trailer").props.onPress();
    });
    await settle();
    console.info("[TV-DETAILS-TABS-001] android opened", JSON.stringify(ctl.androidOpenedAppUris));
    expect(ctl.androidOpenedAppUris).toEqual([
      { pkg: "com.google.android.youtube.tv", uri: "https://www.youtube.com/watch?v=abcDEF12345" },
    ]);
    expect(ctl.openedUrls).toEqual([]);
    expect(byId(renderer, "tv-details-youtube-dialog")).toHaveLength(0);

    ctl.androidOpenAppFails = true;
    await act(async () => {
      one(renderer, "tv-details-trailer").props.onPress();
    });
    await settle();
    expect(textOf(renderer.root)).toContain("Could not open the trailer.");

    const showRenderer = await render("show-1");
    await settle();
    expect(byId(showRenderer, "tv-details-trailer")).toHaveLength(0);
  });

  // Apple TV has no WebView: Chris 2026-10-29 "play it through the youtube app on apple tv".
  it("on Apple TV hands the trailer to the YouTube app (youtube://watch/<id>), with no browser fallback", async () => {
    ctl.os = "ios";
    const renderer = await render("movie-1");
    await settle();
    console.info("[TV-DETAILS-TABS-001] tvOS queried", JSON.stringify(ctl.queriedUrls));
    expect(ctl.queriedUrls).toEqual(["youtube://"]);
    ctl.failingUrls.add("youtube://watch/abcDEF12345");
    await act(async () => {
      one(renderer, "tv-details-trailer").props.onPress();
    });
    await settle();
    console.info("[TV-DETAILS-TABS-001] tvOS opened", JSON.stringify(ctl.openedUrls));
    expect(ctl.openedUrls).toEqual(["youtube://watch/abcDEF12345"]);
    expect(textOf(renderer.root)).toContain("Could not open the trailer.");
    expect(byId(renderer, "tv-details-trailer-qr")).toHaveLength(0);
  });

  // Chris 2026-12-24: "no not a qr code, but something to install the youtube app right?"
  it("@req UX-TV-06 on Apple TV without the YouTube app, Trailer offers to install it from the App Store, then opens the trailer once it is there", async () => {
    ctl.os = "ios";
    ctl.youtubeAppInstalled = false;
    const appStore = "com.apple.TVAppStore://itunes.apple.com/app/id544007664?mt=8";
    const renderer = await render("movie-1");
    await settle();
    const dialogs = () => byId(renderer, "tv-details-youtube-dialog");
    const pressTrailer = async () => {
      await act(async () => {
        one(renderer, "tv-details-trailer").props.onPress();
      });
      await settle();
    };
    const backToApp = async () => {
      await act(async () => {
        for (const state of ["background", "active"]) for (const listener of [...ctl.appStateListeners]) listener(state);
      });
      await settle();
    };

    // The press explains and offers the install: nothing opens by itself, and there is no QR code.
    await pressTrailer();
    const dialog = one(renderer, "tv-details-youtube-dialog").props;
    console.info("[TV-DETAILS-TABS-001] tvOS no app", JSON.stringify({ queried: ctl.queriedUrls, title: dialog.title, message: dialog.message, items: dialog.items }));
    expect(ctl.openedUrls).toEqual([]);
    expect(byId(renderer, "tv-details-trailer-qr")).toHaveLength(0);
    expect(dialog.title).toBe("Trailers play in the YouTube app");
    expect(dialog.items.map((item: { label: string }) => item.label)).toEqual(["Get YouTube"]);

    // Back closes it onto Trailer.
    ctl.focused.length = 0;
    await act(async () => dialog.onClose());
    expect(dialogs()).toHaveLength(0);
    expect(ctl.focused).toEqual(["tv-details-trailer"]);

    // An App Store that does not open says so in the dialog.
    await pressTrailer();
    ctl.failingUrls.add(appStore);
    await act(async () => one(renderer, "tv-details-youtube-dialog").props.items[0].onPress());
    await settle();
    expect(ctl.openedUrls).toEqual([appStore]);
    expect(one(renderer, "tv-details-youtube-dialog").props.error).toBe("Could not open the App Store.");
    ctl.failingUrls.clear();

    // Back in Badger without installing: the offer stays.
    await act(async () => one(renderer, "tv-details-youtube-dialog").props.items[0].onPress());
    await backToApp();
    expect(dialogs()).toHaveLength(1);
    expect(one(renderer, "tv-details-youtube-dialog").props.error).toBeNull();

    // Back in Badger with YouTube installed: the offer is gone, Trailer has the highlight and opens the trailer.
    ctl.youtubeAppInstalled = true;
    ctl.focused.length = 0;
    await backToApp();
    console.info("[TV-DETAILS-TABS-001] tvOS installed", JSON.stringify({ dialogs: dialogs().length, focused: ctl.focused }));
    expect(dialogs()).toHaveLength(0);
    expect(ctl.focused).toEqual(["tv-details-trailer"]);
    ctl.openedUrls.length = 0;
    await pressTrailer();
    expect(ctl.openedUrls).toEqual(["youtube://watch/abcDEF12345"]);
    expect(dialogs()).toHaveLength(0);
  });

  // Chris 2026-12-27: same as Apple TV, if YouTube isn't installed on Android TV, offer its Google Play page.
  it("@req UX-TV-06 @bugfix on Android TV without YouTube, Trailer offers Google Play, then opens the trailer once installed", async () => {
    ctl.os = "android";
    ctl.androidInstalledPackages.clear();
    const renderer = await render("movie-1");
    await settle();
    const dialogs = () => byId(renderer, "tv-details-youtube-dialog");
    const pressTrailer = async () => {
      await act(async () => {
        one(renderer, "tv-details-trailer").props.onPress();
      });
      await settle();
    };
    const backToApp = async () => {
      await act(async () => {
        for (const state of ["background", "active"]) for (const listener of [...ctl.appStateListeners]) listener(state);
      });
      await settle();
    };

    await pressTrailer();
    const dialog = one(renderer, "tv-details-youtube-dialog").props;
    console.info("[TV-DETAILS-TABS-001] android no app", JSON.stringify({ checked: ctl.androidCheckedPackages, title: dialog.title, message: dialog.message }));
    expect(ctl.androidOpenedAppUris).toEqual([]);
    expect(dialog.title).toBe("Trailers play in the YouTube app");
    expect(dialog.message).toContain("Google Play");
    expect(dialog.items.map((item: { label: string }) => item.label)).toEqual(["Get YouTube"]);

    // Store failure shows the Android store error.
    ctl.androidOpenStoreFails = true;
    await act(async () => dialog.items[0].onPress());
    await settle();
    expect(ctl.androidOpenedStores).toEqual(["com.google.android.youtube.tv"]);
    expect(one(renderer, "tv-details-youtube-dialog").props.error).toBe("Could not open Google Play.");
    ctl.androidOpenStoreFails = false;

    // Back in Badger without installing: offer stays.
    await act(async () => one(renderer, "tv-details-youtube-dialog").props.items[0].onPress());
    await backToApp();
    expect(dialogs()).toHaveLength(1);

    // Back in Badger with YouTube installed: offer closes, Trailer is refocused and opens YouTube.
    ctl.androidInstalledPackages.add("com.google.android.youtube.tv");
    ctl.focused.length = 0;
    await backToApp();
    expect(dialogs()).toHaveLength(0);
    expect(ctl.focused).toEqual(["tv-details-trailer"]);
    await pressTrailer();
    expect(ctl.androidOpenedAppUris).toEqual([
      { pkg: "com.google.android.youtube.tv", uri: "https://www.youtube.com/watch?v=abcDEF12345" },
    ]);
  });

  it("@req UX-TV-06 @req META-SRC-05[badger-tv] shows the year, runtime and language on one line, never the rating, the genres as pills and the synopsis", async () => {
    // The synced title carries `rating: 7.8`; the title page must not show it.
    ctl.details["movie-genres"] = { ...movie, id: "movie-genres", genres: [18, 10749] } as MediaDetails;
    const renderer = await render("movie-genres");
    const meta = textOf(one(renderer, "tv-details-meta"));
    const genres = one(renderer, "tv-details-genres").findAll((node) => typeof node.props.testID === "string" && node.props.testID.startsWith("tv-details-genre-") && typeof node.type === "string");
    console.info("[TV-DETAILS-TABS-001] meta", JSON.stringify({ meta, rating: movie.rating, genres: genres.map((node) => textOf(node)) }));
    expect(meta.startsWith("2005 · ")).toBe(true);
    expect(meta).not.toContain("7.8");
    expect(meta).not.toContain("★");
    expect(meta.endsWith("English")).toBe(true);
    expect(genres.map((node) => node.props.testID)).toEqual(["tv-details-genre-18", "tv-details-genre-10749"]);
    expect(genres.map((node) => textOf(node))).toEqual(["Drama", "Romance"]);
    expect(textOf(one(renderer, "tv-details-overview"))).toBe(movie.overview);
    expect(byId(renderer, "tv-details-about")).toHaveLength(0);
  });

  it("wires DOWN from the buttons to the open tab and DOWN from the tabs to the tab's first item", async () => {
    const renderer = await render("show-1");
    const guides = renderer.root.findAll((node) => (node.type as unknown) === "TVFocusGuideView" && Array.isArray(node.props.destinations));
    const targets = guides.map((guide) => (guide.props.destinations as Array<{ testID?: string }>).map((view) => view.testID));
    console.info("[TV-DETAILS-TABS-001] guide destinations", JSON.stringify(targets));
    // Tab body → the open season; the season row → the open season (UP from the episodes); the episode list → its first
    // row (DOWN from the seasons).
    expect(targets).toEqual([["tv-details-tab-episodes"], ["tv-details-season-1"], ["tv-details-season-1"], ["tv-details-episode-1-1"]]);

    await act(async () => {
      one(renderer, "tv-details-tab-cast").props.onFocus();
    });
    const after = renderer.root
      .findAll((node) => (node.type as unknown) === "TVFocusGuideView" && Array.isArray(node.props.destinations))
      .map((guide) => (guide.props.destinations as Array<{ testID?: string }>).map((view) => view.testID));
    console.info("[TV-DETAILS-TABS-001] guide destinations on Cast & crew", JSON.stringify(after));
    expect(after).toEqual([["tv-details-tab-cast"], ["tv-details-person-c1"]]);
  });
});

/**
 * @test-id TV-DETAILS-CREW-001
 * @level component
 * @why A title's details show its director and writers (LIB-CREW-01). On the TV they are the first faces of the
 *   Cast & crew tab, their job as role, so a title with crew and no cast still gets the tab.
 * @req LIB-CREW-01[badger-tv]
 */
describe("TV title page director and writers (TV-DETAILS-CREW-001)", () => {
  const crew = [
    { id: "k1", personId: "p9", catalogId: null, name: "Joe Wright", job: "Director", profilePath: null },
    { id: "k2", personId: "p8", catalogId: null, name: "Deborah Moggach", job: "Screenplay", profilePath: null },
    { id: "k3", personId: "p9", catalogId: null, name: "Joe Wright", job: "Director", profilePath: null },
  ];

  it("lists the director then the writers before the cast, with their job as role", async () => {
    ctl.details["movie-crew"] = { ...movie, id: "movie-crew", crew } as MediaDetails;
    const renderer = await render("movie-crew");
    await act(async () => {
      one(renderer, "tv-details-tab-cast").props.onFocus();
    });
    const text = textOf(one(renderer, "tv-details-cast"));
    console.info("[TV-DETAILS-CREW-001] cast tab", JSON.stringify(text));
    expect(text).toContain("Director");
    expect(text).toContain("Writing");
    expect(text.split("Joe Wright")).toHaveLength(2);
    expect(text.indexOf("Joe Wright")).toBeLessThan(text.indexOf("Deborah Moggach"));
    expect(text.indexOf("Deborah Moggach")).toBeLessThan(text.indexOf("Adam Scott"));
  });

  it("@req LIB-CAST-03[badger-tv] shows a person once with all their roles, a director who acts included", async () => {
    const roles = [
      { id: "c1", personId: "p1", catalogId: null, name: "Adam Scott", role: "Mark", profilePath: null },
      { id: "c2", personId: "p9", catalogId: null, name: "Joe Wright", role: "Innkeeper", profilePath: null },
      { id: "c3", personId: "p1", catalogId: null, name: "Adam Scott", role: "Outie Mark", profilePath: null },
    ];
    ctl.details["movie-roles"] = { ...movie, id: "movie-roles", cast: roles, crew } as MediaDetails;
    const renderer = await render("movie-roles");
    await act(async () => {
      one(renderer, "tv-details-tab-cast").props.onFocus();
    });
    const people = one(renderer, "tv-details-cast")
      .findAll((node) => typeof node.type === "string" && String(node.props.testID ?? "").startsWith("tv-details-person-"))
      .map((node) => node.props.accessibilityLabel);
    console.info("[TV-DETAILS-CREW-001] people", JSON.stringify(people));
    expect(people).toEqual(["Joe Wright, Director, Innkeeper", "Deborah Moggach, Writing", "Adam Scott, Mark, Outie Mark"]);
    const text = textOf(one(renderer, "tv-details-cast"));
    expect(text).toContain("Outie Mark");
    expect(text.split("Adam Scott")).toHaveLength(2);
  });

  it("keeps the Cast & crew tab when the title has crew and no cast", async () => {
    ctl.details["movie-crew-only"] = { ...movie, id: "movie-crew-only", cast: [], crew } as MediaDetails;
    const renderer = await render("movie-crew-only");
    expect(tabIds(renderer)).toEqual(["cast", "versions"]);
  });
});

/**
 * @test-id TV-DETAILS-TRACKS-001
 * @level component
 * @why Qualities and tracks follow the media model (Chris 2026-10-28): one video per movie and per episode in several
 *   qualities, the original first, in the movie's Versions tab (named so since the 2026-11-12 redesign, Chris 2026-11-12
 *   (chat)); a show has no qualities of its own and no Versions tab, each episode row
 *   shows its own, and its ⓘ button opens a side panel with that episode's qualities and tracks. Back closes the panel
 *   and gives the focus back to the ⓘ button.
 * @req UX-TV-07[badger-tv]
 */
describe("TV qualities and tracks per movie and per episode (TV-DETAILS-TRACKS-001)", () => {
  it("shows a movie's original quality with format and size, then its qualities, audio and subtitles", async () => {
    const renderer = await render("movie-1");
    await act(async () => {
      one(renderer, "tv-details-tab-versions").props.onFocus();
    });
    const block = textOf(one(renderer, "tv-details-versions"));
    console.info("[TV-DETAILS-TRACKS-001] movie block:", block);
    expect(block).toContain("2160p HDR");
    expect(block).toContain("HEVC · Dolby Vision · 18.4 GB");
    expect(block.indexOf("2160p HDR (original)")).toBeLessThan(block.indexOf("1080p"));
    expect(block.indexOf("1080p")).toBeLessThan(block.indexOf("720p"));
    expect(block).toContain("French - 5.1");
    expect(block).toContain("English - SDH");
  });

  // @req STOR-UNIT-02[badger-tv]
  it("[STOR-UNIT-02-TV-01] writes a version's size in the interface language: \"18,4 Go\" in French, \"18.4 GB\" in English", async () => {
    const sizes: Record<string, string> = {};
    try {
      for (const lng of ["fr", "en"] as const) {
        await changeLanguage(lng);
        const renderer = await render("movie-1");
        await act(async () => {
          one(renderer, "tv-details-tab-versions").props.onFocus();
        });
        sizes[lng] = textOf(one(renderer, "tv-details-versions"));
        console.info(`[STOR-UNIT-02-TV-01] ${lng} versions block:`, sizes[lng]);
        renderer.unmount();
      }
    } finally {
      await changeLanguage("en");
    }
    expect(sizes.fr).toContain("18,4 Go");
    expect(sizes.fr).not.toMatch(/\d GB|18\.4/);
    expect(sizes.en).toContain("18.4 GB");
  });

  it("shows each episode's own qualities on its row, and no qualities for the whole show", async () => {
    const renderer = await render("show-1");
    const e1 = textOf(one(renderer, "tv-details-episode-meta-1-1"));
    const e2 = textOf(one(renderer, "tv-details-episode-meta-1-2"));
    console.info("[TV-DETAILS-TRACKS-001] rows", JSON.stringify({ e1, e2 }));
    expect(e1).toBe("52 min · 1080p · 720p");
    expect(e2).toBe("52 min · 2160p HDR · 1080p");
    expect(tabIds(renderer)).not.toContain("tracks");
    expect(byId(renderer, "tv-details-tracks")).toHaveLength(0);
    expect(allText(renderer)).not.toMatch(/version|edition/i);
  });

  it("plays an episode with OK on its row", async () => {
    const renderer = await render("show-1");
    await act(async () => {
      one(renderer, "tv-details-episode-1-2").props.onPress();
    });
    console.info("[TV-DETAILS-TRACKS-001] navigated", JSON.stringify(ctl.navigated));
    expect(ctl.navigated).toEqual([{ name: "Player", params: { mediaId: "show-1", episodeId: "e2", backdropPath: null, posterPath: null } }]);
  });

  it("opens the episode side panel from ⓘ, and Back closes it and refocuses the ⓘ button", async () => {
    ctl.resume = { e2: watched(5205) };
    const renderer = await render("show-1");
    await act(async () => {
      one(renderer, "tv-details-episode-info-1-2").props.onPress();
    });
    const panel = one(renderer, "tv-details-episode-panel");
    const panelText = textOf(panel);
    console.info("[TV-DETAILS-TRACKS-001] panel:", panelText);
    expect(panelText).toContain("S1 · E2 · Episode 2");
    expect(panelText).toContain("Synopsis of episode 2.");
    expect(panelText).toContain("52 min · aired");
    expect(one(renderer, "tv-details-episode-panel-play").props.accessibilityLabel).toBe("Resume");
    const tracks = textOf(one(renderer, "tv-details-episode-panel-tracks"));
    expect(tracks).toContain("2160p HDR (original)");
    expect(tracks).toContain("English - 5.1 Atmos");
    expect(tracks).toContain("French");
    expect(allText(renderer)).not.toMatch(/version|edition/i);

    console.info("[TV-DETAILS-TRACKS-001] back listeners:", ctl.backListeners.length);
    await act(async () => {
      expect(ctl.backListeners[ctl.backListeners.length - 1]!()).toBe(true);
    });
    console.info("[TV-DETAILS-TRACKS-001] after Back, focus requests:", JSON.stringify(ctl.focused));
    expect(byId(renderer, "tv-details-episode-panel")).toHaveLength(0);
    expect(ctl.focused).toEqual(["tv-details-episode-info-1-2"]);
  });

  it("starts the episode from the side panel's Play", async () => {
    const renderer = await render("show-1");
    await act(async () => {
      one(renderer, "tv-details-episode-info-1-1").props.onPress();
    });
    expect(one(renderer, "tv-details-episode-panel-play").props.accessibilityLabel).toBe("Play");
    await act(async () => {
      one(renderer, "tv-details-episode-panel-play").props.onPress();
    });
    console.info("[TV-DETAILS-TRACKS-001] navigated", JSON.stringify(ctl.navigated));
    expect(ctl.navigated).toEqual([{ name: "Player", params: { mediaId: "show-1", episodeId: "e1", backdropPath: null, posterPath: null } }]);
  });
});

/** Flattened style of a node: what the TV draws. */
const flatStyle = (node: ReactTestInstance): Record<string, unknown> =>
  Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
const greyed = (renderer: ReactTestRenderer, testID: string): boolean => {
  const style = flatStyle(one(renderer, testID));
  return style.opacity === 0.4 && JSON.stringify(style.filter) === JSON.stringify([{ grayscale: 1 }]);
};
const seasonIds = (renderer: ReactTestRenderer): string[] =>
  renderer.root
    .findAll((node) => typeof node.props.testID === "string" && /^tv-details-season-\d+$/.test(node.props.testID) && typeof node.type === "string")
    .map((node) => node.props.testID as string);
const episodeIds = (renderer: ReactTestRenderer): string[] =>
  renderer.root
    .findAll((node) => typeof node.props.testID === "string" && /^tv-details-episode-\d+-\d+$/.test(node.props.testID) && typeof node.type === "string")
    .map((node) => node.props.testID as string);

/**
 * @test-id TV-DETAILS-RING-001
 * @level component
 * @why Chris 2026-12-24, on the Apple TV: the first cast card's yellow border was cut on its left and thin above and
 *   below, and the ⓘ button covered the right end of an episode's border. A sideways row clips what sticks out of it.
 * @req UX-A11Y-04[badger-tv]
 */
describe("[@bugfix][@regression-proof] the focus ring is drawn whole on the title page (TV-DETAILS-RING-001)", () => {
  /** What the focused element is drawn with: `TvFocusable` is a stand-in here, so its ring and scale props are applied. */
  const focusedStyle = (node: ReactTestInstance): Record<string, unknown> => ({
    ...flatStyle(node),
    ...tvFocusRing("#fff", node.props.ring === "inside"),
    transform: [{ scale: node.props.scale ?? TV_FOCUS.scale }],
  });
  const scaleOf = (style: Record<string, unknown>) => (style.transform as Array<{ scale: number }> | undefined)?.[0]?.scale ?? 1;
  /** How far a focused card draws past its own box at its sides. */
  const reach = (style: Record<string, unknown>) =>
    Number(style.outlineWidth) + Number(style.outlineOffset) + (Number(style.width) * (scaleOf(style) - 1)) / 2;
  const rowRoom = (row: ReactTestInstance) => {
    const content = Object.assign({}, ...[row.props.contentContainerStyle].flat(Infinity).filter(Boolean)) as Record<string, number>;
    return { x: content.paddingHorizontal ?? content.padding ?? 0, y: content.paddingVertical ?? content.padding ?? 0 };
  };

  it("@req UX-A11Y-04 the cast row and the seasons row leave room for the ring on every side", async () => {
    const show = await render("show-2");
    const season = one(show, "tv-details-season-1");
    let seasons = season.parent;
    while (seasons && (seasons.type as unknown) !== "ScrollView") seasons = seasons.parent;
    const seasonNeeds = reach(focusedStyle(season));
    expect(seasonNeeds).toBeGreaterThan(0);
    console.info("[TV-DETAILS-RING-001] seasons", JSON.stringify({ needs: seasonNeeds, room: rowRoom(seasons!) }));
    expect(rowRoom(seasons!).x).toBeGreaterThanOrEqual(seasonNeeds);
    expect(rowRoom(seasons!).y).toBeGreaterThanOrEqual(seasonNeeds);

    const movie = await render("movie-1");
    await act(async () => {
      one(movie, "tv-details-tab-cast").props.onFocus?.();
      one(movie, "tv-details-tab-cast").props.onPress?.();
    });
    const castNeeds = reach(focusedStyle(one(movie, "tv-details-person-c1")));
    expect(castNeeds).toBeGreaterThan(0);
    console.info("[TV-DETAILS-RING-001] cast", JSON.stringify({ needs: castNeeds, room: rowRoom(one(movie, "tv-details-cast")) }));
    expect(rowRoom(one(movie, "tv-details-cast")).x).toBeGreaterThanOrEqual(castNeeds);
    expect(rowRoom(one(movie, "tv-details-cast")).y).toBeGreaterThanOrEqual(castNeeds);
  });

  it("@req UX-A11Y-04 an episode's ring stays inside its row, clear of the ⓘ button beside it", async () => {
    const show = await render("show-2");
    const style = focusedStyle(one(show, "tv-details-episode-1-1"));
    console.info("[TV-DETAILS-RING-001] episode", JSON.stringify(style));
    expect(Number(style.outlineWidth)).toBeGreaterThan(0);
    expect(Number(style.outlineOffset) + Number(style.outlineWidth)).toBeLessThanOrEqual(0);
    expect(scaleOf(style)).toBe(1);
  });
});

/**
 * @test-id TV-DETAILS-SEASONS-001
 * @level component
 * @why Chris 2026-10-28: a TV show page has a seasons menu, then the season's episodes, like the desktop app, and
 *   seasons and episodes the library has no file for are greyed out the same way (desktop `opacity-40 grayscale`).
 *   As on desktop they stay reachable: a greyed season still opens its (greyed) episodes, and OK on a greyed episode
 *   shows its details instead of starting the player.
 * @req UX-TV-08[badger-tv]
 */
describe("TV seasons then episodes menus (TV-DETAILS-SEASONS-001)", () => {
  it("@req UX-TV-08 lists every season, greys the ones without a file, and opens on the first season with a file", async () => {
    const renderer = await render("show-2");
    console.info("[UX-TV-08] seasons", JSON.stringify(seasonIds(renderer)), "episodes", JSON.stringify(episodeIds(renderer)));
    expect(seasonIds(renderer)).toEqual(["tv-details-season-0", "tv-details-season-1", "tv-details-season-2", "tv-details-season-3"]);
    expect(one(renderer, "tv-details-season-1").props.accessibilityState).toEqual({ selected: true });
    expect(episodeIds(renderer)).toEqual(["tv-details-episode-1-1", "tv-details-episode-1-2", "tv-details-episode-1-3"]);
    expect(greyed(renderer, "tv-details-season-content-1")).toBe(false);
    for (const number of [0, 2, 3]) expect(greyed(renderer, `tv-details-season-content-${number}`)).toBe(true);
    expect(textOf(one(renderer, "tv-details-season-1"))).toContain("3 episodes");
    expect(textOf(one(renderer, "tv-details-season-1"))).toContain("Available");
    expect(textOf(one(renderer, "tv-details-season-2"))).toContain("Missing files");
    // Greyed seasons stay focusable, as desktop keeps them clickable.
    expect(one(renderer, "tv-details-season-2").props.disabled).toBeUndefined();
  });

  it("@req UX-TV-08 greys the episodes without a file and keeps the others normal", async () => {
    const renderer = await render("show-2");
    const states = ["1-1", "1-2", "1-3"].map((key) => ({
      key,
      still: greyed(renderer, `tv-details-episode-still-${key}`),
      text: greyed(renderer, `tv-details-episode-text-${key}`),
    }));
    console.info("[UX-TV-08] episode greying", JSON.stringify(states));
    expect(states).toEqual([
      { key: "1-1", still: false, text: false },
      { key: "1-2", still: false, text: false },
      { key: "1-3", still: true, text: true },
    ]);
    // The focus ring sits on the row itself, which is never dimmed.
    expect(flatStyle(one(renderer, "tv-details-episode-1-3")).opacity).toBeUndefined();
    expect(one(renderer, "tv-details-episode-1-3").props.disabled).toBeUndefined();
  });

  it("@req UX-TV-08 opens a season's episodes as soon as the highlight lands on it", async () => {
    const renderer = await render("show-2");
    await act(async () => {
      one(renderer, "tv-details-season-2").props.onFocus();
    });
    console.info("[UX-TV-08] after focus on season 2", JSON.stringify(episodeIds(renderer)));
    expect(episodeIds(renderer)).toEqual(["tv-details-episode-2-1", "tv-details-episode-2-2"]);
    expect(greyed(renderer, "tv-details-episode-text-2-1")).toBe(true);
    expect(greyed(renderer, "tv-details-episode-text-2-2")).toBe(true);
    expect(one(renderer, "tv-details-season-2").props.accessibilityState).toEqual({ selected: true });
    expect(one(renderer, "tv-details-season-1").props.accessibilityState).toEqual({ selected: false });
    const guides = renderer.root.findAll((node) => (node.type as unknown) === "TVFocusGuideView" && Array.isArray(node.props.destinations));
    const targets = guides.map((guide) => (guide.props.destinations as Array<{ testID?: string }>).map((view) => view.testID));
    console.info("[UX-TV-08] guide destinations on season 2", JSON.stringify(targets));
    expect(targets).toEqual([["tv-details-tab-episodes"], ["tv-details-season-2"], ["tv-details-season-2"], ["tv-details-episode-2-1"]]);

    await act(async () => {
      one(renderer, "tv-details-season-1").props.onPress();
    });
    expect(episodeIds(renderer)).toEqual(["tv-details-episode-1-1", "tv-details-episode-1-2", "tv-details-episode-1-3"]);
  });

  it("@req UX-TV-08 opens on the season of the episode Play resumes, not on a part-watched one with no file here", async () => {
    // S2E1 was half watched elsewhere but has no file in this library; Play picks in order among playable episodes
    // (PLAY-RESUME-03), so S1E1 and its season 1.
    ctl.resume = { f1: watched(5000) };
    const renderer = await render("show-2");
    console.info("[UX-TV-08] resumed season", JSON.stringify(seasonIds(renderer).filter((id) => one(renderer, id).props.accessibilityState?.selected)));
    expect(one(renderer, "tv-details-season-1").props.accessibilityState).toEqual({ selected: true });
    expect(episodeIds(renderer)).toEqual(["tv-details-episode-1-1", "tv-details-episode-1-2", "tv-details-episode-1-3"]);
  });

  it("@req UX-TV-08 shows a greyed episode's details on OK, without Play, and never starts the player", async () => {
    const renderer = await render("show-2");
    await act(async () => {
      one(renderer, "tv-details-episode-1-3").props.onPress();
    });
    console.info("[UX-TV-08] OK on greyed E3: navigated", JSON.stringify(ctl.navigated), "panel", byId(renderer, "tv-details-episode-panel").length);
    expect(ctl.navigated).toEqual([]);
    expect(textOf(one(renderer, "tv-details-episode-panel"))).toContain("S1 · E3 · Episode 3");
    expect(byId(renderer, "tv-details-episode-panel-play")).toHaveLength(0);
    expect(textOf(one(renderer, "tv-details-episode-panel-close"))).toBe("Close");
    await act(async () => {
      one(renderer, "tv-details-episode-panel-close").props.onPress();
    });
    expect(byId(renderer, "tv-details-episode-panel")).toHaveLength(0);

    // An episode with a file still plays on OK.
    await act(async () => {
      one(renderer, "tv-details-episode-1-1").props.onPress();
    });
    expect(ctl.navigated).toEqual([{ name: "Player", params: { mediaId: "show-2", episodeId: "e1", backdropPath: null, posterPath: null } }]);
  });
});

describe("TV title page synopsis language (LIB-LANG-01)", () => {
  /**
   * @req LIB-LANG-01
   * @bugfix german-synopsis-under-english-ui
   * @regression-proof
   * "Anders als die Andern" (1919) added in "auto" title language stores its German synopsis; with English selected
   * the TV and phone pages showed that German text. They now show the catalog's synopsis in the interface language.
   */
  it("shows the synopsis in the interface language instead of the stored German one", async () => {
    ctl.token = "session-token";
    ctl.catalogOverviews = { de: "Ein Geiger wird erpresst.", en: "A violinist is blackmailed." };
    ctl.askedOverviews = [];
    ctl.details["movie-de"] = { ...movie, id: "movie-de", catalogId: 28055, originalLanguage: "de", overview: "Ein Geiger wird erpresst." };
    try {
      const renderer = await render("movie-de");
      console.info("[tv-details:synopsis] asked", JSON.stringify(ctl.askedOverviews));
      const text = allText(renderer);
      expect(ctl.askedOverviews).toEqual(["movie:28055:en"]);
      expect(text).toContain("A violinist is blackmailed.");
      expect(text).not.toContain("Ein Geiger wird erpresst.");
    } finally {
      ctl.token = null;
    }
  });
});

describe("TV episode synopsis language (LIB-LANG-01)", () => {
  /**
   * @req LIB-LANG-01
   * @bugfix german-episode-synopsis-under-english-ui
   * @regression-proof
   * A show added in "auto" title language stores its episodes' German synopses; with English selected the episode rows
   * showed that German text. They now show the catalog's English synopsis, and the stored one only where the catalog has none.
   */
  it("shows each episode's synopsis in the interface language, the stored one where the catalog has none", async () => {
    ctl.token = "session-token";
    ctl.askedEpisodes = [];
    ctl.catalogEpisodes = { en: [{ seasonNumber: 1, episodeNumber: 1, name: "The Beginning", overview: "It all begins." }, { seasonNumber: 1, episodeNumber: 2, name: "Episode 2", overview: null }] };
    ctl.details["show-de"] = {
      ...show,
      id: "show-de",
      catalogId: 99001,
      originalLanguage: "de",
      episodes: [
        { ...episode("e1", 1), name: "Der Anfang", overview: "Alles beginnt." },
        { ...episode("e2", 2), name: "Folge 2", overview: "Nur auf Deutsch." },
      ],
    } as MediaDetails;
    try {
      const renderer = await render("show-de");
      const text = allText(renderer);
      console.info("[tv-details:episode-synopsis] asked", JSON.stringify(ctl.askedEpisodes));
      expect(ctl.askedEpisodes).toEqual(["99001:en"]);
      expect(text).toContain("It all begins.");
      expect(text).not.toContain("Alles beginnt.");
      expect(text).toContain("Nur auf Deutsch.");
    } finally {
      ctl.token = null;
    }
  });
});

describe("TV title page Back button (TV-BADGER-DETAILS-001)", () => {
  it.each([
    ["library", "Back to Library"],
    ["search", "Back to Search"],
    ["home", "Back to Home"],
  ] as const)("@req UX-TV-06 opened from %s, its focusable Back button reads %j and returns there", async (section, label) => {
    setCurrentTvSection(section);
    ctl.wentBack = 0;
    const renderer = await render("movie-1");
    // The page keeps the section it was opened from, even if the shell under it changes later.
    setCurrentTvSection("settings");
    const back = renderer.root.find((node) => node.props.testID === "tv-details-back" && String(node.type) === "TvFocusable");
    console.info("[TV-BADGER-DETAILS-001] back", JSON.stringify({ section, label: back.props.accessibilityLabel }));
    expect(back.props.accessibilityLabel).toBe(label);
    // In its own full-width guide above the top row, so UP from Play lands on it.
    expect(back.parent?.type).toBe("TVFocusGuideView");
    expect(back.parent?.props.autoFocus).toBe(true);
    await act(async () => back.props.onPress());
    expect(ctl.wentBack).toBe(1);
    setCurrentTvSection("home");
  });

  it("@req UX-TV-06 has no audio or subtitle buttons: those choices live in the player", async () => {
    const renderer = await render("movie-1");
    const labels = renderer.root
      .findAll((node) => String(node.type) === "TvFocusable")
      .map((node) => String(node.props.accessibilityLabel ?? node.props.testID ?? ""));
    console.info("[TV-BADGER-DETAILS-001] focusables", JSON.stringify(labels));
    expect(labels.join(" ")).not.toMatch(/audio|subtitle/i);
  });
});

/**
 * @test-id TV-DETAILS-REDESIGN-001
 * @level component
 * @why The redesigned title page (Chris 2026-11-12 (chat), mockup `tv-detail`): the top bar of the shell, version chips
 *   above the title with the one that plays in amber, Play first and focused, then Trailer, Playlist and "…" for Delete;
 *   a Playlist window that adds the title to a playlist or takes it out; and a More like this tab of library titles.
 * @req UX-TV-06[badger-tv]
 * @req UX-TV-40[badger-tv]
 * @req UX-TV-41[badger-tv]
 */
describe("TV title page redesign (TV-DETAILS-REDESIGN-001)", () => {
  const row = (id: string, type: "movie" | "tv", genres: number[], rating: number) =>
    ({ id, type, genres, rating, addedAt: "2026-10-01T00:00:00Z", title: id, year: "2010", posterPath: null, progressPct: 0 }) as unknown;

  it("@req UX-TV-06 starts the remote on Play, then Trailer, Playlist and the round … button in that order", async () => {
    const renderer = await render("movie-1");
    const actions = renderer.root
      .findAll((node) => typeof node.type === "string" && ["tv-details-play", "tv-details-trailer", "tv-details-playlist", "tv-details-more"].includes(node.props.testID))
      .map((node) => node.props.testID);
    console.info("[TV-DETAILS-REDESIGN-001] buttons", JSON.stringify(actions));
    expect(actions).toEqual(["tv-details-play", "tv-details-trailer", "tv-details-playlist", "tv-details-more"]);
    expect(one(renderer, "tv-details-play").props.hasTVPreferredFocus).toBe(true);
    expect(one(renderer, "tv-details-playlist").props.hasTVPreferredFocus).toBe(false);
  });

  it("@req UX-TV-06 shows the movie's qualities as chips above the title, the one that plays first", async () => {
    const renderer = await render("movie-1");
    const chips = one(renderer, "tv-details-versions-chips").findAll(
      (node) => typeof node.type === "string" && typeof node.props.testID === "string" && node.props.testID.startsWith("tv-details-chip-"),
    );
    console.info("[TV-DETAILS-REDESIGN-001] chips", JSON.stringify(chips.map((node) => textOf(node))));
    expect(chips.map((node) => textOf(node))).toEqual(["2160p HDR", "1080p", "720p"]);
    const amber = chips.map((node) => (node.props.style as unknown[]).filter(Boolean).length > 1);
    expect(amber).toEqual([true, false, false]);
    const show = await render("show-1");
    expect(byId(show, "tv-details-versions-chips")).toHaveLength(0);
  });

  it("@req UX-TV-41 opens Delete from the … button", async () => {
    const renderer = await render("movie-1");
    await act(async () => {
      one(renderer, "tv-details-more").props.onPress();
    });
    const dialog = renderer.root.find((node) => (node.type as unknown) === "TvListDialog" && node.props.testID === "tv-details-more-dialog");
    const items = dialog.props.items as Array<{ testID: string; onPress: () => void }>;
    expect(items.map((item) => item.testID)).toEqual(["tv-details-delete"]);
    await act(async () => {
      items[0]!.onPress();
    });
    expect(renderer.root.findAll((node) => (node.type as unknown) === "TvListDialog" && node.props.testID === "tv-details-delete-dialog")).toHaveLength(1);
  });

  it("@req UX-TV-41 lists every playlist with the ones holding the title selected, and OK switches one and stays open", async () => {
    ctl.playlists = [
      { id: "fav", name: "Favorites" },
      { id: "watch", name: "Watchlist" },
      { id: "p3", name: "Sunday films" },
    ];
    ctl.contains = { fav: true };
    const renderer = await render("movie-1");
    await act(async () => {
      one(renderer, "tv-details-playlist").props.onPress();
    });
    const dialog = () => renderer.root.find((node) => (node.type as unknown) === "TvListDialog" && node.props.testID === "tv-details-playlist-dialog");
    const items = dialog().props.items as Array<{ testID: string; label: string; selected: boolean; onPress: () => void }>;
    console.info("[TV-DETAILS-REDESIGN-001] playlists", JSON.stringify(items.map(({ testID, selected }) => ({ testID, selected }))));
    expect(items.map((item) => [item.label, item.selected])).toEqual([
      ["Favorites", true],
      ["Watchlist", false],
      ["Sunday films", false],
    ]);
    await act(async () => {
      items[2]!.onPress();
    });
    expect(ctl.toggled).toEqual(["p3"]);
    expect(dialog().props.initialFocusKey).toBe("p3");
  });

  it("@req UX-TV-41 says there are no playlists yet when the profile has none", async () => {
    const renderer = await render("movie-1");
    await act(async () => {
      one(renderer, "tv-details-playlist").props.onPress();
    });
    const dialog = renderer.root.find((node) => (node.type as unknown) === "TvListDialog" && node.props.testID === "tv-details-playlist-dialog");
    expect(dialog.props.items).toEqual([]);
    expect(dialog.props.message).toBe("No playlists yet.");
  });

  it("@req UX-TV-40 adds More like this with library titles of the same kind sharing a genre, and OK opens one", async () => {
    ctl.details["movie-similar"] = { ...movie, id: "movie-similar", genres: [18, 10749] } as MediaDetails;
    ctl.media = [row("m-a", "movie", [18], 6), row("m-b", "movie", [18, 10749], 5), row("s-a", "tv", [18], 9), row("m-c", "movie", [35], 9)];
    const renderer = await render("movie-similar");
    expect(tabIds(renderer)).toEqual(["cast", "versions", "similar"]);
    await act(async () => {
      one(renderer, "tv-details-tab-similar").props.onFocus();
    });
    const cards = one(renderer, "tv-details-similar").findAll((node) => (node.type as unknown) === "TvPosterCard");
    console.info("[TV-DETAILS-REDESIGN-001] similar", JSON.stringify(cards.map((card) => card.props.item.id)));
    expect(cards.map((card) => card.props.item.id)).toEqual(["m-b", "m-a"]);
    // DOWN from the tabs lands in the row: the cards sit in a focus guide that remembers the last one.
    expect(
      renderer.root.findAll((node) => (node.type as unknown) === "TVFocusGuideView" && node.props.autoFocus === true && node.findAll((n) => n.props.testID === "tv-details-similar").length > 0),
    ).not.toHaveLength(0);
    await act(async () => {
      cards[0]!.props.onPress("m-b");
    });
    expect(ctl.navigated).toEqual([{ name: "push:MediaDetails", params: { mediaId: "m-b" } }]);
  });

  it("@req UX-TV-40 has no More like this tab when no other title shares a genre", async () => {
    ctl.details["show-similar"] = { ...show, id: "show-similar", genres: [18] } as MediaDetails;
    ctl.media = [row("m-a", "movie", [18], 6)];
    const renderer = await render("show-similar");
    expect(tabIds(renderer)).toEqual(["episodes", "cast"]);
  });

  it("@req UX-TV-06 switches the shell to another top bar tab and closes the page onto it", async () => {
    setCurrentTvSection("library");
    const renderer = await render("movie-1");
    const bar = renderer.root.find((node) => (node.type as unknown) === "TvTopBar");
    expect(bar.props.active).toBe("library");
    const before = ctl.wentBack;
    await act(async () => {
      bar.props.onSelect("search");
    });
    expect(ctl.sections).toEqual(["search"]);
    expect(ctl.wentBack).toBe(before + 1);
    await act(async () => {
      bar.props.onSelect("library");
    });
    expect(ctl.sections).toEqual(["search"]);
    expect(ctl.wentBack).toBe(before + 2);
  });
});

describe("TV title page backdrop (TV-DETAILS-BACKDROP-001)", () => {
  // On the Android TV emulator (2026-11-13) the backdrop never showed: the picture had a mask and sat in a group with
  // another mask, and react-native-svg on Android draws nothing for that. The Svg also spanned the whole width, its own
  // width prop overriding the 72 % in its style.
  it("@req UX-TV-06 draws the picture at 30 % under one mask on the right 72 %, with no mask inside another", async () => {
    ctl.details["movie-bd"] = { ...movie, id: "movie-bd", backdropPath: "/bd.jpg" };
    ctl.backdropUrl = "file:///cache/metadata-images/bd";
    try {
      const renderer = await render("movie-bd");
      const box = one(renderer, "tv-details-backdrop");
      const images = box.findAll((node) => String(node.type) === "SvgImage");
      const masks = box.findAll((node) => String(node.type) === "Mask");
      const masked = box.findAll((node) => typeof node.type === "string" && node.props.mask !== undefined);
      console.info(
        "[TV-DETAILS-BACKDROP-001] backdrop",
        JSON.stringify({ style: box.props.style, images: images.map((n) => n.props.href), masks: masks.map((n) => n.props.id), masked: masked.map((n) => n.type) }),
      );
      expect(box.type).toBe("View");
      expect(box.props.style).toMatchObject({ position: "absolute", top: 0, right: 0, width: "72%" });
      expect(images).toHaveLength(1);
      expect(images[0].props.href).toEqual({ uri: "file:///cache/metadata-images/bd" });
      expect(images[0].props.opacity).toBe(0.3);
      expect(masks).toHaveLength(1);
      expect(masks[0].findAll((node) => String(node.type) === "Rect")).toHaveLength(2);
      // Exactly one masked element, the picture itself, using the one mask.
      expect(masked).toEqual([images[0]]);
      expect(images[0].props.mask).toBe(`url(#${String(masks[0].props.id)})`);
    } finally {
      ctl.backdropUrl = null;
      delete ctl.details["movie-bd"];
    }
  });

  // DETAILS-HERO-BLANK-001 (@bugfix @regression-proof): react-native-svg on iOS drew nothing of a picture under a mask in
  // the default objectBoundingBox units (the phone hero was blank on the iOS 26 simulator); in user space it draws.
  it("@req UX-TV-06 masks the picture with a mask spanning the whole backdrop in user space", async () => {
    ctl.details["movie-bd"] = { ...movie, id: "movie-bd", backdropPath: "/bd.jpg" };
    ctl.backdropUrl = "file:///cache/metadata-images/bd";
    try {
      const renderer = await render("movie-bd");
      const masks = one(renderer, "tv-details-backdrop").findAll((node) => String(node.type) === "Mask");
      expect(masks).toHaveLength(1);
      expect(masks[0].props).toMatchObject({ x: "0", y: "0", width: "100%", height: "100%", maskUnits: "userSpaceOnUse" });
    } finally {
      ctl.backdropUrl = null;
      delete ctl.details["movie-bd"];
    }
  });

  it("@bugfix @regression-proof @req UX-WAIT-08[badger-tv] a new backdrop loads unseen under the one on screen and takes its place in one step", async () => {
    ctl.details["movie-bd"] = { ...movie, id: "movie-bd", backdropPath: "/bd.jpg" };
    ctl.backdropUrl = "file:///old";
    try {
      const renderer = await render("movie-bd");
      const layers = (phase: string) => {
        const drawn = one(renderer, "tv-details-backdrop")
          .findAll((node) => String(node.type) === "SvgImage")
          .map((node) => [node.props.href.uri, node.props.opacity]);
        console.info(`[UX-WAIT-08 tv backdrop] ${phase}`, JSON.stringify(drawn));
        return drawn;
      };
      const drawn = (uri: string) =>
        act(async () => one(renderer, "tv-details-backdrop").find((node) => String(node.type) === "SvgImage" && node.props.href.uri === uri).props.onLoad());
      await drawn("file:///old");
      expect(layers("old shown")).toEqual([["file:///old", 0.3]]);
      ctl.backdropUrl = "file:///new";
      await act(async () => renderer.update(<TvMediaDetailsScreen />));
      expect(layers("new one loads")).toEqual([["file:///new", 0], ["file:///old", 0.3]]);
      await drawn("file:///new");
      expect(layers("swapped")).toEqual([["file:///new", 0.3]]);
    } finally {
      ctl.backdropUrl = null;
      delete ctl.details["movie-bd"];
    }
  });

  it("draws no backdrop while the title has none", async () => {
    const renderer = await render("movie-1");
    expect(renderer.root.findAll((node) => node.props.testID === "tv-details-backdrop")).toHaveLength(0);
  });
});

describe("TV Delete season (LIB-OPS-05)", () => {
  const dialog = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll((node) => (node.type as unknown) === "TvListDialog" && node.props.testID === testID);
  const moreItemIds = async (renderer: ReactTestRenderer) => {
    await act(async () => {
      one(renderer, "tv-details-more").props.onPress();
    });
    const [more] = dialog(renderer, "tv-details-more-dialog");
    return (more!.props.items as Array<{ testID: string; label: string }>).map((item) => ({ testID: item.testID, label: item.label }));
  };
  const openConfirm = async (renderer: ReactTestRenderer) => {
    await moreItemIds(renderer);
    const [more] = dialog(renderer, "tv-details-more-dialog");
    const item = (more!.props.items as Array<{ testID: string; onPress: () => void }>).find((entry) => entry.testID === "tv-details-delete-season");
    await act(async () => {
      item!.onPress();
    });
    const [confirm] = dialog(renderer, "tv-details-delete-season-dialog");
    return confirm!;
  };
  const press = async (confirm: ReactTestInstance, key: string) => {
    const item = (confirm.props.items as Array<{ key: string; onPress: () => void }>).find((entry) => entry.key === key);
    await act(async () => {
      item!.onPress();
    });
    await settle();
  };

  // @req LIB-OPS-05[badger-tv]
  it("offers Delete season in the … menu for the open season when it has episode files, naming the season", async () => {
    const renderer = await render("show-1");
    const items = await moreItemIds(renderer);
    console.info("[LIB-OPS-05] more items on show-1 season 1", JSON.stringify(items));
    expect(items).toEqual([
      { testID: "tv-details-delete-season", label: "Delete Season 1" },
      { testID: "tv-details-delete", label: "Delete" },
    ]);
  });

  // @req LIB-OPS-05[badger-tv]
  it("does not offer Delete season for a season without any episode file, nor on a movie", async () => {
    const renderer = await render("show-2");
    await act(async () => {
      one(renderer, "tv-details-season-2").props.onFocus();
    });
    const items = await moreItemIds(renderer);
    console.info("[LIB-OPS-05] more items on show-2 season 2 (no file)", JSON.stringify(items));
    expect(items.map((item) => item.testID)).toEqual(["tv-details-delete"]);
    const movieItems = await moreItemIds(await render("movie-1"));
    expect(movieItems.map((item) => item.testID)).toEqual(["tv-details-delete"]);
  });

  // @req LIB-OPS-05[badger-tv]
  it("asks first, like Delete for the title: names the season and the show, says it is permanent, focus on Cancel", async () => {
    const renderer = await render("show-1");
    const confirm = await openConfirm(renderer);
    const items = (confirm.props.items as Array<{ key: string; testID: string; danger?: boolean }>).map(({ key, testID, danger }) => ({ key, testID, danger }));
    console.info("[LIB-OPS-05] confirm", JSON.stringify({ title: confirm.props.title, message: confirm.props.message, items }));
    expect(confirm.props.title).toBe("Delete Season 1 of Game of Thrones?");
    expect(confirm.props.message).toContain("Season 1");
    expect(confirm.props.message).toContain("Game of Thrones");
    expect(confirm.props.message).toContain("This cannot be undone.");
    expect(confirm.props.initialFocusKey).toBe("cancel");
    expect(items).toEqual([
      { key: "cancel", testID: "tv-details-delete-season-cancel", danger: undefined },
      { key: "confirm", testID: "tv-details-delete-season-confirm", danger: true },
    ]);
    expect(dialog(renderer, "tv-details-more-dialog")).toHaveLength(0);

    await press(confirm, "cancel");
    expect(dialog(renderer, "tv-details-delete-season-dialog")).toHaveLength(0);
    expect(ctl.seasonDeletes).toEqual([]);
  });

  // @req LIB-OPS-05[badger-tv]
  it("confirming deletes the open season's files, stays on the show and reads it again", async () => {
    const renderer = await render("show-1");
    const confirm = await openConfirm(renderer);
    const readsBefore = ctl.detailsReads;
    await press(confirm, "confirm");
    console.info("[LIB-OPS-05] after confirm", JSON.stringify({ deletes: ctl.seasonDeletes, reads: ctl.detailsReads - readsBefore, wentBack: ctl.wentBack }));
    expect(ctl.seasonDeletes).toEqual([{ mediaId: "show-1", seasonNumber: 1 }]);
    expect(dialog(renderer, "tv-details-delete-season-dialog")).toHaveLength(0);
    expect(ctl.navigated).toEqual([]);
    expect(ctl.detailsReads).toBeGreaterThan(readsBefore);
    expect(allText(renderer)).not.toContain("Could not delete this season.");
  });

  // @req LIB-OPS-05[badger-tv]
  it("a failed delete (storage unreachable) closes the confirm and says so on the page", async () => {
    ctl.seasonDeleteError = new Error("storage down");
    const renderer = await render("show-1");
    const wentBack = ctl.wentBack;
    await press(await openConfirm(renderer), "confirm");
    console.info("[LIB-OPS-05] failed delete", JSON.stringify({ deletes: ctl.seasonDeletes }));
    expect(ctl.seasonDeletes).toEqual([{ mediaId: "show-1", seasonNumber: 1 }]);
    expect(dialog(renderer, "tv-details-delete-season-dialog")).toHaveLength(0);
    expect(allText(renderer)).toContain("Could not delete this season.");
    expect(ctl.wentBack).toBe(wentBack);
  });
});

/**
 * TV-DETAILS-GONE-001 (UX-CRASH-02): a title that is not in the library (deleted on another device, or removed by a
 * sync while its page is open) left the TV page on "Could not load this title." with a Retry that could never work.
 * The read answered "no such title", which is not a failure: the page now says it is no longer in the library and
 * goes back (the remote's Back target), logged at INFO.
 *
 * @bugfix @regression-proof
 * @req UX-CRASH-02[badger-tv]
 */
describe("TV details when the title is gone (TV-DETAILS-GONE-001)", () => {
  it("goes back instead of offering Retry for a title the library no longer has", async () => {
    const wentBack = ctl.wentBack;
    console.info("[TV-DETAILS-GONE-001] phase: open a title the library does not have");
    const renderer = await render("gone-1");
    await settle();
    console.info("[TV-DETAILS-GONE-001] state", JSON.stringify({ wentBack: ctl.wentBack - wentBack, reads: ctl.detailsReads }));
    expect(ctl.wentBack - wentBack).toBe(1);
    renderer.unmount();
  });

  it("goes back when a sync removes the title while its page is open", async () => {
    const wentBack = ctl.wentBack;
    console.info("[TV-DETAILS-GONE-001] phase: the title is on screen");
    ctl.details["vanishing-1"] = movie;
    const renderer = await render("vanishing-1");
    await settle();
    expect(byId(renderer, "tv-details-play")).toHaveLength(1);
    expect(ctl.wentBack - wentBack).toBe(0);
    console.info("[TV-DETAILS-GONE-001] phase: a sync removes it, the page regains focus");
    delete ctl.details["vanishing-1"];
    bumpLibraryRevision();
    await act(async () => {
      ctl.focusListeners.slice().forEach((listener) => listener());
    });
    await settle();
    console.info("[TV-DETAILS-GONE-001] state", JSON.stringify({ wentBack: ctl.wentBack - wentBack }));
    expect(ctl.wentBack - wentBack).toBe(1);
    renderer.unmount();
  });
});

/**
 * TV-DETAILS-SUBGET-001: the TV title page had no "Get subtitles" button, only its player did, so a movie's or an
 * episode's subtitles could not be fetched without starting it. The real panel and the real shared flow run here; only
 * the metadata service and the vault are fakes.
 */
describe("Get subtitles on the TV title page (TV-DETAILS-SUBGET-001)", () => {
  const log = (label: string, value: unknown) => console.info(`[TV-DETAILS-SUBGET-001] ${label}`, JSON.stringify(value));

  const subMovie = {
    ...movie,
    id: "movie-sub",
    catalogId: 45745,
    files: [{ id: "mf", season: null, episode: null, filename: "The Orchard House (2005) 1080p WEB-DL-final.mkv" }],
  } as unknown as MediaDetails;
  const subShow = {
    ...show,
    id: "show-sub",
    catalogId: 1399,
    files: [
      { id: "f1", season: 1, episode: 1, filename: "GoT.S01E01.mkv" },
      { id: "f2", season: 1, episode: 2, filename: "GoT.S01E02.mkv" },
    ],
  } as unknown as MediaDetails;

  const candidate = (fileId: number, language: string, extra: Partial<SubtitleFetchCandidate> = {}): SubtitleFetchCandidate => ({
    fileId,
    language,
    hearingImpaired: false,
    foreignPartsOnly: false,
    release: `Release ${fileId} by uploader-z`,
    fileName: `upload-${fileId}.srt`,
    downloadCount: 10,
    ready: true,
    ...extra,
  });
  const answer = (...subtitles: SubtitleFetchCandidate[]) => {
    ctl.searchSubtitles = async () => ({ reachable: true, subtitles });
  };

  const press = async (renderer: ReactTestRenderer, testID: string) => {
    await act(async () => {
      one(renderer, testID).props.onPress();
    });
    await settle();
  };
  const openMovie = async (): Promise<ReactTestRenderer> => {
    ctl.details["movie-sub"] = subMovie;
    const renderer = await render("movie-sub");
    await act(async () => {
      one(renderer, "tv-details-tab-versions").props.onFocus();
    });
    return renderer;
  };
  const openEpisode = async (): Promise<ReactTestRenderer> => {
    ctl.details["show-sub"] = subShow;
    const renderer = await render("show-sub");
    await press(renderer, "tv-details-episode-info-1-2");
    return renderer;
  };
  const entries = (renderer: ReactTestRenderer) => byId(renderer, "subtitle-fetch-entry");
  const entryNames = (renderer: ReactTestRenderer) => entries(renderer).map(textOf);
  const pick = async (renderer: ReactTestRenderer, name: string) => {
    const entry = entries(renderer).find((node) => textOf(node) === name);
    if (!entry) throw new Error(`no entry ${name} in ${JSON.stringify(entryNames(renderer))}`);
    await act(async () => {
      entry.props.onPress();
    });
    await settle();
  };
  const storedTracks = () => ctl.stored.filter(({ call }) => call === "addTrack").map(({ args }) => args[0]);

  /**
   * @req PLAY-SUBGET-01[badger-tv]
   * @req PLAY-SUBGET-14[badger-tv]
   * @req PLAY-SUBGET-17[badger-tv]
   * @req PLAY-SUBGET-19[badger-tv]
   */
  it("fetches a movie's subtitles by catalog id, stores them under the entry's name and remembers the pick", async () => {
    answer(candidate(11, "fr"));
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    log("searched", ctl.subtitleSearches);
    expect(ctl.subtitleSearches).toEqual([{ type: "movie", id: 45745 } satisfies SubtitleFetchRequest]);
    expect(entryNames(renderer)).toEqual(["French"]);
    expect(allText(renderer)).not.toMatch(/uploader-z|upload-11/);

    await pick(renderer, "French");
    log("stored", ctl.stored);
    expect(ctl.subtitleDownloads).toEqual([11]);
    // The whole file, then its pieces (PLAY-TRACK-10): one upload or more, all before the track is added.
    expect([...new Set(ctl.stored.map(({ call }) => call))]).toEqual(["upload", "setting", "addTrack", "prefs"]);
    expect(storedTracks()).toMatchObject([
      { mediaId: "movie-sub", episodeId: null, language: "fr", label: "French", objectKey: "obj-new", source: "fetched:11" },
    ]);
    expect(ctl.stored.at(-1)?.args).toContainEqual(subtitlePickPatch({ language: "fr", format: "srt", source: "fetched:11" }));
    expect(allText(renderer)).toContain("French added");
    renderer.unmount();
  });

  /**
   * @why Seen on the Android TV emulator 2026-12-26: "Done" held the focus and nothing showed it. The amber ring was drawn
   *   inside an amber button; only the gap of the outside ring keeps it visible there.
   * @bugfix @regression-proof
   * @req UX-TV-35[badger-tv]
   */
  it("shows the remote's focus on the filled Done button: the ring is outside it, with the gap", async () => {
    answer(candidate(11, "fr"));
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    await pick(renderer, "French");
    const [done] = byId(renderer, "subtitle-fetch-done").filter((node) => String(node.type) === "TvFocusable");
    log("Done", { ring: done?.props.ring, preferred: done?.props.hasTVPreferredFocus });
    expect(done?.props.hasTVPreferredFocus).toBe(true);
    expect(done?.props.ring).toBe("outside");
    renderer.unmount();
  });

  /**
   * @why Seen on the Android TV emulator 2026-12-26: the fetched language took a new line above the button after the card
   *   closed, and the focused button slid under the bottom edge.
   * @bugfix @regression-proof
   * @req PLAY-SUBGET-01[badger-tv]
   */
  it("keeps the focused button whole on screen when the subtitle list above it grows", async () => {
    ctl.os = "android";
    const renderer = await openMovie();
    const button = () => one(renderer, "tv-details-get-subtitles").props;
    const layout = () => act(async () => button().onLayout?.({ nativeEvent: {} }));
    ctl.scrolledToEnd = 0;
    await layout();
    const unfocused = ctl.scrolledToEnd;
    await act(async () => button().onFocus());
    const onFocus = ctl.scrolledToEnd;
    await layout();
    const grown = ctl.scrolledToEnd;
    await act(async () => button().onBlur?.());
    await layout();
    log("scrolls to the end", { unfocused, onFocus, grown, left: ctl.scrolledToEnd });
    expect([unfocused, onFocus, grown, ctl.scrolledToEnd]).toEqual([0, 1, 2, 2]);
    renderer.unmount();
  });

  /**
   * @req PLAY-SUBGET-01[badger-tv]
   * @req PLAY-SUBGET-14[badger-tv]
   */
  it("fetches one episode's subtitles from its panel, by the show's catalog id, season and episode", async () => {
    answer(candidate(21, "es"));
    const renderer = await openEpisode();
    await press(renderer, "tv-details-episode-panel-get-subtitles");
    log("searched", ctl.subtitleSearches);
    expect(ctl.subtitleSearches).toEqual([{ type: "tv", id: 1399, season: 1, episode: 2 } satisfies SubtitleFetchRequest]);
    await pick(renderer, "Spanish");
    log("stored", storedTracks());
    expect(storedTracks()).toMatchObject([{ mediaId: "show-sub", episodeId: "e2", language: "es", label: "Spanish" }]);
    renderer.unmount();
  });

  /**
   * @why Seen on Chris's TV 2026-12-29: Back sat under the languages, off the bottom of the screen.
   * @bugfix @regression-proof
   * @req PLAY-SUBGET-27[badger-mobile,badger-tv]
   */
  it("keeps Back above the languages, outside the scrolling list, with the focus on the first language", async () => {
    answer(candidate(1, "fr"), candidate(2, "es"));
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    const focusable = (testID: string) => renderer.root.findAll((node) => node.props.testID === testID && String(node.type) === "TvFocusable");
    const order = renderer.root
      .findAll((node) => ["subtitle-fetch-back", "subtitle-fetch-list"].includes(node.props.testID))
      .map((node) => node.props.testID as string);
    const [list] = byId(renderer, "subtitle-fetch-list");
    const inList = list!.findAll((node) => node.props.testID === "subtitle-fetch-back").length;
    const preferred = {
      entries: focusable("subtitle-fetch-entry").map((node) => !!node.props.hasTVPreferredFocus),
      back: focusable("subtitle-fetch-back").map((node) => !!node.props.hasTVPreferredFocus),
    };
    log("Back and the list", { order: [...new Set(order)], inList, preferred });
    expect([...new Set(order)]).toEqual(["subtitle-fetch-back", "subtitle-fetch-list"]);
    expect(inList).toBe(0);
    expect(preferred).toEqual({ entries: [true, false], back: [false] });
    renderer.unmount();
  });

  /**
   * @why Seen on the TV emulator 2026-12-29: in the player, Down from the first language went to the Play button hidden
   * behind the card. The player and this page render the same card.
   * @bugfix @regression-proof
   * @req PLAY-SUBGET-27[badger-tv]
   */
  it("keeps the remote's focus inside the card in all four directions", async () => {
    answer(candidate(1, "fr"));
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    const [card] = byId(renderer, "tv-details-subtitle-fetch");
    const { trapFocusUp, trapFocusDown, trapFocusLeft, trapFocusRight } = card!.props;
    const traps = { trapFocusUp, trapFocusDown, trapFocusLeft, trapFocusRight };
    log("the card's focus traps", traps);
    expect(traps).toEqual({ trapFocusUp: true, trapFocusDown: true, trapFocusLeft: true, trapFocusRight: true });
    renderer.unmount();
  });

  /** @req PLAY-SUBGET-25[badger-mobile,badger-tv] */
  it("names no source under the languages, even when an older service still sends a credit", async () => {
    const credit = { text: "Subtitles provided by", name: "Example Subtitles", url: "https://subtitles.example" };
    ctl.searchSubtitles = async () => ({ reachable: true, subtitles: [candidate(1, "fr")], credit });
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    expect(entries(renderer).length).toBeGreaterThan(0);
    const shown = JSON.stringify(renderer.toJSON());
    log("credit in the panel", { named: /provided by|Example Subtitles/.test(shown) });
    expect(shown).not.toMatch(/provided by|Example Subtitles|subtitles\.example/);
    renderer.unmount();
  });

  /** @req PLAY-SUBGET-27[badger-tv] */
  it("gives Back the focus when nothing was found", async () => {
    answer();
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    const back = byId(renderer, "subtitle-fetch-back").filter((node) => String(node.type) === "TvFocusable");
    log("Back with nothing found", back.map((node) => node.props.hasTVPreferredFocus));
    expect(back.map((node) => node.props.hasTVPreferredFocus)).toEqual([true]);
    renderer.unmount();
  });

  /** @req PLAY-SUBGET-05[badger-tv] */
  it("says it is looking, then lists only the languages found, with none chosen for the user", async () => {
    const search = Promise.withResolvers<unknown>();
    ctl.searchSubtitles = () => search.promise;
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    log("while searching", { looking: byId(renderer, "subtitle-fetch-looking").length, entries: entries(renderer).length });
    expect(byId(renderer, "subtitle-fetch-looking")).toHaveLength(1);
    expect(byId(renderer, "subtitle-fetch-list")).toHaveLength(0);

    await act(async () => search.resolve({ reachable: true, subtitles: [candidate(1, "fr"), candidate(2, "es")] }));
    await settle();
    log("found", entryNames(renderer));
    expect(byId(renderer, "subtitle-fetch-looking")).toHaveLength(0);
    expect(entryNames(renderer).sort()).toEqual(["French", "Spanish"]);
    expect(ctl.subtitleDownloads).toEqual([]);
    expect(ctl.stored).toEqual([]);
    renderer.unmount();
  });

  /** @req PLAY-SUBGET-05[badger-tv] */
  it("shows no language list when nothing is found", async () => {
    answer();
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    log("nothing found", { none: byId(renderer, "subtitle-fetch-none").length });
    expect(byId(renderer, "subtitle-fetch-none")).toHaveLength(1);
    expect(entries(renderer)).toHaveLength(0);
    renderer.unmount();
  });

  /**
   * @req PLAY-SUBGET-06[badger-tv]
   * @req PLAY-SUBGET-15[badger-tv]
   * @req PLAY-SUBGET-16[badger-tv]
   */
  it("lists one entry per language and kind, and takes the file made for this version over a more downloaded one", async () => {
    answer(
      candidate(31, "fr", { downloadCount: 9000, release: "The Orchard House (2005) 1080p BluRay-other" }),
      candidate(32, "fr", { downloadCount: 5, release: "The Orchard House (2005) 1080p WEB-DL-final" }),
      candidate(33, "fr", { hearingImpaired: true }),
      candidate(34, "fr", { foreignPartsOnly: true }),
    );
    const renderer = await openMovie();
    await press(renderer, "tv-details-get-subtitles");
    log("entries", entryNames(renderer));
    expect(entryNames(renderer).sort()).toEqual(["French", "French (Foreign parts only)", "French (Hearing impaired)"]);
    await pick(renderer, "French");
    log("downloaded", ctl.subtitleDownloads);
    expect(ctl.subtitleDownloads).toEqual([32]);
    renderer.unmount();
  });

  /** @req PLAY-SUBGET-01[badger-tv] */
  it("closes only the search on Back, reads the tracks again and gives the focus back to its button", async () => {
    answer(candidate(41, "fr"));
    const renderer = await openEpisode();
    await press(renderer, "tv-details-episode-panel-get-subtitles");
    expect(byId(renderer, "tv-details-subtitle-fetch")).toHaveLength(1);
    const reads = ctl.detailsReads;
    ctl.focused.length = 0;
    // The later listener runs first, as on the device.
    await act(async () => {
      expect(ctl.backListeners.at(-1)?.()).toBe(true);
    });
    await settle();
    log("after Back", { focused: ctl.focused, reads: ctl.detailsReads - reads });
    expect(byId(renderer, "tv-details-subtitle-fetch")).toHaveLength(0);
    expect(byId(renderer, "tv-details-episode-panel-get-subtitles")).toHaveLength(1);
    expect(ctl.focused).toContain("tv-details-episode-panel-get-subtitles");
    expect(ctl.detailsReads).toBeGreaterThan(reads);
    renderer.unmount();
  });

  /** @req PLAY-SUBGET-01[badger-tv] */
  it("greys the button offline, and has none for a title with no catalog id", async () => {
    ctl.online = false;
    const offline = await openMovie();
    const button = one(offline, "tv-details-get-subtitles");
    log("offline", { disabled: button.props.disabled, label: button.props.accessibilityLabel });
    expect(button.props.disabled).toBe(true);
    offline.unmount();

    ctl.online = true;
    const unidentified = await render("movie-1");
    await act(async () => {
      one(unidentified, "tv-details-tab-versions").props.onFocus();
    });
    expect(byId(unidentified, "tv-details-get-subtitles")).toHaveLength(0);
    unidentified.unmount();
  });
});
