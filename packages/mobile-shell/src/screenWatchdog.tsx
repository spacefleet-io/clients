/**
 * No screen is ever left blank (UX-CRASH-03) and a screen whose subject is gone moves the user on (UX-CRASH-02): the
 * React Native half for the phone and TV apps (Badger, Parrot). The rules (settle, report once per route shape,
 * fallback) live in `@space/shared/screenFallback`; what a screen shows is `probeScreenNode` (./screenProbe).
 *
 * - `ScreenContentRoot`: every screen renders into one (the app's screen layout wraps each route), keyed by the route.
 * - `useMobileScreenWatchdog(...)`: mount once at the app's root with the focused route's path and root key; `onBlank`
 *   logs `blank.line` at ERROR (a reported error, REL-LOG-06), `onLeave` shows `notify.screen.screenEmpty` and moves.
 * - `useScreenDialog(open)`: a dialog drawn outside the screen roots (What's new, the TV's update window) holds the
 *   watchdog while open, as a native `Modal` inside a root does.
 * - `useSubjectGone(...)`: a detail screen whose read answered "no such item": INFO log (the kind only), the notice,
 *   then the screen's own way back.
 */
import React, { useCallback, useEffect, useRef, type ReactNode } from "react";
import { View } from "react-native";
import {
  createScreenWatchdog,
  type BlankScreen,
  type ScreenFallback,
  type ScreenProbe,
  type ScreenWatchdog,
} from "@space/shared/screenFallback";
import { scopeLogger } from "./logger";
import { probeScreenNode, type ScreenNode } from "./screenProbe";
import { showScreenNotice, type ScreenNoticeKey } from "./screenNoticeBus";

const log = scopeLogger("screen");

const roots = new Map<string, unknown>();
let openDialogs = 0;

const isScreenNode = (value: unknown): value is ScreenNode =>
  typeof value === "object" && value !== null && "nodeType" in value && "childNodes" in value;

const registryNode = (key: string): ScreenNode | null | "unreadable" => {
  const instance = roots.get(key);
  if (instance === undefined || instance === null) return null;
  return isScreenNode(instance) ? instance : "unreadable";
};

type NodeSource = (key: string) => ScreenNode | null | "unreadable";
let source: NodeSource = registryNode;

/** Tests: read a screen's tree from somewhere else (a react-test-renderer tree). `null` restores the native reader. */
export const setScreenNodeSource = (next: ((key: string) => ScreenNode | null) | null): void => {
  source = next ?? registryNode;
};

/** The view every screen draws into; `screenKey` is the route's key (the watchdog's `rootKey`). */
export const ScreenContentRoot = ({ screenKey, children }: { screenKey: string; children: ReactNode }) => {
  const ref = useCallback(
    (instance: unknown) => {
      if (instance) roots.set(screenKey, instance);
      else roots.delete(screenKey);
    },
    [screenKey],
  );
  return (
    <View ref={ref as never} style={{ flex: 1 }} nativeID="screen-root" testID={`screen-root:${screenKey}`} collapsable={false}>
      {children}
    </View>
  );
};

export const useScreenDialog = (open: boolean): void => {
  useEffect(() => {
    if (!open) return undefined;
    openDialogs += 1;
    log.debug("screen.dialog_open", { open: openDialogs });
    return () => {
      openDialogs -= 1;
      log.debug("screen.dialog_closed", { open: openDialogs });
    };
  }, [open]);
};

let warnedUnreadable = false;

/** What the screen under `key` shows now. */
export const probeScreenRoot = (key: string): ScreenProbe => {
  if (openDialogs > 0) return "dialog";
  const node = source(key);
  // No root: the navigator is not drawn (the app's own loading or sign-in gates sit outside it) or the screen has not
  // mounted yet. Not judged: a false "blank" would throw users out of a screen the watchdog cannot see.
  if (node === null) {
    log.debug("screen.probe_no_root", {});
    return "content";
  }
  if (node === "unreadable") {
    // A build without the native DOM node API cannot be read: never judge (a false "blank" would throw users out).
    if (!warnedUnreadable) {
      warnedUnreadable = true;
      log.warn("screen.probe_unreadable", { key: "root" });
    }
    return "content";
  }
  return probeScreenNode(node);
};

export type MobileScreenWatchdogOptions = {
  /** The focused screen's path (`/Album/<id>`); ids stay in the path, reports use `shapeOf` only. `null`: no screen. */
  path: string | null;
  /** The focused screen's `ScreenContentRoot` key. */
  rootKey: string;
  shapeOf: (path: string) => string;
  parentOf: (path: string) => string | null;
  home: string;
  onBlank: (blank: BlankScreen) => void;
  onLeave: (fallback: ScreenFallback | null, blank: BlankScreen) => void;
  settleMs?: number;
  stuckMs?: number;
};

/**
 * Neither app saves its navigation state, so no screen is ever "restored" at launch (the shared watchdog's `restored`
 * stays false).
 */
export function useMobileScreenWatchdog({ path, rootKey, shapeOf, parentOf, home, onBlank, onLeave, settleMs, stuckMs }: MobileScreenWatchdogOptions): void {
  // The latest callbacks and root are read through a ref, so a re-render never restarts a settle wait.
  const latest = useRef({ shapeOf, parentOf, onBlank, onLeave, rootKey });
  latest.current = { shapeOf, parentOf, onBlank, onLeave, rootKey };
  const watchdogRef = useRef<ScreenWatchdog | null>(null);
  const active = path !== null;

  useEffect(() => {
    if (!active) return undefined;
    const watchdog = createScreenWatchdog({
      shapeOf: (value) => latest.current.shapeOf(value),
      parentOf: (value) => latest.current.parentOf(value),
      home,
      settleMs,
      stuckMs,
      probe: () => probeScreenRoot(latest.current.rootKey),
      report: (blank) => latest.current.onBlank(blank),
      leave: (fallback, blank) => latest.current.onLeave(fallback, blank),
      info: (message, fields) => log.debug(message, fields),
    });
    watchdogRef.current = watchdog;
    return () => {
      watchdog.dispose();
      watchdogRef.current = null;
    };
  }, [active, home, settleMs, stuckMs]);

  useEffect(() => {
    if (path === null) return;
    log.debug("screen.route", { shape: latest.current.shapeOf(path) });
    watchdogRef.current?.route(path, { restored: false });
  }, [path, home, settleMs, stuckMs]);
}

/**
 * The shared handling of a watchdog leave: ERROR already logged by `onBlank`; this tells the user and moves, or stays
 * when there is nowhere left to go.
 */
export const leaveBlankScreen = (fallback: ScreenFallback | null, blank: BlankScreen, go: (fallback: ScreenFallback) => void): void => {
  if (!fallback) {
    log.info("screen.blank_nowhere_to_go", { shape: blank.shape, reason: blank.reason });
    return;
  }
  log.info("screen.leaving", { shape: blank.shape, reason: blank.reason, kind: fallback.kind });
  showScreenNotice("notify.screen.screenEmpty");
  go(fallback);
};

/** `onBlank` for both apps: the line at ERROR (route shape only), which becomes a report when the user opted in. */
export const reportBlankScreen = (blank: BlankScreen): void => {
  log.error(blank.line, { shape: blank.shape, reason: blank.reason, restored: blank.restored });
};

export type SubjectKind = "title" | "playlist" | "album" | "artist" | "genre";

/**
 * UX-CRASH-02: once `gone` turns true (the read answered and the item is not there, which is not a failed read), runs
 * once: INFO log with the kind only (never the id or title), the notice, then `leave` (the screen's way back).
 */
export const useSubjectGone = ({ gone, kind, textKey, leave }: { gone: boolean; kind: SubjectKind; textKey: ScreenNoticeKey; leave: () => void }): void => {
  const fired = useRef(false);
  const latestLeave = useRef(leave);
  latestLeave.current = leave;
  useEffect(() => {
    if (!gone || fired.current) return;
    fired.current = true;
    log.info("screen.subject_gone", { kind });
    showScreenNotice(textKey);
    latestLeave.current();
  }, [gone, kind, textKey]);
};
