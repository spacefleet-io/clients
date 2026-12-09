// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-SETUP-NO-IMPORT-001..004
 * @level unit
 * @req UX-SETUP-06[parrot]
 * @req UX-SETUP-07[parrot]
 * @req REL-LOG-06[parrot]
 * @why Chris 2026-12-08: Parrot's computer setup imports nothing, as Badger's: no folders step, Finish starts no scan,
 *   and the first music comes from the empty library. A run quit on the old folders step resumes on the step after it.
 *   The error-reports step starts on "Do not send" (opt-in), drawn grey, with "Send" in the accent colour.
 */
import { act } from "react";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PARROT_SETUP_STEPS, type ParrotSetupState, type ParrotState } from "../src/shared/ipc";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "[PARROT-DESKTOP-SETUP-NO-IMPORT]";

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => false,
    encryptStringAsync: async () => {
      throw new Error("no protected storage in tests");
    },
    decryptStringAsync: async () => {
      throw new Error("no protected storage in tests");
    },
  },
}));
vi.mock("../src/renderer/src/SignOutKeyCheck", () => ({ useSignOutWithKeyCheck: () => ({ requestSignOut: vi.fn(), dialog: null }) }));
const applied = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../src/renderer/src/errorReports", () => ({
  applyErrorReports: async () => {
    applied.calls += 1;
  },
}));

import Setup from "../src/renderer/src/Setup";
import { translator } from "../src/renderer/src/i18n";
import { openParrotStore } from "../src/main/store";

const state: ParrotState = {
  setup: { step: "errorReports", done: false, language: "en", startAtLogin: true, errorReports: false },
  user: { id: "u1", email: "parrot-test@example.test" },
  hasLibraryKey: true,
  asksKeySavedBeforeSignOut: false,
  apiBaseUrl: "https://api.example.test",
  isDevBuild: false,
  appVersion: "0.0.0",
};

describe("@req UX-SETUP-06[parrot] Parrot desktop setup asks for no folders and imports nothing", () => {
  let host: HTMLDivElement;
  let root: Root;
  let current: ParrotState;
  const t = translator("en");
  const q = (testId: string) => document.body.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;
  const saveSetup = vi.fn(async (patch: Partial<ParrotSetupState>) => ({ ...current, setup: { ...current.setup, ...patch } }));
  const scanImport = vi.fn();
  const pickFolders = vi.fn();
  const render = () => act(() => root.render(<Setup t={t} state={current} onState={(next) => ((current = next), render())} />));
  const tick = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    return promise;
  };
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 8; i += 1) await tick();
    });
  const mount = async (step: ParrotSetupState["step"]) => {
    current = { ...state, setup: { ...state.setup, step } };
    await act(async () => render());
    await flush();
  };
  const tones = (label: string) => {
    const row = (value: string) => q(`setup-errorReports-${value}`)!.closest("label")!;
    console.info(`${SUITE} ${label}: on=${row("on").dataset.tone} off=${row("off").dataset.tone} picked=${current.setup.errorReports}`);
    expect(row("on").dataset.tone).toBe("nudge");
    expect(row("off").dataset.tone).toBe("quiet");
    expect(row("on").className).toContain("text-primary");
    expect(row("off").className).toContain("text-muted-foreground");
    expect(row("off").className).not.toContain("primary");
  };

  beforeEach(() => {
    vi.clearAllMocks();
    applied.calls = 0;
    window.localStorage.clear();
    Object.assign(window, { parrot: { getState: vi.fn(async () => current), saveSetup, scanImport, pickFolders } });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("PARROT-DESKTOP-SETUP-NO-IMPORT-001: the steps hold no folders step; start at login follows the profile", () => {
    console.info(`${SUITE} 001 steps=${JSON.stringify(PARROT_SETUP_STEPS)}`);
    expect(PARROT_SETUP_STEPS).toEqual(["language", "libraryKey", "profile", "startAtLogin", "errorReports"]);
  });

  it("PARROT-DESKTOP-SETUP-NO-IMPORT-002: Finish saves the answers and scans nothing", async () => {
    await mount("errorReports");
    await act(async () => q("setup-finish")!.click());
    await flush();
    console.info(`${SUITE} 002 saves=${JSON.stringify(saveSetup.mock.calls)} scans=${scanImport.mock.calls.length} applied=${applied.calls}`);
    expect(saveSetup).toHaveBeenCalledExactlyOnceWith({ errorReports: false, done: true });
    expect(current.setup.done).toBe(true);
    expect(scanImport).not.toHaveBeenCalled();
    expect(pickFolders).not.toHaveBeenCalled();
    expect(applied.calls).toBe(1);
  });

  it("@req REL-LOG-06[parrot] PARROT-DESKTOP-SETUP-NO-IMPORT-003: 'Do not send' starts picked but grey; 'Send' stays in the accent colour", async () => {
    await mount("errorReports");
    expect((q("setup-errorReports-off") as HTMLInputElement).checked).toBe(true);
    expect(document.body.textContent).not.toContain(t("recommended"));
    tones("off picked");
    await act(async () => q("setup-errorReports-on")!.click());
    expect((q("setup-errorReports-on") as HTMLInputElement).checked).toBe(true);
    tones("on picked");
  });
});

describe("@req UX-SETUP-07[parrot] a setup stored on the removed folders step", () => {
  let dir = "";
  const lines: string[] = [];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "parrot-setup-folders-"));
    lines.length = 0;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("PARROT-DESKTOP-SETUP-NO-IMPORT-004: resumes on start at login and forgets the folders", async () => {
    writeFileSync(
      join(dir, "parrot.json"),
      JSON.stringify({
        version: 1,
        setup: { step: "folders", done: false, language: "fr", folders: ["/home/u/Music"], startAtLogin: false, errorReports: false },
        user: null,
        keyOwnerId: null,
      }),
    );
    const defaultSetup = (): ParrotSetupState => ({ step: "language", done: false, language: "en", startAtLogin: true, errorReports: false });
    const store = await openParrotStore({ dir, defaultSetup, log: (line) => lines.push(line) });
    console.info(`${SUITE} 004 setup=${JSON.stringify(store.setup)} lines=${JSON.stringify(lines)}`);
    expect(store.setup).toEqual({ step: "startAtLogin", done: false, language: "fr", startAtLogin: false, errorReports: false });
  });
});
