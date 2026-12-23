/**
 * @test-id TV-COVER-ORDER-001
 * @level integration (real Home rows, cards, covers, cache and queue; storage, files and positions are fakes)
 * @req UX-WAIT-07
 * @why A TV row mounts all its cards at once (the remote only reaches mounted cards), so Home asked for every cover, the
 *   hidden ones included, at the same moment. It must ask for the visible covers of each row, top row first, and only
 *   then for the hidden ones.
 */
import React from "react";
import { act } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";
import { ARTWORK_DOWNLOADS_NATIVE } from "@space/shared/artworkQueue";
import { edge, finishAll, keyOf, PER_RAIL, railItems, RAILS, refOf, resetEdge, screenOrder, shownPictures, showRails, VISIBLE } from "../../tests/setup/coverOrder";

vi.mock("react-native", async () => ({
  ...(await import("../../tests/setup/reactNativeMock")).reactNativeBase(),
  FlatList: (await import("../../tests/setup/coverOrder")).FlatList,
}));
vi.mock("react-native-fs", async () => (await import("../../tests/setup/coverOrder")).fsMock);
vi.mock("react-native-quick-crypto", async () => (await import("../../tests/setup/coverOrder")).quickCryptoMock());
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  downloadStorageObjectViaTunnel: (await import("../../tests/setup/coverOrder")).downloadStorageObjectViaTunnel,
}));
vi.mock("../lib/crypto", async () => (await import("../../tests/setup/coverOrder")).cryptoMock);
vi.mock("../lib/onboarding", () => ({ getStoredLibraryKey: async () => "library-key" }));
vi.mock("@space/mobile-media-proxy/reachability", () => ({ onReachable: () => () => undefined }));
vi.mock("../store/auth", () => ({ useAuth: () => ({ token: "session-token", loading: false }) }));
vi.mock("../lib/metadata/runtime", () => ({}));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("lucide-react-native", () => new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : () => null), has: () => true }));
vi.mock("../lib/downloads/downloadsStore", () => ({ useIsMediaDownloaded: () => false }));
vi.mock("../lib/useLibraryOnline", () => ({ useLibraryOnline: () => true }));
vi.mock("@space/mobile-shell/components", () => ({ SkyCover: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("./lib/useFocusAfterScreenAppears", () => ({ useFocusAfterScreenAppears: () => () => undefined }));

import { clearAssetUrlCache, getDecryptedAssetUrl } from "../lib/assets";
import { TvRail } from "./components/TvRail";

const home = () => (
  <>
    {Array.from({ length: RAILS }, (_, rail) => (
      <TvRail key={rail} title={`Row ${rail}`} items={railItems(rail)} cardWidth={150} onOpenMedia={() => undefined} />
    ))}
  </>
);

describe("the TV's Home covers load in screen order (UX-WAIT-07)", () => {
  beforeEach(async () => {
    await clearAssetUrlCache();
    resetEdge();
  });

  it("asks for each row's visible covers, top row first, then for the ones the rows hide", async () => {
    const tree = await showRails(home(), []);
    expect(edge.requested).toHaveLength(ARTWORK_DOWNLOADS_NATIVE);
    await finishAll();
    expect(edge.requested).toEqual(screenOrder());
    act(() => tree.unmount());
  });

  it("asks next for the covers the remote moved a row to", async () => {
    const scrolled = [0, 0, 0];
    const tree = await showRails(home(), scrolled);
    scrolled[1] = PER_RAIL - VISIBLE;
    await finishAll();
    const reached = Array.from({ length: VISIBLE }, (_, index) => keyOf(1, PER_RAIL - VISIBLE + index));
    expect(edge.requested.slice(ARTWORK_DOWNLOADS_NATIVE, ARTWORK_DOWNLOADS_NATIVE + VISIBLE)).toEqual(reached);
    act(() => tree.unmount());
  });

  it("shows a cover already on the TV while every download is still running", async () => {
    edge.held = false;
    const kept = await getDecryptedAssetUrl(refOf(2, 0), async () => ({ token: "session-token", keyBase64: "library-key" }));
    edge.held = true;
    const tree = await showRails(home(), []);
    expect(shownPictures(tree)).toContain(kept);
    expect(edge.open).toHaveLength(ARTWORK_DOWNLOADS_NATIVE);
    expect(edge.requested).not.toContain(keyOf(2, 0));
    await finishAll();
    act(() => tree.unmount());
  });
});
