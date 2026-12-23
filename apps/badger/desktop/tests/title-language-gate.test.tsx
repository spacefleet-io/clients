// @vitest-environment jsdom
/**
 * @test-id DESKTOP-TITLE-LANGUAGE-GATE-001
 * @level component (jsdom)
 * @req LIB-LOAD-01[badger-desktop] ACCT-PROF-03[badger-desktop]
 *
 * "How should titles appear?" is never asked over the library shown before the server answered: another device may have
 * answered already, and the answer could not be saved yet. The app shows meanwhile.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const library = vi.hoisted(() => ({
  shell: { loading: false, error: null, datasetStatus: { core: true, metadata: true, playback: false } },
}));
vi.mock("@/lib/libraryContext", () => ({
  useLibraryShell: () => library.shell,
  useLibraryActions: () => ({ getSharedSetting: () => null, setSharedSetting: async () => undefined }),
}));
vi.mock("@/lib/profileStore", () => ({
  useProfiles: () => ({ profiles: [{ id: "main", isMain: true, createdAt: "2030-01-01T00:00:00.000Z" }] }),
}));
vi.mock("@/lib/titleSetsDisplay", () => ({ profileSettingsOf: () => ({}) }));
vi.mock("@/lib/notify", () => ({ notifyError: () => undefined }));
vi.mock("@/lib/titleLanguageSetup", () => ({ settleTitleQuestion: () => undefined, useSetupRunState: () => ({ titleStep: null }) }));
vi.mock("../src/renderer/src/components/profiles/TitleLanguageQuestion", () => ({ default: () => <p>question</p> }));

import TitleLanguageGate from "../src/renderer/src/components/profiles/TitleLanguageGate";

it("asks once the library is open for changes, and shows the app before", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async (label: string) => {
    await act(async () => root.render(<TitleLanguageGate><p>app</p></TitleLanguageGate>));
    console.info(`[title-language-gate:${label}] ${container.textContent}`);
    return container.textContent;
  };
  expect(await render("server-silent")).toBe("app");
  library.shell = { ...library.shell, datasetStatus: { ...library.shell.datasetStatus, playback: true } };
  expect(await render("opened")).toBe("question");
  await act(async () => root.unmount());
});
