import { useEffect, useRef, type RefObject } from "react";
import {
  createScreenWatchdog,
  type BlankScreen,
  type ScreenFallback,
  type ScreenProbe,
  type ScreenWatchdog,
} from "@space/shared/screenFallback";
import { notifyLanguage, notifyTranslator, type NotifyTexts } from "@space/notify-core/texts";
import { toast } from "./notifications";

/**
 * No screen is ever left blank (UX-CRASH-03), the web apps' half: what a DOM screen shows, and the hook that watches
 * every route. The rules (settle, report once per route shape, fallback) live in `@space/shared/screenFallback`.
 *
 * - `probeScreenContent(root)`, in this order: `dialog` while a dialog is open anywhere on the page (a loading modal is
 *   a portal outside the root); `content` when the root holds visible words, a picture or a control outside the app's
 *   chrome (`[data-screen-chrome]`, the top bar every page draws) and outside any busy marker (`[aria-busy="true"]`,
 *   `[role="progressbar"]`, `[data-loading]`: a spinner's own "Loading…" is part of the spinner, while a picture or a
 *   control inside one still counts), even with a busy marker beside it; `loading` when a busy marker is all there
 *   is; `blank` otherwise. Hidden things (`hidden`,
 *   `aria-hidden="true"`, `inert`, `.sr-only`, `display: none`, `visibility: hidden`) never count.
 * - `useScreenWatchdog(...)`: mount once around the routes; `onBlank` logs the line at ERROR (which reaches the
 *   server when the user opted in), `onLeave` tells the user and navigates (replacing the entry).
 */

const BUSY = '[aria-busy="true"], [role="progressbar"], [data-loading]';
const OPEN_DIALOG = '[role="dialog"], [role="alertdialog"]';
const CHROME = "[data-screen-chrome]";
const PICTURE = new Set(["IMG", "VIDEO", "CANVAS", "PICTURE", "IFRAME"]);
const CONTROL = 'button, a[href], input, select, textarea, [role="button"], [role="link"], svg[role="img"]';

const hiddenElement = (element: Element): boolean => {
  if (element.matches(CHROME)) return true;
  if (element.hasAttribute("hidden") || element.hasAttribute("inert")) return true;
  if (element.getAttribute("aria-hidden") === "true" || element.classList.contains("sr-only")) return true;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return style?.display === "none" || style?.visibility === "hidden";
};

/**
 * Depth-first: a hidden element or the chrome hides its whole subtree. Inside a busy marker words do not count (a
 * spinner's "Loading…"), but a picture or a control still does: a busy list the user can still press is not a dead end.
 */
const showsSomething = (node: Node, inBusy = false): boolean => {
  if (node.nodeType === Node.TEXT_NODE) return !inBusy && (node.textContent ?? "").trim().length > 0;
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const element = node as Element;
  if (hiddenElement(element)) return false;
  if (PICTURE.has(element.tagName) || element.matches(CONTROL)) return true;
  const busy = inBusy || element.matches(BUSY);
  for (const child of element.childNodes) if (showsSomething(child, busy)) return true;
  return false;
};

export const probeScreenContent = (root: Element): ScreenProbe => {
  if (root.ownerDocument.querySelector(OPEN_DIALOG)) return "dialog";
  for (const child of root.childNodes) if (showsSomething(child)) return "content";
  return root.querySelector(BUSY) ? "loading" : "blank";
};

export type UseScreenWatchdogOptions = {
  /** The element every screen renders into (the routes' wrapper). */
  rootRef: RefObject<Element | null>;
  /** The current path (no query). */
  path: string;
  /** The screen was reopened at launch. */
  restored: boolean;
  shapeOf: (path: string) => string;
  parentOf: (path: string) => string | null;
  home: string;
  onBlank: (blank: BlankScreen) => void;
  onLeave: (fallback: ScreenFallback | null, blank: BlankScreen) => void;
  settleMs?: number;
  stuckMs?: number;
};

export function useScreenWatchdog({ rootRef, path, restored, shapeOf, parentOf, home, onBlank, onLeave, settleMs, stuckMs }: UseScreenWatchdogOptions): void {
  // The watchdog lives as long as the component; the latest callbacks are read through a ref, so a re-render never
  // restarts a settle wait.
  const latest = useRef({ shapeOf, parentOf, onBlank, onLeave });
  latest.current = { shapeOf, parentOf, onBlank, onLeave };
  const watchdogRef = useRef<ScreenWatchdog | null>(null);

  useEffect(() => {
    const watchdog = createScreenWatchdog({
      shapeOf: (value) => latest.current.shapeOf(value),
      parentOf: (value) => latest.current.parentOf(value),
      home,
      settleMs,
      stuckMs,
      probe: () => {
        const root = rootRef.current;
        // No root yet: the screen has not mounted; not blank.
        return root ? probeScreenContent(root) : "loading";
      },
      report: (blank) => latest.current.onBlank(blank),
      leave: (fallback, blank) => latest.current.onLeave(fallback, blank),
    });
    watchdogRef.current = watchdog;
    return () => {
      watchdog.dispose();
      watchdogRef.current = null;
    };
  }, [home, rootRef, settleMs, stuckMs]);

  useEffect(() => {
    watchdogRef.current?.route(path, { restored });
  }, [path, restored, home, rootRef, settleMs, stuckMs]);
}

export type UseScreenFallbackOptions = Omit<UseScreenWatchdogOptions, "onBlank" | "onLeave" | "restored"> & {
  restored?: boolean;
  /** Shows the "this page couldn't be shown" notice (`notify.screen.screenEmpty`) in the app's own way. */
  notice: () => void;
  /** Moves the user to `path`, replacing the current entry (or going back when that is the previous screen). */
  go: (path: string) => void;
  /** Forgets a stored launch route that pointed at the screen (apps that keep one). */
  forget?: () => void;
};

/**
 * `useScreenWatchdog` with the standard answers (UX-CRASH-03), for the web apps that log with `console.*`: the blank
 * line goes out at ERROR under the `[screen]` scope (the web players' report tee and Parrot desktop's console
 * forwarding make it a report when the user opted in, REL-LOG-06; the line carries the route shape only), then the
 * notice and the fallback. A restored screen's stored route is forgotten. Nowhere left to go: stay, logged at INFO.
 */
export function useScreenFallback({ notice, go, forget, restored = false, ...watch }: UseScreenFallbackOptions): void {
  const latest = useRef({ notice, go, forget, shapeOf: watch.shapeOf });
  latest.current = { notice, go, forget, shapeOf: watch.shapeOf };
  useScreenWatchdog({
    ...watch,
    restored,
    onBlank: (blank) => {
      console.error(`[screen] ${blank.line}`);
    },
    onLeave: (fallback, blank) => {
      const { notice: show, go: move, forget: drop, shapeOf } = latest.current;
      if (blank.restored) drop?.();
      if (!fallback) {
        console.info("[screen] screen cannot be shown and nowhere left to go; staying", { shape: blank.shape, reason: blank.reason });
        return;
      }
      console.info("[screen] leaving a screen that cannot be shown", { shape: blank.shape, reason: blank.reason, to: shapeOf(fallback.path), kind: fallback.kind });
      show();
      move(fallback.path);
    },
  });
}

export type ScreenNoticeKey = keyof NotifyTexts["screen"];

/**
 * The screen notices (UX-CRASH-02, UX-CRASH-03) as a short info toast in the app's language (`fr-BE` → French,
 * English for any language the shared texts lack), for the apps whose own i18n does not carry the `notify` texts.
 * The `<Notifications />` host must be mounted.
 */
export const showScreenNotice = (language: string | null | undefined, key: ScreenNoticeKey): void => {
  console.info("[screen] notice", { key, language: notifyLanguage(language) });
  toast.info(notifyTranslator(notifyLanguage(language))(`notify.screen.${key}`));
};

export type UseLeaveGoneScreenOptions = {
  /** The screen's subject (title, album, artist, playlist…) is known to be gone: loaded, and not there. */
  gone: boolean;
  /** The screen's path: the hook leaves once per path. */
  path: string;
  /** The route shape for the log line (never an id or a title). */
  shape: string;
  /** Shows the "no longer in your library" notice for this kind of content. */
  notice: () => void;
  /** Moves the user: previous screen, else up the route path, else Home. */
  leave: () => void;
};

/**
 * A screen whose subject is gone says so and moves the user (UX-CRASH-02). Logged at INFO: content removed elsewhere
 * is not an error. Fires once per path even when React runs effects twice, and again only after the screen showed
 * its subject or moved to another path.
 */
export function useLeaveGoneScreen({ gone, path, shape, notice, leave }: UseLeaveGoneScreenOptions): void {
  const latest = useRef({ shape, notice, leave });
  latest.current = { shape, notice, leave };
  const leftRef = useRef<string | null>(null);
  useEffect(() => {
    if (!gone) {
      leftRef.current = null;
      return;
    }
    if (leftRef.current === path) return;
    leftRef.current = path;
    const { shape: now, notice: show, leave: move } = latest.current;
    console.info("[screen] the screen's subject is gone; leaving", { shape: now });
    show();
    move();
  }, [gone, path]);
}
