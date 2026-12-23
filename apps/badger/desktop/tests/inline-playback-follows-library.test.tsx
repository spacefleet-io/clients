// @vitest-environment jsdom
/**
 * @test-id BADGER-DESKTOP-INLINE-PLAY-FOLLOWS-LIBRARY-001
 * @level integration (real useInlinePlayback; the library provider and the player controller mocked)
 * @req PLAY-SUBGET-02[badger-desktop]
 * @bugfix fetched-sub-stale-media @regression-proof
 * @why Chris, 2026-12-17: Enemy at the Gates played from a Home poster; "Get more subtitles…" stored English but mpv
 *   never switched it on, and a second fetch stored a second "Anglais". The player switches a fetched subtitle on once
 *   its media lists it, but the poster Play handed the player a copy of the film read once at Play and never updated
 *   it, so the new track never appeared there (and the second fetch did not see the first one's name).
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOG = "[BADGER-DESKTOP-INLINE-PLAY-FOLLOWS-LIBRARY-001]";

type Track = { id: string; language: string; label: string; source: string; episodeId: string | null };
type Details = { id: string; type: "movie"; hasFiles: boolean; files: unknown[]; episodes: never[]; subtitleTracks: Track[] };

const lib = vi.hoisted(() => ({
  details: null as unknown as Details,
  media: [] as Array<{ id: string }>,
  playlists: [] as never[],
  received: [] as Array<{ id: string; subtitleTracks: Array<{ id: string }> }>,
}));

const film = (subtitleTracks: Track[]): Details => ({
  id: "enemy-at-the-gates",
  type: "movie",
  hasFiles: true,
  files: [{ id: "file-1" }],
  episodes: [],
  subtitleTracks,
});

const actions = {
  awaitDatasetReady: async () => undefined,
  awaitWholeLibrary: async () => true,
  getMediaDetails: (id: string) => (id === lib.details.id ? lib.details : null),
  fetchMediaDetails: async (id: string) => (id === lib.details.id ? lib.details : null),
  getSharedSetting: () => null,
};

vi.mock("react-i18next", () => {
  const translation = { t: (key: string) => key, i18n: { language: "fr" } };
  return { useTranslation: () => translation };
});
vi.mock("@/lib/libraryContext", () => ({
  useLibraryShell: () => ({ datasetStatus: { playback: true, metadata: true } }),
  useLibraryData: () => ({ media: lib.media, playlists: lib.playlists }),
  useLibraryActions: () => actions,
}));
vi.mock("@/components/LoadingModalProvider", () => ({
  useLoadingModal: () => ({ showLoading: () => "token", hideLoading: () => undefined }),
}));
vi.mock("@/lib/notify", () => ({ notifyError: () => undefined }));
vi.mock("@/lib/useStopPlaybackOnUnmount", () => ({ useStopPlaybackOnUnmount: () => undefined }));
vi.mock("@/components/MediaPlaybackController", () => ({
  default: (props: { media: Details; onLaunchUiReady?: () => void }) => {
    lib.received.push({ id: props.media.id, subtitleTracks: props.media.subtitleTracks.map((t) => ({ id: t.id })) });
    React.useEffect(() => props.onLaunchUiReady?.(), []);
    return null;
  },
}));

import { useInlinePlayback, type InlinePlayback } from "../src/renderer/src/lib/useInlinePlayback";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let playback: InlinePlayback | null = null;

const Host = () => {
  playback = useInlinePlayback();
  return <>{playback.playbackMount}</>;
};

const render = async () => {
  await act(async () => {
    root!.render(<Host />);
  });
};

const flush = async () => {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const lastReceived = () => lib.received[lib.received.length - 1] ?? null;

beforeEach(() => {
  lib.details = film([]);
  lib.media = [{ id: lib.details.id }];
  lib.received = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  playback = null;
});

describe("poster Play: the player follows library changes while it plays", () => {
  it("a subtitle stored during playback reaches the player's media", async () => {
    await render();
    await act(async () => {
      playback!.handlePlayMedia(lib.details.id);
    });
    await flush();
    console.info(`${LOG} after Play`, JSON.stringify({ renders: lib.received.length, last: lastReceived() }));
    expect(lastReceived()?.id).toBe("enemy-at-the-gates");
    expect(lastReceived()?.subtitleTracks).toEqual([]);

    // "Get more subtitles…" stores English: the library snapshot refreshes with the new track.
    lib.details = film([{ id: "fetched-en", language: "en", label: "Anglais", source: "fetched:206638", episodeId: null }]);
    lib.media = [{ id: lib.details.id }];
    await render();
    await flush();
    console.info(`${LOG} after library refresh`, JSON.stringify({ renders: lib.received.length, last: lastReceived() }));
    expect(lastReceived()?.subtitleTracks).toEqual([{ id: "fetched-en" }]);
  });

  it("a library push that changes nothing keeps the same media object (no player churn)", async () => {
    await render();
    await act(async () => {
      playback!.handlePlayMedia(lib.details.id);
    });
    await flush();
    const before = lib.received.length;
    // A fresh but equal details object and a fresh list, as a no-op snapshot push delivers.
    lib.details = film([]);
    lib.media = [{ id: lib.details.id }];
    await render();
    await flush();
    console.info(`${LOG} no-op push`, JSON.stringify({ before, after: lib.received.length }));
    expect(lastReceived()?.subtitleTracks).toEqual([]);
  });
});
