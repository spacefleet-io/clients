/**
 * @test-id DETAILS-SYNC-QUIET-001
 * @level component
 * @why A title's details page kept flashing its loading state while it was open (seen on a Pixel 10 Pro, 0.1.140,
 *   2026-12-09: Titanic's details read 131 times in three minutes). Each background library sync that carries a title
 *   change (here the artwork copy's per-file playback ops) flips the metadata dataset to "not ready" and back and hands
 *   out a new details reader; the page answered each one by going back to "loading" and re-reading. A sync must refresh
 *   the open page in place: the title stays on screen, the new data replaces it, and "loading" is only the first read.
 *   Rendered with react-test-renderer; the library store is a fake whose identity and dataset status a test flips the
 *   way a sync does.
 *
 * @bugfix
 * @regression-proof red before the fix: 6 loading renders across 3 simulated syncs, and a picked season reset from 2 to 1
 * @req UX-REFRESH-02[badger-mobile]
 * @req UX-REFRESH-02[badger-tv]
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaDetails } from "@space/shared/libraryTypes";
import type * as I18nModule from "@space/mobile-shell/i18n";
import { useMediaDetailsState, type MediaDetailsState } from "../src/lib/useMediaDetailsState";

type FakeLibrary = {
  getMediaDetails: (mediaId: string) => Promise<MediaDetails | null>;
  getEpisodeResumeMap: () => Promise<Record<string, never>>;
  getTrackPrefs: () => Promise<null>;
  datasetStatus: { core: boolean; metadata: boolean; playback: boolean };
  awaitDatasetReady: () => Promise<void>;
};

const ctl = vi.hoisted(() => ({ library: null as unknown, reads: 0 }));

vi.mock("react-native", async () => (await import("./setup/reactNativeMock")).reactNativeBase());
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { language: "en" } }) };
});
vi.mock("@space/metadata-client/react", () => ({ useLocalizedOverview: () => null }));
vi.mock("../src/lib/useLocalizedShowDetails", () => ({ useLocalizedShowDetails: (details: unknown) => details }));
vi.mock("../src/lib/metadata/runtime", () => ({ fetchOverview: async () => null }));
vi.mock("../src/lib/playback/playStartWarm", () => ({ warmPlayStart: () => undefined }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "token" }) }));
vi.mock("../src/store/library", () => ({
  useLibraryActions: () => ctl.library,
  useLibraryStatus: () => ctl.library,
}));

const movie = (posterPath: string): MediaDetails =>
  ({
    id: "titanic",
    type: "movie",
    title: "Titanic",
    posterPath,
    backdropPath: null,
    files: [],
    formats: [],
    trailers: [],
    cast: [],
    seasons: [],
    episodes: [],
    progressPct: 0,
  }) as unknown as MediaDetails;

/** A library store value as the provider hands it out: a new object (and new readers) after every list refresh. */
const libraryValue = (poster: string, metadata = true): FakeLibrary => ({
  getMediaDetails: async () => {
    ctl.reads += 1;
    return movie(poster);
  },
  getEpisodeResumeMap: async () => ({}),
  getTrackPrefs: async () => null,
  datasetStatus: { core: true, metadata, playback: metadata },
  awaitDatasetReady: async () => undefined,
});

const navigation = { addListener: () => () => undefined, canGoBack: () => true, goBack: () => undefined, reset: () => undefined };

describe("useMediaDetailsState during a background sync", () => {
  let renderer: ReactTestRenderer | null = null;
  const states: MediaDetailsState[] = [];
  const Probe = () => {
    states.push(useMediaDetailsState("titanic", navigation, "phone"));
    return null;
  };
  const latest = () => states[states.length - 1]!;
  const render = async () => {
    await act(async () => {
      if (renderer) renderer.update(React.createElement(Probe));
      else renderer = create(React.createElement(Probe));
    });
  };

  beforeEach(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    states.length = 0;
    ctl.reads = 0;
  });
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
  });

  it("keeps the title on screen and refreshes it in place, never going back to loading", async () => {
    ctl.library = libraryValue("/old.jpg");
    await render();
    console.info("details.test.first_read", JSON.stringify({ renders: states.length, reads: ctl.reads, loading: latest().loading }));
    expect(latest().loading).toBe(false);
    expect(latest().details?.posterPath).toBe("/old.jpg");
    const settledAt = states.length;

    // One sync as the phone logged it: metadata "not ready" while the op applies, then ready with the new title.
    for (let sync = 0; sync < 3; sync += 1) {
      ctl.library = libraryValue("/old.jpg", false);
      await render();
      ctl.library = libraryValue(`/copied-${sync}.jpg`);
      await render();
    }

    const afterSync = states.slice(settledAt);
    const loadingRenders = afterSync.filter((state) => state.loading).length;
    const blankRenders = afterSync.filter((state) => state.details === null).length;
    console.info(
      "details.test.after_syncs",
      JSON.stringify({ renders: afterSync.length, reads: ctl.reads, loadingRenders, blankRenders, poster: latest().details?.posterPath })
    );
    expect(loadingRenders).toBe(0);
    expect(blankRenders).toBe(0);
    expect(latest().details?.posterPath).toBe("/copied-2.jpg");
    expect(latest().failed).toBe(false);
  });

  it("still shows loading on the first read and on Retry", async () => {
    ctl.library = { ...libraryValue("/p.jpg"), getMediaDetails: async () => null };
    await render();
    expect(states[0]!.loading).toBe(true);
    expect(latest().failed).toBe(true);
    const beforeRetry = states.length;
    ctl.library = libraryValue("/p.jpg");
    await act(async () => latest().retry());
    console.info("details.test.retry", JSON.stringify({ renders: states.length - beforeRetry, loading: states.slice(beforeRetry).map((s) => s.loading) }));
    expect(states.slice(beforeRetry).some((state) => state.loading)).toBe(true);
    expect(latest().details?.posterPath).toBe("/p.jpg");
    expect(latest().failed).toBe(false);
  });

  it("keeps a removed title's 'could not load' steady through later syncs, and Retry still shows loading", async () => {
    const missing = (metadata = true): FakeLibrary => ({ ...libraryValue("/p.jpg", metadata), getMediaDetails: async () => null });
    ctl.library = missing();
    await render();
    expect(latest().failed).toBe(true);
    const settledAt = states.length;
    for (let sync = 0; sync < 3; sync += 1) {
      ctl.library = missing(false);
      await render();
      ctl.library = missing();
      await render();
    }
    const afterSync = states.slice(settledAt);
    const loadingRenders = afterSync.filter((state) => state.loading).length;
    const notFailedRenders = afterSync.filter((state) => !state.failed).length;
    console.info("details.test.failed_syncs", JSON.stringify({ renders: afterSync.length, loadingRenders, notFailedRenders }));
    expect(loadingRenders).toBe(0);
    expect(notFailedRenders).toBe(0);
    const beforeRetry = states.length;
    await act(async () => latest().retry());
    expect(states.slice(beforeRetry).some((state) => state.loading)).toBe(true);
    expect(latest().failed).toBe(true);
  });

  it("keeps the season tab the viewer picked on a show through a sync", async () => {
    const show = { ...movie("/show.jpg"), type: "tv", seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] } as unknown as MediaDetails;
    ctl.library = { ...libraryValue("/show.jpg"), getMediaDetails: async () => show };
    await render();
    const firstSeason = latest().activeSeason;
    const picked = firstSeason === 1 ? 2 : 1;
    await act(async () => latest().setActiveSeason(picked));
    ctl.library = { ...libraryValue("/show.jpg", false), getMediaDetails: async () => show };
    await render();
    ctl.library = { ...libraryValue("/show.jpg"), getMediaDetails: async () => ({ ...show }) };
    await render();
    console.info("details.test.season", JSON.stringify({ firstSeason, picked, after: latest().activeSeason, loading: latest().loading }));
    expect(latest().activeSeason).toBe(picked);
    expect(latest().loading).toBe(false);
  });
});
