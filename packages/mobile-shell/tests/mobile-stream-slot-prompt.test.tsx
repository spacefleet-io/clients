/**
 * @test-id MOBILE-SHELL-STREAM-SLOT-PROMPT-001
 * @level unit
 * @why Chris (2026-12-09): at the stream limit the phone or TV starting playback shows every device playing on the
 *   profile and app, oldest preselected, and the user picks the one to stop; Cancel changes nothing. Drawn in the
 *   design of the desktop update modal, never a native alert. Badger and Parrot (phone and TV) mount this one prompt.
 * @req ACCT-STREAM-02[badger-mobile,badger-tv,parrot]
 * @req UX-I18N-07[badger-mobile,badger-tv,parrot]
 * @req UX-TV-35[badger-mobile,badger-tv,parrot]
 * @req PLAT-TV-09[badger-tv,parrot]
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlayingOnDevice, StreamSlotAnswer, StreamSlotGateState } from "@space/stream-slots";

const platform = vi.hoisted(() => ({ OS: "ios", isTV: false }));
const screen = vi.hoisted(() => ({ width: 400, height: 800 }));
const backListeners = vi.hoisted(() => [] as Array<() => boolean>);
vi.mock("react-native", () => ({
  Platform: platform,
  Modal: "Modal",
  Pressable: "Pressable",
  TVFocusGuideView: "TVFocusGuideView",
  TVEventControl: undefined,
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      backListeners.push(listener);
      return { remove: () => void backListeners.splice(backListeners.indexOf(listener), 1) };
    },
  },
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => screen,
}));
vi.mock("lucide-react-native", () => ({
  Globe: "Globe",
  Monitor: "Monitor",
  MonitorSmartphone: "MonitorSmartphone",
  Smartphone: "Smartphone",
  Tv: "Tv",
  X: "X",
}));
vi.mock("../src/components/mobile-render-boundary", () => ({
  MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../src/theme", () => ({
  useMobileShellTheme: () => ({
    colors: { bg: "#000", border: "#444", text: "#fff", textMuted: "#999", accent: "#f4a261", surfaceRaised: "#222" },
    accentTextHex: "#121421",
    font: { family: { sans: "Sans", display: "Display" } },
  }),
}));
/**
 * `live` is i18next's language now (what `useTranslation` follows); `firstRead` is what a one-off
 * `getCurrentLanguage()` call returned on the first render. The React Compiler memoizes such a call on the props alone,
 * so in the built app it keeps returning the first render's language (the device's) after the account's applied.
 */
const languages = vi.hoisted(() => ({ live: "en", firstRead: "en" }));
vi.mock("../src/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: languages.live } }),
  getCurrentLanguage: () => languages.firstRead,
  DEFAULT_MOBILE_UI_LANGUAGE: "en",
}));

import { MobileStreamSlotPrompt } from "../src/components/mobile-stream-slot-prompt";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const SUITE = "[MOBILE-SHELL-STREAM-SLOT-PROMPT-001]";
const flatStyle = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatStyle)) : style && typeof style === "object" ? (style as Record<string, unknown>) : {};

/** Oldest first, as the gate hands them over. */
const PLAYING_ON: PlayingOnDevice[] = [
  { streamId: "s-tv", deviceName: "Living room TV", deviceType: "tv", startedAt: "2026-12-09T08:00:00Z" },
  { streamId: "s-web", deviceName: "Chrome on Windows", deviceType: "web", startedAt: "2026-12-09T09:00:00Z" },
  { streamId: "s-phone", deviceName: "Pixel 8", deviceType: "mobile", startedAt: "2026-12-09T10:00:00Z" },
];

/** The gate's observable surface: a state the test sets and the answers the prompt gives. */
const fakeGate = (initial: StreamSlotGateState) => {
  let state = initial;
  const listeners = new Set<() => void>();
  const answers: StreamSlotAnswer[] = [];
  let dismissed = 0;
  return {
    answers,
    dismissed: () => dismissed,
    set: (next: StreamSlotGateState) => {
      state = next;
      console.info(SUITE, "gate state ->", JSON.stringify(next));
      act(() => listeners.forEach((listener) => listener()));
    },
    gate: {
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getState: () => state,
      answer: (answer: StreamSlotAnswer) => {
        console.info(SUITE, "answer", JSON.stringify(answer));
        answers.push(answer);
        state = { kind: "idle" };
        listeners.forEach((listener) => listener());
      },
      dismiss: () => {
        dismissed += 1;
        state = { kind: "idle" };
        listeners.forEach((listener) => listener());
      },
    },
  };
};

const asking = (playingOn = PLAYING_ON): StreamSlotGateState => ({
  kind: "asking",
  device: { deviceName: playingOn[0]!.deviceName, deviceType: playingOn[0]!.deviceType },
  playingOn,
});

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  platform.isTV = false;
  languages.live = "en";
  languages.firstRead = "en";
  screen.width = 400;
  act(() => renderer?.unmount());
  renderer = null;
});

/** `language: null` mounts the prompt the way both apps do, without the prop. */
const mount = (initial: StreamSlotGateState, language: string | null = "en") => {
  const fake = fakeGate(initial);
  act(() => {
    renderer = create(<MobileStreamSlotPrompt gate={fake.gate} language={language ?? undefined} />);
  });
  const root = renderer!.root;
  const all = (id: string) => root.findAll((n: ReactTestInstance) => n.props.testID === id && typeof n.type === "string");
  const byId = (id: string): ReactTestInstance => all(id)[0]!;
  const rows = () =>
    root.findAll((n: ReactTestInstance) => typeof n.type === "string" && String(n.props.testID ?? "").startsWith("stream-slot-row-"));
  const press = (id: string) => act(() => byId(id).props.onPress());
  const texts = () =>
    root
      .findAll((n: ReactTestInstance) => String(n.type) === "Text")
      .map((n) => n.children.join(""))
      .join(" | ");
  return { ...fake, root, all, byId, rows, press, texts };
};

describe("MobileStreamSlotPrompt", () => {
  it("draws nothing while idle or playing", () => {
    const ui = mount({ kind: "idle" });
    expect(ui.all("stream-slot-prompt")).toHaveLength(0);
    ui.set({ kind: "playing" });
    expect(ui.all("stream-slot-prompt")).toHaveLength(0);
  });

  it("@req ACCT-STREAM-02: lists every device playing, oldest first and preselected, in the update modal's design", () => {
    const ui = mount(asking());
    const rows = ui.rows();
    console.info(SUITE, "rows", rows.map((r) => `${r.props.testID} checked=${r.props.accessibilityState.checked}`).join(", "));
    console.info(SUITE, "texts", ui.texts());
    expect(rows.map((r) => r.props.testID)).toEqual(["stream-slot-row-s-tv", "stream-slot-row-s-web", "stream-slot-row-s-phone"]);
    expect(rows.map((r) => r.props.accessibilityRole)).toEqual(["radio", "radio", "radio"]);
    expect(rows.map((r) => r.props.accessibilityState.checked)).toEqual([true, false, false]);
    expect(ui.texts()).toContain("Living room TV");
    expect(ui.texts()).toContain("Chrome on Windows");
    expect(ui.texts()).toContain("Pixel 8");
    // The desktop card: 12 radius, 24 padding, 16 gap, at most 512 wide, the theme's background and border.
    const card = flatStyle(ui.byId("stream-slot-prompt").props.style);
    console.info(SUITE, "card", JSON.stringify(card));
    expect(card).toMatchObject({ borderRadius: 12, padding: 24, gap: 16, maxWidth: 512, borderWidth: 1, backgroundColor: "#000", borderColor: "#444" });
    const modal = ui.root.find((n) => String(n.type) === "Modal");
    expect(modal.props.transparent).toBe(true);
    const backdrop = flatStyle(modal.findAll((n) => String(n.type) === "View")[0]!.props.style);
    expect(backdrop.backgroundColor).toBe("rgba(0,0,0,0.7)");
    // Phone width: the buttons stack with the confirm on top (column-reverse), Cancel first in the tree.
    const footer = ui.byId("stream-slot-cancel").parent!;
    let row: ReactTestInstance | null = footer;
    while (row && flatStyle(row.props.style).flexDirection === undefined) row = row.parent;
    expect(flatStyle(row!.props.style).flexDirection).toBe("column-reverse");
  });

  it("@req ACCT-STREAM-02: picking a device that is not the oldest stops that one", () => {
    const ui = mount(asking());
    ui.press("stream-slot-row-s-web");
    expect(ui.rows().map((r) => r.props.accessibilityState.checked)).toEqual([false, true, false]);
    ui.press("stream-slot-confirm");
    console.info(SUITE, "answers", JSON.stringify(ui.answers));
    expect(ui.answers).toEqual([{ stop: "s-web" }]);
    expect(ui.all("stream-slot-prompt")).toHaveLength(0);
  });

  it("@req ACCT-STREAM-02: confirming without a change stops the oldest", () => {
    const ui = mount(asking());
    ui.press("stream-slot-confirm");
    expect(ui.answers).toEqual([{ stop: "s-tv" }]);
  });

  it("@req ACCT-STREAM-02: Cancel, the × and Android's back all answer cancel", () => {
    const ui = mount(asking());
    ui.press("stream-slot-cancel");
    ui.set(asking());
    ui.press("stream-slot-x");
    ui.set(asking());
    act(() => ui.root.find((n) => String(n.type) === "Modal").props.onRequestClose());
    console.info(SUITE, "answers", JSON.stringify(ui.answers));
    expect(ui.answers).toEqual(["cancel", "cancel", "cancel"]);
  });

  it("@req ACCT-STREAM-02: a stale pick re-opens on the fresh list with its oldest preselected", () => {
    const ui = mount(asking());
    ui.press("stream-slot-row-s-phone");
    ui.set(asking(PLAYING_ON.slice(1)));
    const rows = ui.rows();
    console.info(SUITE, "fresh rows", rows.map((r) => `${r.props.testID}=${r.props.accessibilityState.checked}`).join(","));
    expect(rows.map((r) => r.props.accessibilityState.checked)).toEqual([true, false]);
    ui.press("stream-slot-confirm");
    expect(ui.answers).toEqual([{ stop: "s-web" }]);
  });

  it("@req ACCT-STREAM-02[badger-tv] @bugfix: on TV renders in-tree with focus trap, light ring on the filled button, and Back cancels", () => {
    platform.isTV = true;
    screen.width = 960;
    backListeners.length = 0;
    const ui = mount(asking());
    // In-tree overlay (no native Modal on TV) so tvOS focus traversal can reach the buttons.
    expect(ui.root.findAll((n: ReactTestInstance) => String(n.type) === "Modal")).toHaveLength(0);
    const guides = ui.root.findAll((n: ReactTestInstance) => String(n.type) === "TVFocusGuideView");
    expect(guides.length).toBeGreaterThanOrEqual(1);
    expect(guides[0]!.props).toMatchObject({ trapFocusUp: true, trapFocusDown: true, trapFocusLeft: true, trapFocusRight: true });

    const preferred = ui.root
      .findAll((n: ReactTestInstance) => typeof n.type === "string" && n.props.hasTVPreferredFocus === true)
      .map((n) => n.props.testID);
    console.info(SUITE, "TV preferred focus", preferred);
    expect(preferred).toEqual(["stream-slot-row-s-tv"]);
    let row: ReactTestInstance | null = ui.byId("stream-slot-cancel").parent;
    while (row && flatStyle(row.props.style).flexDirection === undefined) row = row.parent;
    // FocusRing wraps each button; the first ancestor with a direction is the footer.
    expect(flatStyle(row!.props.style)).toMatchObject({ flexDirection: "row", justifyContent: "flex-end" });
    // The ring shows on the focused row in accent, and on the filled confirm button in light text colour.
    const ring = ui.byId("stream-slot-row-s-web").parent!;
    expect(flatStyle(ring.props.style).borderColor).toBe("transparent");
    act(() => ui.byId("stream-slot-row-s-web").props.onFocus());
    expect(flatStyle(ui.byId("stream-slot-row-s-web").parent!.props.style).borderColor).toBe("#f4a261");
    act(() => ui.byId("stream-slot-confirm").props.onFocus());
    expect(flatStyle(ui.byId("stream-slot-confirm").parent!.props.style).borderColor).toBe("#fff");

    // Back / Menu dismisses on TV.
    let handled = false;
    act(() => {
      handled = backListeners[backListeners.length - 1]!();
    });
    expect(handled).toBe(true);
    expect(ui.answers).toEqual(["cancel"]);
  });

  it("after another device took the place, says where it plays now with one Close button", () => {
    const ui = mount({ kind: "takenOver", device: { deviceName: "Living room TV", deviceType: "tv" } });
    console.info(SUITE, "notice", ui.texts());
    expect(ui.texts()).toContain("Living room TV");
    expect(ui.rows()).toHaveLength(0);
    expect(ui.all("stream-slot-confirm")).toHaveLength(0);
    ui.press("stream-slot-close");
    expect(ui.dismissed()).toBe(1);
    expect(ui.all("stream-slot-prompt")).toHaveLength(0);
  });

  it("@req UX-I18N-07: asks in the account's language when the device's differs", () => {
    // Hand-try 2026-12-10 (Badger 0.1.147, op9): phone in French, account in English, the question came up in French.
    languages.firstRead = "fr";
    languages.live = "en";
    const ui = mount(asking(PLAYING_ON.slice(0, 1)), null);
    console.info(SUITE, "account en, device fr:", ui.texts());
    expect(ui.texts()).toContain("Already playing on Living room TV");
    expect(ui.texts()).toContain("Cancel");
    expect(ui.texts()).not.toContain("Annuler");
  });
});
