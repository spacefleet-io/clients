/**
 * @test-id MOBILE-SHELL-APP-STORE-MOVE-001
 * @level unit
 * @req REL-MOB-10[badger-mobile,parrot]
 * @why Badger and Parrot are on the App Store since 2026-12-11 and since 2026-12-12 new iPhone builds reach only the
 *   internal TestFlight testers (REL-MOB-05/06), so someone who installed through the public TestFlight link stays on
 *   their last build; Apple does not move them. Chris 2026-12-13: they should get the message, the TestFlight link
 *   stays open. This walks who sees "{App} is now on the App Store" (an iPhone TestFlight build only, never the App
 *   Store app, Android or the Apple TV), the page it opens for each app, that only the user's own tap or cross ends it
 *   for good on the install (the timer does not), and the host Parrot's phone uses.
 * @covers packages/mobile-shell/src/appStoreMove.ts packages/mobile-shell/src/components/mobile-app-store-move.tsx packages/mobile-shell/src/components/mobile-shell-notice-host.tsx
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ opened: [] as string[] }));

vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles },
  Text: "Text",
  View: "View",
  Platform: { OS: "ios", isTV: false },
  NativeModules: {},
  Linking: {
    openURL: async (url: string) => {
      native.opened.push(url);
    },
  },
}));
vi.mock("../src/logger", () => ({ scopeLogger: () => ({ warn: () => undefined, info: () => undefined }) }));
// vi.mock factories run before the file's static imports, so the English texts are loaded inside the factory.
vi.mock("../src/i18n", async () => {
  const en = (await import("../src/i18n/en.json")).default as unknown as Record<string, Record<string, string>>;
  const t = (key: string, values: Record<string, string> = {}) => {
    const [group, name] = key.split(".");
    return en[group][name].replace(/\{\{(\w+)\}\}/g, (_, k: string) => values[k] ?? "");
  };
  return { useTranslation: () => ({ t, i18n: { language: "en" } }) };
});
vi.mock("../src/theme", () => ({ useMobileShellTheme: () => ({ brandName: "Parrot", colors: { accent: "#fff", textMuted: "#aaa" } }) }));
vi.mock("../src/components/mobile-notice-toast", () => ({ MobileNoticeToast: "MobileNoticeToast" }));

import { NOTICE_TIMINGS } from "@space/notify-core/kinds";
import { createFounderWatch } from "../src/founder";
import {
  APP_STORE_MOVE_DISMISSED_KEY,
  appStoreMoveDue,
  openAppStore,
  recordAppStoreMoveDismissal,
  type AppStoreMoveStorage,
} from "../src/appStoreMove";
import { MobileShellNoticeHost } from "../src/components/mobile-shell-notice-host";

const T = "[MOBILE-SHELL-APP-STORE-MOVE-001]";
const log = (...args: unknown[]) => console.info(T, ...args);
const LANGUAGES = ["en", "fr", "nl", "de", "es"] as const;

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  const storage: AppStoreMoveStorage = {
    getItem: async (key) => data[key] ?? null,
    setItem: async (key, value) => {
      data[key] = value;
    },
  };
  return { data, storage };
};

const toastsIn = (tree: ReactTestRenderer) => tree.root.findAll((node) => node.type === ("MobileNoticeToast" as unknown as React.ElementType));

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  native.opened.length = 0;
  vi.useRealTimers();
});

describe("who sees it", () => {
  it.each([
    [{ OS: "ios", isTV: false }, "testflight", true],
    [{ OS: "ios" }, "testflight", true],
    [{ OS: "ios", isTV: false }, "appstore", false],
    [{ OS: "ios", isTV: false }, undefined, false],
    [{ OS: "ios", isTV: true }, "testflight", false],
    [{ OS: "android", isTV: false }, undefined, false],
  ] as const)("%j with a %s build: %s", (platform, appleDistribution, expected) => {
    const due = appStoreMoveDue({ platform, build: { appleDistribution } });
    log("due", JSON.stringify(platform), appleDistribution, "→", due);
    expect(due).toBe(expected);
  });
});

describe("the App Store page", () => {
  it.each([
    ["badger", "itms-apps://apps.apple.com/app/id6834213191"],
    ["parrot", "itms-apps://apps.apple.com/app/id6834212693"],
  ] as const)("%s opens %s", async (app, url) => {
    const opened: string[] = [];
    const ok = await openAppStore(app, async (u) => opened.push(u));
    log(app, "opened", opened, ok);
    expect(ok).toBe(true);
    expect(opened).toEqual([url]);
  });

  it("reports a page the device would not open", async () => {
    const ok = await openAppStore("badger", async () => {
      throw new Error("no handler");
    });
    log("refused →", ok);
    expect(ok).toBe(false);
  });
});

describe("ending it for good", () => {
  it.each([
    ["opened", true],
    ["closed", true],
    ["timeout", false],
    ["back", false],
    ["withdrawn", false],
  ] as const)("%s → remembered: %s", async (reason, remembered) => {
    const { data, storage } = memoryStorage();
    await recordAppStoreMoveDismissal(storage, reason);
    log(reason, "→ storage", JSON.stringify(data));
    expect(Boolean(data[APP_STORE_MOVE_DISMISSED_KEY])).toBe(remembered);
  });
});

describe("the texts", () => {
  it.each(LANGUAGES)("%s has the four texts, with the app's name in title and hint", (language) => {
    const texts = JSON.parse(readFileSync(resolve(__dirname, `../src/i18n/${language}.json`), "utf8")).appStoreMove;
    log(language, JSON.stringify(texts));
    expect(Object.keys(texts).sort()).toEqual(["close", "hint", "opens", "title"]);
    expect(texts.title).toContain("{{app}}");
    expect(texts.hint).toContain("{{app}}");
    expect(texts.title).toContain("App Store");
    expect(texts.hint).toContain("TestFlight");
  });
});

describe("MobileShellNoticeHost: the App Store notice (Parrot's phone)", () => {
  const due = () => true;
  const notDue = () => false;
  const quietWatch = () =>
    createFounderWatch({
      fetchStatus: async () => ({ founder: false, since: null, noticePending: false }),
      markSeen: async () => ({ ok: true }),
      log: () => undefined,
    });

  const mount = async (options: { stored?: Record<string, string>; held?: boolean; isDue?: () => boolean } = {}) => {
    const { data, storage } = memoryStorage(options.stored);
    const watch = quietWatch();
    const element = (held: boolean) => (
      <MobileShellNoticeHost
        app="parrot"
        token="tok-p"
        watch={watch}
        onOpenFounder={() => undefined}
        storage={storage}
        appStoreMoveDue={options.isDue ?? due}
        held={held}
      />
    );
    await act(async () => {
      renderer = create(element(options.held ?? false));
    });
    return { data, rerender: (held: boolean) => act(async () => renderer!.update(element(held))) };
  };

  it("shows the notice on a TestFlight build; tapping it opens Parrot's App Store page and ends it for good", async () => {
    const { data } = await mount();
    const [toast] = toastsIn(renderer!);
    log("shown:", toast?.props.title, "|", toast?.props.hint, "|", toast?.props.accessibilityLabel);
    expect(toast.props.testID).toBe("app-store-move-notice");
    expect(toast.props.title).toBe("Parrot is now on the App Store");
    expect(toast.props.hint).toBe(
      "This TestFlight version gets no more updates. Tap to get Parrot from the App Store; your account comes with you.",
    );
    expect(toast.props.accessibilityLabel).toContain("Opens the App Store.");
    await act(async () => toast.props.onOpen());
    log("after tap: opened", native.opened, "storage", JSON.stringify(data));
    expect(native.opened).toEqual(["itms-apps://apps.apple.com/app/id6834212693"]);
    expect(toastsIn(renderer!)).toHaveLength(0);
    expect(data[APP_STORE_MOVE_DISMISSED_KEY]).toBeTruthy();
  });

  it("the cross ends it for good without opening anything", async () => {
    const { data } = await mount();
    await act(async () => toastsIn(renderer!)[0].props.onClose());
    log("after close: opened", native.opened, "storage", JSON.stringify(data));
    expect(native.opened).toEqual([]);
    expect(data[APP_STORE_MOVE_DISMISSED_KEY]).toBeTruthy();
  });

  it("leaving on its own does not end it: it comes back at the next start", async () => {
    vi.useFakeTimers();
    const { data } = await mount();
    expect(toastsIn(renderer!)).toHaveLength(1);
    await act(async () => {
      vi.advanceTimersByTime(NOTICE_TIMINGS.headsUpMs + 10);
    });
    log("after timeout: toasts", toastsIn(renderer!).length, "storage", JSON.stringify(data));
    expect(toastsIn(renderer!)).toHaveLength(0);
    expect(data[APP_STORE_MOVE_DISMISSED_KEY]).toBeUndefined();
  });

  it("stays away once answered on this install", async () => {
    await mount({ stored: { [APP_STORE_MOVE_DISMISSED_KEY]: "2026-12-13T10:00:00.000Z" } });
    log("answered before: toasts", toastsIn(renderer!).length);
    expect(toastsIn(renderer!)).toHaveLength(0);
  });

  it("never shows on an App Store build", async () => {
    await mount({ isDue: notDue });
    log("not due: toasts", toastsIn(renderer!).length);
    expect(toastsIn(renderer!)).toHaveLength(0);
  });

  it("waits while the player covers the shell", async () => {
    const { rerender } = await mount({ held: true });
    log("held: toasts", toastsIn(renderer!).length);
    expect(toastsIn(renderer!)).toHaveLength(0);
    await rerender(false);
    log("released: toasts", toastsIn(renderer!).length);
    expect(toastsIn(renderer!)).toHaveLength(1);
  });
});
