/**
 * @test-id MOBILE-COVER-ORDER-001
 * @level integration (real Home rails, cards, covers, cache and queue; storage, files and positions are fakes)
 * @req UX-WAIT-07
 * @why Home asked for all its covers at the same moment, so the ones on screen shared the connection with the ones each
 *   rail hides. Home must ask for the visible covers of each rail, top rail first, and only then for the hidden ones.
 */
import React from "react";
import { act } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";
import { ARTWORK_DOWNLOADS_NATIVE } from "@space/shared/artworkQueue";
import { edge, finishAll, keyOf, PER_RAIL, railItems, RAILS, refOf, resetEdge, screenOrder, shownPictures, showRails, VISIBLE } from "./setup/coverOrder";

vi.mock("react-native", async () => ({
  ...(await import("./setup/reactNativeMock")).reactNativeBase(),
  FlatList: (await import("./setup/coverOrder")).FlatList,
}));
vi.mock("react-native-fs", async () => (await import("./setup/coverOrder")).fsMock);
vi.mock("react-native-quick-crypto", async () => (await import("./setup/coverOrder")).quickCryptoMock());
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  downloadStorageObjectViaTunnel: (await import("./setup/coverOrder")).downloadStorageObjectViaTunnel,
}));
vi.mock("../src/lib/crypto", async () => (await import("./setup/coverOrder")).cryptoMock);
vi.mock("../src/lib/onboarding", () => ({ getStoredLibraryKey: async () => "library-key" }));
vi.mock("@space/mobile-media-proxy/reachability", () => ({ onReachable: () => () => undefined }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "session-token", loading: false }) }));
vi.mock("../src/lib/metadata/runtime", () => ({}));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
// The real rail alone: the barrel would pull in every shell component.
vi.mock("@space/mobile-shell/components", async () => ({
  MobileHomeRail: (await import("../../../../packages/mobile-shell/src/components/mobile-home-rail")).MobileHomeRail,
}));
vi.mock("lucide-react-native", () => new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : () => null), has: () => true }));
vi.mock("../src/lib/downloads/downloadsStore", () => ({ useIsMediaDownloaded: () => false }));
vi.mock("../src/lib/useLibraryOnline", () => ({ useLibraryOnline: () => true }));

import { PosterRail } from "../src/components/PosterRail";
import { clearAssetUrlCache, getDecryptedAssetUrl } from "../src/lib/assets";

const home = () =>
  React.createElement(
    React.Fragment,
    null,
    ...Array.from({ length: RAILS }, (_, rail) =>
      React.createElement(PosterRail, { key: rail, title: `Rail ${rail}`, items: railItems(rail), cardWidth: 150, onOpenMedia: () => undefined }),
    ),
  );

describe("the phone's Home covers load in screen order (UX-WAIT-07)", () => {
  beforeEach(async () => {
    await clearAssetUrlCache();
    resetEdge();
  });

  it("asks for each rail's visible covers, top rail first, then for the ones the rails hide", async () => {
    const tree = await showRails(home(), []);
    expect(edge.requested).toHaveLength(ARTWORK_DOWNLOADS_NATIVE);
    await finishAll();
    expect(edge.requested).toEqual(screenOrder());
    act(() => tree.unmount());
  });

  it("asks next for the covers a rail was scrolled to", async () => {
    const scrolled = [0, 0, 0];
    const tree = await showRails(home(), scrolled);
    scrolled[1] = PER_RAIL - VISIBLE;
    await finishAll();
    const next = edge.requested.slice(ARTWORK_DOWNLOADS_NATIVE);
    const reached = Array.from({ length: VISIBLE }, (_, index) => keyOf(1, PER_RAIL - VISIBLE + index));
    expect(next.slice(0, reached.length)).toEqual(reached);
    act(() => tree.unmount());
  });

  it("shows a cover already on the phone while every download is still running", async () => {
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
