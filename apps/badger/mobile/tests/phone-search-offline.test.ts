/**
 * @test-id MOBILE-SEARCH-OFFLINE-001
 * @level unit
 * @req OFFL-PLAY-03
 * @why Offline, a title or an episode of the phone search that is not downloaded is greyed out and does not open. An
 *   episode counts by its own download, a title by any; online nothing is greyed.
 * @covers apps/badger/mobile/src/components/PhoneSearch.tsx
 */
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, expect, it, vi } from "vitest";

const w = vi.hoisted(() => ({ online: true }));

vi.mock("react-native", () => ({ StyleSheet: { create: <T>(styles: T) => styles } }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined }) }));
vi.mock("@space/mobile-shell/components", () => ({ MobileSearchOverlay: "SearchCard" }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));
vi.mock("../src/components/MediaArtwork", () => ({ MediaArtwork: "MediaArtwork" }));
vi.mock("../src/store/library", () => {
  const media: unknown[] = [];
  const listEpisodesForSearch = async () => [];
  return { useLibraryData: () => ({ media }), useLibraryActions: () => ({ listEpisodesForSearch }) };
});
vi.mock("../src/lib/useLibraryOnline", () => ({ useLibraryOnline: () => w.online }));
vi.mock("../src/lib/downloads/downloadsStore", () => {
  const ids = new Set(["show"]);
  const state = {
    items: [
      { mediaId: "show", status: "completed", seasonNumber: 1, episodeNumber: 2 },
      { mediaId: "show", status: "downloading", seasonNumber: 1, episodeNumber: 3 },
    ],
  };
  return { useDownloadedMediaIds: () => ids, useDownloads: () => state };
});

import { PhoneSearch } from "../src/components/PhoneSearch";

const title = (id: string) => ({ id, title: id, year: "2011", posterPath: null });
const episode = (episodeNumber: number) => ({ id: `e${episodeNumber}`, mediaId: "show", seasonNumber: 1, episodeNumber, title: `e${episodeNumber}`, stillPath: null });

const unavailable = async (): Promise<string[]> => {
  let tree: ReactTestRenderer | undefined;
  await act(async () => void (tree = create(createElement(PhoneSearch, { visible: true, onClose: () => undefined }))));
  const { describe } = tree!.root.find((node) => String(node.type) === "SearchCard").props;
  const items = [
    { kind: "title", media: title("show") },
    { kind: "title", media: title("film") },
    ...[2, 3, 4].map((number) => ({ kind: "episode", episode: episode(number), show: title("show") })),
  ];
  const keys = items.map((item) => describe(item)).filter((row) => row.unavailable).map((row) => row.key);
  await act(async () => tree!.unmount());
  return keys;
};

beforeEach(() => void Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true));

// @bugfix @regression-proof (#9064): offline, the search opened titles that are not downloaded.
it("greys out only what is not downloaded, and only offline", async () => {
  w.online = false;
  expect(await unavailable()).toEqual(["film", "e3", "e4"]);
  w.online = true;
  expect(await unavailable()).toEqual([]);
});
