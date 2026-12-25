// @vitest-environment jsdom
/**
 * @req LIB-LANG-02[badger-desktop]
 * @test-id DESKTOP-TEXTS-LIBRARY-ORDER-001
 * @level unit
 * @bugfix @regression-proof texts-asked-again-after-reload
 *
 * Why: at launch the title's page shows from the snapshot cache before the library opens (LIB-DETAIL-05), or in the same
 * commit as it. Either way the page asked for its texts while no library was registered, skipped the kept synopsis and
 * asked the metadata service again.
 */
import React, { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { localizedOverviews } from "@space/metadata-client";
import { localizedTextKey, serializeLocalizedText } from "@space/shared/localizedTexts";

const LOG = "[DESKTOP-TEXTS-LIBRARY-ORDER-001]";

const { getMetadataDetailsMock } = vi.hoisted(() => ({ getMetadataDetailsMock: vi.fn() }));
vi.mock("@/api", () => ({ searchMetadata: vi.fn(), getMetadataDetails: getMetadataDetailsMock, getMetadataTrailers: vi.fn() }));
vi.mock("@/auth", () => ({ useAuth: () => ({ token: "session" }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));

import { setDesktopTextsLibrary } from "@/lib/metadata";
import { useLocalizedOverview } from "@/lib/useLocalizedOverview";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const FILM = { id: "media-1", type: "movie" as const, catalogId: 900772, overview: "Stored synopsis." };

const rows = new Map<string, { value: string; updatedAt: string }>();
const library = {
  getSetting: async (key: string) => rows.get(key) ?? null,
  setSetting: async (key: string, value: string) => void rows.set(key, { value, updatedAt: "2026-12-25T00:00:00.000Z" }),
};

function DetailPage() {
  return <p>{useLocalizedOverview(FILM)}</p>;
}

/** Registers the library as `libraryContext` does. */
function Provider({ open }: { open: boolean }) {
  useEffect(() => {
    if (!open) return;
    setDesktopTextsLibrary(library);
    return () => setDesktopTextsLibrary(null);
  }, [open]);
  return <DetailPage />;
}

afterEach(() => setDesktopTextsLibrary(null));

it.each([
  ["before the library opens", [false, true]],
  ["together with the library", [true]],
])("a detail page mounted %s reads the kept synopsis and asks nothing", async (_when, renders) => {
  localizedOverviews.clear();
  getMetadataDetailsMock.mockClear();
  getMetadataDetailsMock.mockResolvedValue({ item: { overview: "Asked again.", episodes: [] } });
  // Kept by an earlier session: nothing in memory, the row in the library.
  const kept = { overview: "Kept synopsis.", episodes: [], absent: [], fetchedAt: "2026-12-25T00:00:00.000Z" };
  await library.setSetting(localizedTextKey("movie", FILM.catalogId, "en"), serializeLocalizedText(kept));
  const host = document.createElement("div");
  const root = createRoot(host);
  for (const open of renders) {
    await act(async () => root.render(<Provider open={open} />));
    if (!open) expect(host.textContent).toBe("Stored synopsis.");
  }
  console.info(LOG, "shown", host.textContent, "lookups", getMetadataDetailsMock.mock.calls.length);
  expect(host.textContent).toBe("Kept synopsis.");
  expect(getMetadataDetailsMock).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
