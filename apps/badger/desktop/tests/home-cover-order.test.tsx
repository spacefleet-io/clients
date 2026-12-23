// @vitest-environment jsdom
/**
 * @test-id BADGER-DESKTOP-COVER-ORDER-001
 * @level integration (real Home page, cards, covers and queue; the library provider, storage and page layout are fakes)
 * @req UX-WAIT-07
 * @why Home asked for all its covers at the same moment, so the ones on screen shared the connection with the ones each
 *   row hides. Home must ask for the visible covers of each row, top row first, and only then for the hidden ones.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARTWORK_DOWNLOADS } from "@space/shared/artworkQueue";

const ROW_IDS = [28, 35, 18];
const PER_ROW = 10;
const VISIBLE = 6;
const CARD = { width: 160, height: 240, gap: 10 };

type Item = { id: string; title: string; type: "movie"; genres: number[]; posterPath: string; addedAt: string; hasFiles: boolean; year: string };
const lib = vi.hoisted(() => ({
  media: [] as unknown[],
  playlists: [] as never[],
  jobs: { activeJobs: [] as never[], completedJobs: [] as never[] },
  ingestion: { openIngestion: () => undefined },
  offline: new Map(),
  playback: { handlePlayMedia: () => undefined, pendingPlayId: null, playPending: false, playSpinnerVisible: false, playbackMount: null },
  layout: { value: "" },
  cache: new Map<string, string>(),
  requested: [] as string[],
  open: [] as Array<() => void>,
}));

vi.mock("react-i18next", () => {
  const translation = { t: (key: string) => key, i18n: { language: "en" } };
  return { useTranslation: () => translation };
});
vi.mock("@/lib/libraryContext", async () => {
  const { dedupeMediaByIdentity } = await vi.importActual<typeof import("../src/renderer/src/lib/libraryMediaDedupe")>(
    "../src/renderer/src/lib/libraryMediaDedupe"
  );
  const shell = { loading: false, error: null };
  const data = { media: lib.media, playlists: lib.playlists };
  const actions = {
    listPlaylistItems: () => [],
    getSystemPlaylistId: () => null,
    getSharedSetting: (key: string) => (key === "dashboard_layout_v1" ? lib.layout : null),
    setSharedSetting: async () => undefined,
  };
  return {
    dedupeMediaByIdentity,
    isOfflineModeFallbackMessage: () => false,
    isSyncUnavailableFallbackMessage: () => false,
    splitMedia: (items: unknown[]) => ({ movies: items, tv: [] }),
    useLibraryShell: () => shell,
    useLibraryData: () => data,
    useLibraryActions: () => actions,
  };
});
vi.mock("@/lib/labJobs", () => ({ useLabJobsData: () => lib.jobs }));
vi.mock("@/lib/ingestionContext", () => ({ useIngestion: () => lib.ingestion }));
vi.mock("@/lib/offlineState", () => ({ useOfflineStateByMediaId: () => lib.offline }));
vi.mock("@/lib/useLibraryOnline", () => ({ useLibraryOnline: () => true, titleUnavailableOffline: () => false }));
vi.mock("@/lib/useInlinePlayback", () => ({ useInlinePlayback: () => lib.playback }));
vi.mock("@/components/DashboardContinueHero", () => ({ default: () => null }));
vi.mock("../src/renderer/src/components/TopNav", () => ({ default: () => null }));
vi.mock("@space/desktop-shell/tour", () => ({ DesktopTourHost: () => null }));
vi.mock("@/auth", () => ({ useAuth: () => ({ token: "token" }) }));
vi.mock("@/lib/onboarding", () => ({ getStoredLibraryKey: async () => "library-key" }));
vi.mock("@/lib/assets", () => ({
  getDecryptedAssetUrl: (_token: string, _key: string, ref: string) => {
    lib.requested.push(ref);
    return new Promise<string>((resolve) => lib.open.push(() => resolve(`blob:${ref}`)));
  },
  isAssetKey: (value: string | null) => !!value && value.startsWith("asset:"),
}));
vi.mock("@/lib/artworkHeal", () => ({ getDesktopArtworkHealer: () => null }));
vi.mock("@/lib/metadataTickets", () => ({
  resolveArtwork: async () => ({ status: "ok", url: "" }),
  resolveMetadataImage: async () => ({ status: "ok", url: "" }),
  onMetadataTicketsAvailable: () => () => undefined,
}));
vi.mock("@/lib/artworkCache", () => ({
  getRendererArtworkStore: () => ({
    get: async (key: string) => lib.cache.get(key) ?? null,
    put: async () => undefined,
    clear: async () => undefined,
  }),
  currentArtworkSession: () => 1,
  mayWriteArtwork: () => true,
}));
vi.mock("@/lib/playbackBackdrop", () => ({ objectUrlToDataUrl: async () => "data:image/jpeg;base64,COPY" }));

import Dashboard from "../src/renderer/src/pages/Dashboard";

const refOf = (id: string) => `asset:image/jpeg::assets/${id}.txt`;
const titleOf = (genre: number, index: number) => `t${genre}-${index}`;

const box = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;

describe("Badger desktop Home covers load in screen order (UX-WAIT-07)", () => {
  let container: HTMLDivElement;
  let root: Root;
  /** How far each row is scrolled sideways. */
  let scrolled: number[];

  const rows = () => [...container.querySelectorAll<HTMLElement>("[data-artwork-row]")];
  /** Each row's cover refs, left to right, as drawn (a genre row is shuffled). The year follows the title in the text. */
  const drawn = () =>
    rows().map((row) => [...row.children].map((card) => refOf(/t\d+-\d/u.exec(card.textContent ?? "")?.[0] ?? "none")));
  const turns = async (count = 8) => {
    for (let i = 0; i < count; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };
  /** Ends every download, those it lets start included. */
  const finishAll = async () => {
    while (lib.open.length > 0) {
      lib.open.shift()?.();
      await turns(1);
    }
  };

  beforeEach(async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    lib.layout.value = JSON.stringify({ sections: ROW_IDS.map((genreId) => ({ id: `g${genreId}`, type: "genre", genreType: "movie", genreId })) });
    lib.media.splice(
      0,
      lib.media.length,
      ...ROW_IDS.flatMap((genre) =>
        Array.from({ length: PER_ROW }, (_, index): Item => {
          const id = titleOf(genre, index);
          return { id, title: id, type: "movie", genres: [genre], posterPath: refOf(id), addedAt: "2026-11-01T00:00:00.000Z", hasFiles: true, year: "2001" };
        })
      )
    );
    lib.cache.clear();
    lib.requested.length = 0;
    lib.open.length = 0;
    scrolled = ROW_IDS.map(() => 0);
    // jsdom has no layout: each row's cards sit side by side, `VISIBLE` of them inside the row.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const row = this.closest<HTMLElement>("[data-artwork-row]");
      if (!row) return box(0, 0, 0, 0);
      const line = rows().indexOf(row);
      const top = 100 + line * 300;
      if (row === this) return box(0, top, VISIBLE * (CARD.width + CARD.gap), CARD.height);
      const column = [...row.children].findIndex((card) => card.contains(this));
      return box(column * (CARD.width + CARD.gap) - (scrolled[line] ?? 0), top, CARD.width, CARD.height);
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const showHome = async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Dashboard />
        </MemoryRouter>
      );
    });
    await turns();
  };

  it("asks for each row's visible covers, top row first, then for the ones the rows hide", async () => {
    await showHome();
    expect(lib.requested).toHaveLength(ARTWORK_DOWNLOADS);
    await finishAll();
    const lines = drawn();
    expect(lines.map((line) => line.length)).toEqual(ROW_IDS.map(() => PER_ROW));
    expect(lib.requested).toEqual([...lines.flatMap((line) => line.slice(0, VISIBLE)), ...lines.flatMap((line) => line.slice(VISIBLE))]);
  });

  it("asks next for the covers a row was scrolled to", async () => {
    await showHome();
    const lines = drawn();
    const hidden = lines[1]!.slice(VISIBLE);
    scrolled[1] = hidden.length * (CARD.width + CARD.gap);
    await finishAll();
    const next = lib.requested.slice(ARTWORK_DOWNLOADS);
    const lastRow = Math.min(...lines[2]!.slice(0, VISIBLE).map((ref) => next.indexOf(ref)));
    expect(Math.max(...hidden.map((ref) => next.indexOf(ref)))).toBeLessThan(lastRow);
  });

  it("shows a cover already on this computer while every download is still running", async () => {
    const id = titleOf(ROW_IDS[2]!, 0);
    lib.cache.set(`vault|${refOf(id)}`, "data:image/jpeg;base64,KEPT");
    await showHome();
    expect(container.querySelector('img[src="data:image/jpeg;base64,KEPT"]')).not.toBeNull();
    expect(lib.open).toHaveLength(ARTWORK_DOWNLOADS);
    expect(lib.requested).not.toContain(refOf(id));
  });
});
