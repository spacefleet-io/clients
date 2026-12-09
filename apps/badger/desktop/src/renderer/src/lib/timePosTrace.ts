/**
 * Diagnostic trace of the time-pos values mpv pushes (kept from the mpv-launch-loop investigation, rule
 * keep-diagnostic-logs): a sample about once a second, and every backward jump of more than 1 s, the signature of an
 * mpv-internal segment reset or of a seek.
 *
 * The jump is logged at info, never warn: a seek back with mpv's own keys or OSC (which the app does not see), a
 * chapter jump, a quality reload or the next episode all make one, so it needs nobody (REL-LOG-41), and with error
 * reports on every warning line becomes a Bugsink issue and an alert (REL-LOG-06; Bugsink BADGER-DESKTOP-5).
 */
import type { BrowserLogger } from "@space/logger/browser";

export type TimePosTraceDeps = {
  log: Pick<BrowserLogger, "info" | "debug">;
  lifecycleKind: () => string;
  windowHidden: () => boolean;
  now?: () => number;
};

/** The `observe("time-pos")` callback of one player session: it keeps the previous value between pushes. */
export const createTimePosTrace = ({ log, lifecycleKind, windowHidden, now = Date.now }: TimePosTraceDeps) => {
  let lastValue: number | null = null;
  let lastLogAt = 0;
  return (value: unknown): void => {
    const v = typeof value === "number" ? value : null;
    if (v === null) return;
    const at = now();
    const retrograde = lastValue !== null && v < lastValue - 1;
    if (retrograde) {
      log.info({ from: lastValue, to: v, jumpSec: (lastValue ?? 0) - v, lifecycleKind: lifecycleKind() }, "time-pos RETROGRADE jump (segment reset or seek)");
    }
    if (at - lastLogAt > 1000 || retrograde) {
      const sample = { timePos: v, lifecycleKind: lifecycleKind() };
      // 1 Hz info while visible; debug while the window is hidden (issue #25 P19-residual — no per-tick info logs
      // from an invisible window).
      if (windowHidden()) log.debug(sample, "time-pos sample (hidden)");
      else log.info(sample, "time-pos sample");
      lastLogAt = at;
    }
    lastValue = v;
  };
};
