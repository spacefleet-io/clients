// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-LOG-FOLDER-SETTINGS-001
 * @level integration (real SettingsPage; `window.parrot` mocked)
 * @req UX-SUP-08[parrot]
 * @why Chris 2026-12-17 (chat, local log file): Parrot desktop keeps its log in `<userData>/logs/parrot-main.log`
 *   (rotated at 5 MB); Settings > Help & feedback has "Open log folder", which asks main to open that folder. Without
 *   the preload bridge (a browser preview) the button is off.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopFeedbackStrings } from "@space/desktop-shell/components";
import type { ParrotLanguage } from "../src/shared/ipc";
import { SettingsPage } from "../src/renderer/src/AccountSettings";
import { PARROT_STRINGS } from "../src/renderer/src/i18n";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "[PARROT-DESKTOP-LOG-FOLDER-SETTINGS-001]";

vi.mock("@space/error-report/electron-renderer", () => ({
  createElectronRendererReporting: () => ({ setEnabled: vi.fn(async () => undefined), isEnabled: () => false }),
}));

const BUTTON = '[data-testid="settings-open-log-folder"]';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mount = async (language: ParrotLanguage = "en") => {
  const strings: Record<string, string> = PARROT_STRINGS[language];
  const t = (key: string) => strings[key] ?? key;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <SettingsPage
        t={t as never}
        email="parrot-test@example.test"
        userId="u-test"
        language={language}
        initialSection="support"
        onState={() => undefined}
        onPlan={() => undefined}
        onPair={() => undefined}
        onFeedback={() => undefined}
        onTour={() => undefined}
        onRefresh={() => undefined}
        onSignOut={() => undefined}
      />,
    );
  });
};

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  Reflect.deleteProperty(window, "parrot");
});

describe("@req UX-SUP-08[parrot] Parrot desktop Settings > Help & feedback: Open log folder", () => {
  it("sits next to Send feedback and asks main to open the log folder", async () => {
    const openLogFolder = vi.fn(async () => ({ ok: true, path: "/home/u/.config/spaceparrot/logs" }));
    Object.assign(window, { parrot: { openLogFolder } });
    await mount();
    const button = container!.querySelector<HTMLButtonElement>(BUTTON)!;
    console.info(`${SUITE} support text=${container!.textContent}`);
    expect(container!.querySelector('[data-testid="library-feedback"]')).not.toBeNull();
    expect(button.textContent).toBe(desktopFeedbackStrings.en.logFolder);
    expect(container!.textContent).toContain(desktopFeedbackStrings.en.logFolderBody);
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(openLogFolder).toHaveBeenCalledTimes(1);
  });

  it("says it in the app's language, and is off without the preload bridge", async () => {
    await mount("de");
    const button = container!.querySelector<HTMLButtonElement>(BUTTON)!;
    console.info(`${SUITE} de label=${button.textContent} disabled=${button.disabled}`);
    expect(button.textContent).toBe(desktopFeedbackStrings.de.logFolder);
    expect(container!.textContent).toContain(desktopFeedbackStrings.de.logFolderBody);
    expect(button.disabled).toBe(true);
  });
});
