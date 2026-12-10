/**
 * @test-id MOBILE-SHELL-NOTICE-HISTORY-001
 * @level unit
 * @req UX-NOTICE-01[badger-mobile,parrot]
 * @req UX-NOTICE-04[badger-mobile,parrot]
 * @req UX-NOTICE-11[badger-mobile]
 * @req UX-NOTICE-12[badger-mobile]
 * @req UX-NOTICE-13[badger-mobile]
 * @why Chris 2026-11-26 (notifications draft): on the phone a missed notice was gone for good. Chris 2026-12-10 (notice
 *   tab drafts, picked E): the bell's header row pushed every page down, so the bell is now a thin line on the right
 *   edge floating over the page; it grows into a small tab with the bell and the number of unread entries ("9+" above
 *   9) in the app's own accent, nudges left when more arrive, and a tap or a drag left past 20pt opens the history
 *   sheet from the right, which marks everything seen (the tab shrinks back to the line) and closes on the scrim. A
 *   repeat of the same notice replaces its entry and counts once, each entry's button leads where the notice led, the
 *   cross removes one and "Clear all" empties it. Entries keep their text keys, so the list reads in the app's language
 *   of the moment, and the history survives a restart (AsyncStorage, one per user). Chris 2026-12-10 (notice tab edge
 *   gesture): on Android a swipe from the edge went back instead of opening the tab, so the tab's slice of the edge is
 *   kept from the system back gesture while the tab shows.
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asyncStorageHistory, createNoticeHistory, historyStorageKey, type NoticeHistory } from "@space/notify-core/history";
import type { Notice, TextVars } from "@space/notify-core/kinds";
import { notifyTexts, notifyTranslator, type NotifyLanguage } from "@space/notify-core/texts";
import { useAccountNoticeHistory, type NoticeHistoryStorage } from "../src/notice-history";
import { MobileNoticeBell } from "../src/components/mobile-notice-bell";
import { NOTICE_NUDGE_CYCLES, isLeftDrag, shouldNudge, shouldOpenFromDrag } from "../src/components/mobile-notice-tab-motion";

const i18nState = vi.hoisted(() => ({ language: "en", accent: "#ffb357", loops: [] as { iterations?: number }[], edge: [] as string[] }));

vi.mock("react-native", async () => {
  // Hoisted mock factory: React is imported inside it because the factory runs before the file's imports.
  const { createElement } = await import("react");
  // Animations end at once: a value takes its target and the end callback runs, so the test reads the settled state.
  class Value {
    value: number;
    constructor(value: number) {
      this.value = value;
    }
    setValue(value: number) {
      this.value = value;
    }
    interpolate(config: { outputRange: unknown[] }) {
      return { interpolated: config.outputRange };
    }
  }
  const runs = (start: () => void) => ({
    start: (done?: (result: { finished: boolean }) => void) => {
      start();
      done?.({ finished: true });
    },
    stop: () => undefined,
  });
  return {
    Animated: {
      Value,
      View: "Animated.View",
      timing: (value: Value, config: { toValue: number }) => runs(() => value.setValue(config.toValue)),
      sequence: (steps: { start: () => void }[]) => runs(() => steps.forEach((step) => step.start())),
      loop: (cycle: { start: () => void }, config: { iterations?: number }) => {
        i18nState.loops.push(config);
        return runs(() => cycle.start());
      },
    },
    // The tab's view answers to tag 42 (its node mock carries its testID); the native edge-gesture calls are recorded.
    findNodeHandle: (node: { testID?: string } | null) => (node?.testID === "notice-tab" ? 42 : null),
    NativeModules: {
      EdgeGestureExclusion: {
        reserve: (tag: number) => i18nState.edge.push(`reserve ${tag}`),
        release: (tag: number) => i18nState.edge.push(`release ${tag}`),
      },
    },
    Modal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? createElement("Modal", null, children) : null),
    // The tab's drag handlers land on its view as `pan`, so the test can drive a drag.
    PanResponder: { create: (pan: unknown) => ({ panHandlers: { pan } }) },
    // Android, like op9: the status bar is 30pt and the Modal, drawn under it, reports no top inset of its own.
    Platform: { OS: "android" },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, absoluteFill: { position: "absolute" } },
    StatusBar: { currentHeight: 30 },
    Text: "Text",
    View: "View",
    useWindowDimensions: () => ({ width: 400, height: 800 }),
  };
});
vi.mock("react-native-safe-area-context", async () => {
  const { createContext } = await import("react");
  const SafeAreaInsetsContext = createContext({ top: 0, bottom: 16, left: 0, right: 0 });
  return {
    SafeAreaInsetsContext,
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
    useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
  };
});
vi.mock("lucide-react-native", () => ({ Bell: "Bell", X: "X" }));
vi.mock("../src/theme", () => ({
  useMobileShellTheme: () => ({
    colors: { accent: i18nState.accent, bg: "#000", surface: "#111", surfaceRaised: "#333", border: "#222", text: "#fff", textMuted: "#aaa", textDim: "#777" },
  }),
}));
// The app's own key an entry may carry (the button of a new-device entry), in two languages.
const APP_TEXTS: Record<string, Record<string, string>> = {
  en: { "account.devices.title": "Your devices" },
  fr: { "account.devices.title": "Vos appareils" },
};
vi.mock("../src/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, vars?: TextVars) => APP_TEXTS[i18nState.language]?.[key] ?? notifyTranslator(i18nState.language as NotifyLanguage)(key, vars),
    i18n: { language: i18nState.language },
  }),
}));

const TEST_ID = "MOBILE-SHELL-NOTICE-HISTORY-001";
const log = (...args: unknown[]) => console.info(`[${TEST_ID}]`, ...args);

const memoryStorage = () => {
  const data = new Map<string, string>();
  const storage: NoticeHistoryStorage = {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
  };
  return { data, storage };
};

const deviceNotice = (id: string, name: string): Notice => ({
  key: `device-${id}`,
  kind: "headsUp",
  level: "info",
  scope: "account",
  title: { key: "notify.account.newDevice" },
  message: { key: "notify.account.newDeviceMessage", vars: { name, type: "TV" } },
  action: { label: { key: "account.devices.title" }, target: "devices" },
});

const textOf = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
const byId = (tree: ReactTestRenderer, id: string) => tree.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const styleOf = (node: ReactTestInstance): Record<string, unknown> => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
const press = (tree: ReactTestRenderer, id: string) => {
  const [node] = tree.root.findAll((n) => n.props.testID === id && typeof n.props.onPress === "function");
  if (!node) throw new Error(`no pressable ${id}`);
  act(() => node.props.onPress());
};
const countText = (tree: ReactTestRenderer) => {
  const [count] = byId(tree, "nav-notifications-count");
  return count ? textOf(count) : null;
};

let renderer: ReactTestRenderer | null = null;
let history: NoticeHistory;
let opened: string[];

const mount = () => {
  act(() => {
    renderer = create(<MobileNoticeBell history={history} onOpenTarget={(target) => opened.push(target)} />, {
      createNodeMock: (element) => ({ testID: (element.props as { testID?: string }).testID }),
    });
  });
  return renderer!;
};

beforeEach(async () => {
  i18nState.language = "en";
  i18nState.accent = "#ffb357";
  i18nState.loops = [];
  i18nState.edge = [];
  opened = [];
  history = createNoticeHistory({ storage: asyncStorageHistory(memoryStorage().storage, "test") });
  await history.ready;
});
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe("MobileNoticeBell", () => {
  it("shows the unread number, a repeat counting once, '9+' above 9 and none once the history is opened", () => {
    const tree = mount();
    expect(countText(tree)).toBeNull();
    act(() => {
      history.record(deviceNotice("a", "Living room"));
      history.record(deviceNotice("b", "Kitchen"));
      history.record(deviceNotice("a", "Living room"));
    });
    log("after a, b, a again:", countText(tree), history.getAll().map((entry) => entry.key));
    expect(countText(tree)).toBe("2");
    expect(history.getAll().map((entry) => entry.key)).toEqual(["device-a", "device-b"]);
    act(() => {
      for (let i = 0; i < 9; i += 1) history.record(deviceNotice(`n${i}`, `Device ${i}`));
    });
    log("after 11 devices:", countText(tree));
    expect(countText(tree)).toBe("9+");

    press(tree, "nav-notifications");
    log("opened; count:", countText(tree), "unread:", history.unreadCount());
    expect(byId(tree, "notice-history")).toHaveLength(1);
    expect(countText(tree)).toBeNull();
    expect(history.unreadCount()).toBe(0);
    // An entry arriving while the history is open is seen at once.
    act(() => {
      history.record(deviceNotice("late", "Laptop"));
    });
    expect(history.unreadCount()).toBe(0);
  });

  it("lists entries in the language of the moment; the button follows the target, the cross removes, Clear all empties", () => {
    act(() => {
      history.record(deviceNotice("a", "Living room"));
    });
    const tree = mount();
    press(tree, "nav-notifications");
    const [entry] = byId(tree, "notice-entry-device-a");
    log("entry (en):", textOf(entry));
    expect(textOf(entry)).toContain(notifyTexts.en.account.newDevice);
    expect(textOf(entry)).toContain("Living room (TV)");
    expect(textOf(entry)).toContain("Your devices");

    i18nState.language = "fr";
    act(() => {
      renderer!.update(<MobileNoticeBell history={history} onOpenTarget={(target) => opened.push(target)} />);
    });
    const [entryFr] = byId(tree, "notice-entry-device-a");
    log("entry (fr):", textOf(entryFr));
    expect(textOf(entryFr)).toContain(notifyTexts.fr.account.newDevice);
    expect(textOf(entryFr)).toContain("Vos appareils");

    press(tree, "notice-entry-open-device-a");
    log("opened targets:", opened);
    expect(opened).toEqual(["devices"]);
    expect(byId(tree, "notice-history")).toHaveLength(0);

    act(() => {
      history.record(deviceNotice("b", "Kitchen"));
    });
    press(tree, "nav-notifications");
    press(tree, "notice-entry-remove-device-b");
    expect(history.getAll().map((e) => e.key)).toEqual(["device-a"]);
    press(tree, "notice-history-clear");
    log("after clear:", history.getAll().length);
    expect(history.getAll()).toHaveLength(0);
    expect(textOf(byId(tree, "notice-history-empty")[0])).toBe(notifyTexts.fr.empty);
  });

  it("rests as a thin line, grows into the accent tab with the count and nudges 3 times when something arrives", () => {
    const tree = mount();
    log("at rest:", byId(tree, "notice-tab-line").length, "raised:", byId(tree, "notice-tab-raised").length, "count:", countText(tree));
    expect(byId(tree, "notice-tab-line")).toHaveLength(1);
    expect(byId(tree, "notice-tab-raised")).toHaveLength(0);
    expect(countText(tree)).toBeNull();
    expect(i18nState.loops).toHaveLength(0);

    act(() => {
      history.record(deviceNotice("a", "Living room"));
    });
    const [pill] = byId(tree, "notice-tab-raised");
    log("after one notice: count", countText(tree), "pill", styleOf(pill), "loops", i18nState.loops);
    expect(countText(tree)).toBe("1");
    expect(styleOf(pill).borderColor).toBe("#ffb357");
    expect(i18nState.loops).toEqual([{ iterations: NOTICE_NUDGE_CYCLES }]);
    expect(NOTICE_NUDGE_CYCLES).toBe(3);
  });

  it("hides the tab (and frees its edge slice) while the sheet is open, marks all seen, and the scrim closes it back to a still line", () => {
    const tree = mount();
    // Android: the tab's slice of the right edge is kept from the back gesture while it shows, and freed with it.
    expect(i18nState.edge).toEqual(["reserve 42"]);
    act(() => {
      history.record(deviceNotice("a", "Living room"));
    });
    press(tree, "nav-notifications");
    log("edge gesture after open", JSON.stringify(i18nState.edge));
    expect(i18nState.edge).toEqual(["reserve 42", "release 42"]);
    log("open: tab", byId(tree, "notice-tab").length, "sheet", byId(tree, "notice-history").length, "unread", history.unreadCount());
    expect(byId(tree, "notice-tab")).toHaveLength(0);
    expect(byId(tree, "notice-history")).toHaveLength(1);
    expect(history.unreadCount()).toBe(0);
    const sheet = styleOf(byId(tree, "notice-history")[0]);
    log("sheet style", JSON.stringify(sheet));
    // The sheet starts below the status bar even though the Modal itself reports no top inset.
    expect(sheet.top).toBe(30);
    expect(sheet.paddingBottom).toBe(16);

    const loopsBefore = i18nState.loops.length;
    press(tree, "notice-history-close");
    log("closed: sheet", byId(tree, "notice-history").length, "line", byId(tree, "notice-tab-line").length, "loops", i18nState.loops.length);
    expect(byId(tree, "notice-history")).toHaveLength(0);
    expect(byId(tree, "notice-tab-line")).toHaveLength(1);
    expect(i18nState.loops).toHaveLength(loopsBefore);
    expect(i18nState.edge).toEqual(["reserve 42", "release 42", "reserve 42"]);
  });

  it("opens on a drag left past 20pt, not on a shorter one, and leaves vertical scrolls to the page", () => {
    const tree = mount();
    const tab = () => {
      const [node] = tree.root.findAll((n) => n.props.testID === "notice-tab" && n.props.pan);
      if (!node) throw new Error("no draggable notice tab");
      return node.props.pan as {
        onMoveShouldSetPanResponder: (event: unknown, gesture: { dx: number; dy: number }) => boolean;
        onPanResponderRelease: (event: unknown, gesture: { dx: number }) => void;
      };
    };
    expect(tab().onMoveShouldSetPanResponder(null, { dx: -10, dy: 2 })).toBe(true);
    expect(tab().onMoveShouldSetPanResponder(null, { dx: 0, dy: -30 })).toBe(false);
    act(() => tab().onPanResponderRelease(null, { dx: -15 }));
    log("after a 15pt drag: sheet", byId(tree, "notice-history").length);
    expect(byId(tree, "notice-history")).toHaveLength(0);
    act(() => tab().onPanResponderRelease(null, { dx: -25 }));
    log("after a 25pt drag: sheet", byId(tree, "notice-history").length);
    expect(byId(tree, "notice-history")).toHaveLength(1);
  });

  it("takes the app's own accent (Parrot) for the tab border and the count", () => {
    i18nState.accent = "#7c8cff";
    const tree = mount();
    act(() => {
      history.record(deviceNotice("a", "Living room"));
    });
    const [pill] = byId(tree, "notice-tab-raised");
    const [count] = byId(tree, "nav-notifications-count");
    log("parrot accent: pill", styleOf(pill).borderColor, "count", styleOf(count).backgroundColor);
    expect(styleOf(pill).borderColor).toBe("#7c8cff");
    expect(styleOf(count).backgroundColor).toBe("#7c8cff");
  });
});

describe("notice tab motion", () => {
  it("nudges only when the unread count grows while closed; opens past 20pt left; claims mostly-left drags", () => {
    const cases = {
      nudge: [shouldNudge(0, 1, false), shouldNudge(2, 3, false), shouldNudge(1, 1, false), shouldNudge(3, 0, false), shouldNudge(0, 1, true)],
      open: [shouldOpenFromDrag(-25), shouldOpenFromDrag(-20), shouldOpenFromDrag(-15), shouldOpenFromDrag(30)],
      left: [isLeftDrag(-10, 2), isLeftDrag(0, -30), isLeftDrag(10, 0), isLeftDrag(-5, -20)],
    };
    log("motion cases:", cases);
    expect(cases.nudge).toEqual([true, true, false, false, false]);
    expect(cases.open).toEqual([true, false, false, false]);
    expect(cases.left).toEqual([true, false, false, false]);
  });
});

describe("useAccountNoticeHistory", () => {
  const Probe = ({ storageKey, storage, onHistory }: { storageKey: string | null; storage: NoticeHistoryStorage; onHistory: (h: NoticeHistory | null) => void }) => {
    onHistory(useAccountNoticeHistory(storageKey, storage));
    return null;
  };

  it("keeps one history per user in AsyncStorage, read back after a restart; none signed out", async () => {
    const { data, storage } = memoryStorage();
    const key = historyStorageKey("user-1");
    let seen: NoticeHistory | null = null;
    act(() => {
      renderer = create(<Probe storageKey={key} storage={storage} onHistory={(h) => (seen = h)} />);
    });
    const first = seen as NoticeHistory | null;
    if (!first) throw new Error("no history for a signed-in user");
    await first.ready;
    first.record(deviceNotice("a", "Living room"));
    await vi.waitFor(() => expect(data.get(key)).toContain("device-a"));
    log("saved under", key, "=", data.get(key)?.slice(0, 80));
    expect(key).toBe("sf.notifications.user-1");

    act(() => renderer!.unmount());
    act(() => {
      renderer = create(<Probe storageKey={key} storage={storage} onHistory={(h) => (seen = h)} />);
    });
    const second = seen as NoticeHistory | null;
    if (!second) throw new Error("no history after restart");
    await second.ready;
    expect(second.getAll().map((e) => e.key)).toEqual(["device-a"]);

    act(() => {
      renderer!.update(<Probe storageKey={null} storage={storage} onHistory={(h) => (seen = h)} />);
    });
    expect(seen).toBeNull();
  });
});
