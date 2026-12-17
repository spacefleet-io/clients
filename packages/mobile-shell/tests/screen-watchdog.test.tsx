/**
 * @test-id MOBILE-SHELL-SCREEN-WATCHDOG-001
 * @level unit
 * @req UX-CRASH-03[badger-mobile,badger-tv,parrot,parrot-tv]
 * @req UX-CRASH-02[badger-mobile,badger-tv,parrot,parrot-tv]
 * @bugfix @regression-proof
 * @why Chris (2026-12-17, #6909): no user is ever left on a blank screen. The phone and TV apps (Badger, Parrot) had no
 *   watchdog: a screen that rendered nothing, or a spinner forever, stayed so. This walks the shared React Native layer
 *   both apps use: the probe that reads a screen's native tree (text, artwork and controls are content; the top bar
 *   never is; a spinner alone is loading; an open dialog is never judged), the hook that runs the shared watchdog over
 *   a screen root (ERROR line with the route shape only, then a fallback), the "page could not be shown" / "this title
 *   is gone" notice, and the once-only "subject gone" step (INFO log, notice, leave).
 * @covers packages/mobile-shell/src/screenProbe.ts packages/mobile-shell/src/screenWatchdog.tsx packages/mobile-shell/src/screenNotice.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, absoluteFill: {} },
  Text: "Text",
  View: "View",
  Image: "Image",
  ActivityIndicator: "ActivityIndicator",
  Modal: "Modal",
  Platform: { OS: "android", isTV: false },
}));
const logs = vi.hoisted(() => [] as Array<{ level: string; scope: string; event: string; data?: Record<string, unknown> }>);
vi.mock("../src/logger", () => ({
  scopeLogger: (scope: string) => ({
    debug: (event: string, data?: Record<string, unknown>) => logs.push({ level: "debug", scope, event, data }),
    info: (event: string, data?: Record<string, unknown>) => logs.push({ level: "info", scope, event, data }),
    warn: (event: string, data?: Record<string, unknown>) => logs.push({ level: "warn", scope, event, data }),
    error: (event: string, data?: Record<string, unknown>) => logs.push({ level: "error", scope, event, data }),
  }),
}));
vi.mock("../src/i18n", () => ({ useTranslation: () => ({ t: (key: string) => `t(${key})`, i18n: { language: "en" } }) }));
vi.mock("../src/components/mobile-notice-toast", () => ({ MobileNoticeToast: "MobileNoticeToast" }));

import { probeScreenNode, testRendererScreenNode, type ScreenNode } from "../src/screenProbe";
import {
  ScreenContentRoot,
  setScreenNodeSource,
  useMobileScreenWatchdog,
  useScreenDialog,
  useSubjectGone,
  type MobileScreenWatchdogOptions,
} from "../src/screenWatchdog";
import { MobileScreenNoticeHost } from "../src/screenNotice";
import { showScreenNotice } from "../src/screenNoticeBus";

const T = "[MOBILE-SHELL-SCREEN-WATCHDOG-001]";
const phase = (name: string) => console.info(`${T} phase: ${name}`);

/** A Fabric element as `ReactNativeElement` shows it (only what the probe reads). */
const el = (nodeName: string, children: ScreenNode[] = [], extra: Partial<ScreenNode> = {}): ScreenNode => ({
  nodeType: 1,
  nodeName,
  id: "",
  childNodes: children,
  getBoundingClientRect: () => ({ width: 100, height: 20 }),
  ...extra,
});
const text = (value: string): ScreenNode => ({ nodeType: 3, nodeName: "#text", textContent: value, childNodes: [] });

beforeEach(() => {
  logs.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  setScreenNodeSource(null);
  vi.useRealTimers();
});

describe("the native screen probe", () => {
  it("reads text, artwork and controls as content, a spinner alone as loading, the top bar never", () => {
    phase("text");
    expect(probeScreenNode(el("RN:View", [el("RN:Paragraph", [text("Dune")])]))).toBe("content");
    phase("whitespace only");
    expect(probeScreenNode(el("RN:View", [el("RN:Paragraph", [text("  \n")])]))).toBe("blank");
    phase("an empty tree (the sky behind nothing)");
    expect(probeScreenNode(el("RN:View", [el("RN:View"), el("RN:View", [el("RN:View")])]))).toBe("blank");
    phase("artwork, svg, input");
    expect(probeScreenNode(el("RN:View", [el("RN:Image")]))).toBe("content");
    expect(probeScreenNode(el("RN:View", [el("RNSVGSvgView", [el("RNSVGPath")])]))).toBe("content");
    expect(probeScreenNode(el("RN:View", [el("RN:AndroidTextInput")]))).toBe("content");
    phase("a zero-size picture does not count");
    expect(probeScreenNode(el("RN:View", [el("RN:Image", [], { getBoundingClientRect: () => ({ width: 0, height: 0 }) })]))).toBe("blank");
    phase("the top bar alone");
    const topBar = el("RN:View", [el("RN:Paragraph", [text("Home")]), el("RN:Image")], { id: "screen-chrome" });
    expect(probeScreenNode(el("RN:View", [topBar]))).toBe("blank");
    phase("spinners");
    expect(probeScreenNode(el("RN:View", [topBar, el("RN:ActivityIndicatorView")]))).toBe("loading");
    expect(probeScreenNode(el("RN:View", [el("RN:AndroidProgressBar")]))).toBe("loading");
    const mascot = el("RN:View", [el("RNSVGSvgView")], { id: "screen-busy" });
    phase("the mascot loader (an svg inside a busy marker) is the wait, not content");
    expect(probeScreenNode(el("RN:View", [mascot]))).toBe("loading");
    phase("a text field inside a busy marker is still something to use");
    expect(probeScreenNode(el("RN:View", [el("RN:View", [el("RN:AndroidTextInput")], { id: "screen-busy" })]))).toBe("content");
    expect(probeScreenNode(el("RN:View", [el("RN:View", [el("RN:Paragraph", [text("Loading…")])], { id: "screen-busy" })]))).toBe("loading");
    phase("a spinner next to content is content");
    expect(probeScreenNode(el("RN:View", [el("RN:ActivityIndicatorView"), el("RN:Paragraph", [text("Dune")])]))).toBe("content");
  });

  it("never judges a screen while a dialog is open", () => {
    phase("a native modal in the tree");
    expect(probeScreenNode(el("RN:View", [el("RN:ModalHostView", [el("RN:Paragraph", [text("What's new")])])]))).toBe("dialog");
    phase("a dialog drawn outside the screen (the counter)");
    expect(probeScreenNode(el("RN:View"), { dialogOpen: true })).toBe("dialog");
  });

  it("reads a react-test-renderer tree the same way", () => {
    phase("mapping host names");
    let renderer!: ReactTestRenderer;
    act(() => void (renderer = create(
      <View>
        <View nativeID="screen-chrome">
          <Text>Top bar</Text>
        </View>
        <ActivityIndicator />
      </View>,
    )));
    expect(probeScreenNode(testRendererScreenNode(renderer.toJSON()))).toBe("loading");
    act(() => renderer.update(
      <View>
        <Text>Dune</Text>
      </View>,
    ));
    expect(probeScreenNode(testRendererScreenNode(renderer.toJSON()))).toBe("content");
    act(() => renderer.update(
      <View>
        <Modal visible={false}>
          <Text>hidden</Text>
        </Modal>
      </View>,
    ));
    expect(probeScreenNode(testRendererScreenNode(renderer.toJSON()))).toBe("blank");
    act(() => renderer.update(<Modal visible>{null}</Modal>));
    expect(probeScreenNode(testRendererScreenNode(renderer.toJSON()))).toBe("dialog");
  });
});

// The react-native mock's host names, typed loosely for JSX.
const View = "View" as unknown as React.ComponentType<React.PropsWithChildren<{ nativeID?: string; testID?: string }>>;
const Text = "Text" as unknown as React.ComponentType<React.PropsWithChildren>;
const ActivityIndicator = "ActivityIndicator" as unknown as React.ComponentType;
const Modal = "Modal" as unknown as React.ComponentType<React.PropsWithChildren<{ visible?: boolean }>>;

describe("the watchdog over a screen root", () => {
  type Leave = Parameters<MobileScreenWatchdogOptions["onLeave"]>;
  const harness = () => {
    const blanks: Parameters<MobileScreenWatchdogOptions["onBlank"]>[0][] = [];
    const leaves: Leave[] = [];
    const Shell = ({ path, children }: { path: string; children: React.ReactNode }) => {
      useMobileScreenWatchdog({
        path,
        rootKey: "screen",
        shapeOf: (value) => value.split("/")[1] ?? "",
        parentOf: (value) => (value === "/Main" ? null : "/Main"),
        home: "/Main",
        settleMs: 100,
        stuckMs: 1_000,
        onBlank: (blank) => blanks.push(blank),
        onLeave: (...args) => leaves.push(args),
      });
      return <ScreenContentRoot screenKey="screen">{children}</ScreenContentRoot>;
    };
    let renderer: ReactTestRenderer;
    // The renderer's tree stands for the native one (no Fabric under node).
    setScreenNodeSource(() => testRendererScreenNode(renderer.toJSON()));
    return { blanks, leaves, Shell, mount: (ui: React.ReactElement) => act(() => void (renderer = create(ui))), update: (ui: React.ReactElement) => act(() => renderer.update(ui)) };
  };

  it("logs a blank screen by its route shape and leaves it for the previous screen", async () => {
    const { blanks, leaves, Shell, mount, update } = harness();
    phase("Home shows content");
    mount(
      <Shell path="/Main">
        <Text>Home</Text>
      </Shell>,
    );
    await act(async () => void vi.advanceTimersByTime(150));
    expect(blanks).toEqual([]);
    phase("a detail screen renders nothing");
    update(<Shell path="/Album/secret-album-id">{null}</Shell>);
    await act(async () => void vi.advanceTimersByTime(150));
    console.info(`${T} state blanks: ${JSON.stringify(blanks)} leaves: ${JSON.stringify(leaves)}`);
    expect(blanks).toEqual([{ shape: "Album", restored: false, reason: "blank", line: "blank screen route=Album restored=false" }]);
    expect(JSON.stringify(blanks)).not.toContain("secret-album-id");
    expect(leaves[0]![0]).toEqual({ path: "/Main", kind: "previous" });
  });

  it("leaves a screen busy with nothing else for the stuck time, and never judges it under an open dialog", async () => {
    const { blanks, leaves, Shell, mount, update } = harness();
    const Dialog = ({ open }: { open: boolean }) => {
      useScreenDialog(open);
      return null;
    };
    phase("a dialog is open over a blank screen");
    mount(
      <Shell path="/Main">
        <Dialog open />
      </Shell>,
    );
    await act(async () => void vi.advanceTimersByTime(2_000));
    expect(blanks).toEqual([]);
    phase("the dialog closes, a spinner stays forever");
    update(
      <Shell path="/Playlist/p1">
        <Dialog open={false} />
        <ActivityIndicator />
      </Shell>,
    );
    await act(async () => void vi.advanceTimersByTime(1_100));
    console.info(`${T} state blanks: ${JSON.stringify(blanks)}`);
    expect(blanks.map((blank) => blank.reason)).toEqual(["stuck-loading"]);
    expect(leaves).toHaveLength(1);
  });
});

describe("the screen notice and a subject that is gone", () => {
  it("shows the notice once, logs at INFO with the kind only, and leaves", async () => {
    const left: string[] = [];
    const Detail = ({ gone }: { gone: boolean }) => {
      useSubjectGone({ gone, kind: "album", textKey: "notify.screen.albumGone", leave: () => left.push("back") });
      return null;
    };
    let renderer!: ReactTestRenderer;
    phase("the album is still loading");
    act(() => {
      renderer = create(
        <>
          <MobileScreenNoticeHost />
          <Detail gone={false} />
        </>,
      );
    });
    expect(renderer.root.findAllByType("MobileNoticeToast" as never)).toHaveLength(0);
    phase("the read answers: no such album");
    act(() =>
      renderer.update(
        <>
          <MobileScreenNoticeHost />
          <Detail gone />
        </>,
      ),
    );
    act(() =>
      renderer.update(
        <>
          <MobileScreenNoticeHost />
          <Detail gone />
        </>,
      ),
    );
    const toast = renderer.root.findByType("MobileNoticeToast" as never);
    console.info(`${T} state logs: ${JSON.stringify(logs)}`);
    expect(toast.props.title).toBe("t(notify.screen.albumGone)");
    expect(left).toEqual(["back"]);
    const gone = logs.filter((line) => line.event === "screen.subject_gone");
    expect(gone).toEqual([{ level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "album" } }]);
    expect(logs.some((line) => line.level === "error")).toBe(false);
    phase("the notice leaves on its own");
    await act(async () => void vi.advanceTimersByTime(9_000));
    expect(renderer.root.findAllByType("MobileNoticeToast" as never)).toHaveLength(0);
    phase("a notice with no host mounted is logged, not lost silently");
    act(() => renderer.unmount());
    showScreenNotice("notify.screen.screenEmpty");
    expect(logs.some((line) => line.event === "screen.notice_no_host")).toBe(true);
  });
});
