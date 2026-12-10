// UX-NOTICE-04: how the phone's notice tab and its history sheet move. Kept apart from the component so the rules are
// testable without a device: a thin line on the right edge at rest, a small tab with the bell and the unread count
// when something unread is there, a nudge left when more arrives, and a drag left or a tap opens the history.

/** The tab's touch area, against the right edge of the screen; the line or tab is centred in it. */
export const NOTICE_TAB_HIT = { width: 30, height: 64 } as const;
/** How far below the status bar the touch area starts. */
export const NOTICE_TAB_TOP = 70;
/** At rest: a thin grey line. */
export const NOTICE_LINE = { width: 5, height: 44, radius: 4, color: "#5a5e74" } as const;
/** With something unread: a small tab holding the bell. */
export const NOTICE_TAB = { width: 26, height: 46, radius: 14, icon: 16 } as const;
export const NOTICE_MORPH_MS = 300;

/** A drag further left than this (points) opens the history when released. */
export const NOTICE_TAB_OPEN_DRAG = 20;

/** The history sheet: share of the screen's width, its left corners, its scrim. */
export const NOTICE_SHEET_SHARE = 0.82;
export const NOTICE_SHEET_RADIUS = 22;
export const NOTICE_SCRIM_COLOR = "rgba(5,6,12,0.55)";
export const NOTICE_SHEET_OPEN_MS = 320;
export const NOTICE_SHEET_CLOSE_MS = 250;

/**
 * One nudge cycle (2.4s, played three times): left 9pt, back, left 5pt, back, then still for the rest of the cycle.
 * Each step is `[translateX, duration ms]`.
 */
export const NOTICE_NUDGE_STEPS: readonly (readonly [number, number])[] = [
  [-9, 240],
  [0, 240],
  [-5, 192],
  [0, 192],
  [0, 1536],
];
export const NOTICE_NUDGE_CYCLES = 3;

/** The tab nudges only when the unread count grows while the history is closed. */
export const shouldNudge = (previousUnread: number, unread: number, open: boolean): boolean => !open && unread > previousUnread;

/** Released after a horizontal drag of `dx` (negative = left): open the history or not. */
export const shouldOpenFromDrag = (dx: number): boolean => dx < -NOTICE_TAB_OPEN_DRAG;

/** The tab claims a touch as a drag once it moves left more than sideways-ish, so vertical page scrolls stay the page's. */
export const isLeftDrag = (dx: number, dy: number): boolean => dx < -4 && Math.abs(dx) > Math.abs(dy);
