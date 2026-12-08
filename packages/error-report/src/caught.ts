/**
 * Errors the apps catch never reach the SDKs' global handlers: the crash guards (UX-CRASH-01) keep them inside the
 * boundary, and a failure turned into a message on screen ("Couldn't play this song") is handled code. Each hands its
 * error here; the reporting adapter that is running (phone, TV, desktop window, browser) plugs its `captureException`
 * in while reporting is on and unplugs it when it stops, so with reporting off a caught error goes nowhere
 * (REL-LOG-06). No imports on purpose: the UI packages load this without any SDK code.
 */

/** Which kind of guard caught the error: a fixed word, never the guarded element's name (it can hold a route or an id). */
export type CaughtErrorGuard = "window" | "screen" | "section" | "overlay" | "item" | "popup";

/**
 * The tags a caught error is reported with, all short fixed words the scrubber keeps (REL-LOG-06): the guard that
 * caught it, or where its message was shown, the step that failed and the native rejection's code.
 */
export type ReportTags = { guard?: CaughtErrorGuard; shown?: string; step?: string; code?: string };

export type CaughtErrorSink = (error: unknown, tags: ReportTags) => void;

let sink: CaughtErrorSink | undefined;

/** Plugs in (or, with `undefined`, unplugs) the running adapter. */
export const setCaughtErrorSink = (next: CaughtErrorSink | undefined): void => {
  sink = next;
};

/** Called by every crash guard; does nothing while reporting is off. Never throws into the guard. */
export const reportCaughtError = (error: unknown, guard: CaughtErrorGuard): void => {
  try {
    sink?.(error, { guard });
  } catch (err) {
    console.warn("[error-report] could not report a caught error", err);
  }
};

const steps = new WeakMap<object, string>();

/**
 * Names the step a failure came from, so a report and the log say which part of a longer job broke. The same error
 * object is rethrown (its native `code` and stack stay); a non-Error rejection becomes an Error. The innermost step
 * wins: an outer `withStep` does not overwrite it.
 */
export const withStep = async <T>(step: string, work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    if (!steps.has(error)) steps.set(error, step);
    throw error;
  }
};

/** The step `withStep` tagged the error with, if any. */
export const errorStep = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null ? steps.get(error) : undefined;

/** A native rejection's code (React Native puts it on the Error), lowercased; undefined when there is none. */
export const errorCode = (error: unknown): string | undefined => {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && code ? code.toLowerCase() : undefined;
};

/**
 * Reports a failure whose message the app shows on screen. `shown` is a fixed word for where (play, queue, player,
 * save...). Callers skip expected outcomes (a cancel, wrong input, nothing to play). Does nothing while reporting is
 * off and never throws into the screen.
 */
export const reportShownError = (error: unknown, shown: string): void => {
  try {
    const tags: ReportTags = { shown };
    const step = errorStep(error);
    const code = errorCode(error);
    if (step) tags.step = step;
    if (code) tags.code = code;
    sink?.(error, tags);
  } catch (err) {
    console.warn("[error-report] could not report a shown error", err);
  }
};
