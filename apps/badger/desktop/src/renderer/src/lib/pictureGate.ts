/**
 * The desktop ready gate's wait for mpv's first picture (`vo-configured`), at launch and at a loadfile reload.
 *
 * @bugfix mpv-picture-budget-reported-as-fault (Bugsink BADGER-DESKTOP-52, badger-desktop 0.1.202, 2026-12-22): the
 * gate warned as soon as its 5 s budget passed, and every warning line is a Bugsink issue and an alert (REL-LOG-06).
 * On a slow connection the first pieces of the video take longer than that to arrive, so mpv has nothing to show yet:
 * the designed slow path, which the viewer-facing `slow-start` report (PLAY-LAG-01) already covers. The gate still
 * opens at the budget, but goes on watching: a picture that comes late logs at info, and only one still missing
 * `PICTURE_FAULT_MS` after the gate began warns.
 */

export const PICTURE_BUDGET_MS = 5_000;
export const PICTURE_FAULT_MS = 30_000;

export type LatePictureOutcome = "shown-late" | "superseded" | "not-shown";

type PictureGateLog = {
  info: (fields: Record<string, unknown>, message: string) => void;
  warn: (fields: Record<string, unknown>, message: string) => void;
};

export type PictureGateOptions = {
  /** Polls mpv until it shows a picture or `budgetMs` passes (`waitForVoConfigured`). */
  wait: (budgetMs: number) => Promise<boolean>;
  /** Whether this load is still the one in mpv: a closed player or a newer load is no fault. */
  active: () => boolean;
  log: PictureGateLog;
  /** "launch" or "loadfile" (the reload), as in the engine's other gate lines. */
  path: string;
  startedAtMs: number;
  now?: () => number;
};

export type PictureGateResult = {
  shown: boolean;
  /** The watch that goes on past the budget; null when the picture came in time. Never awaited by the engine. */
  late: Promise<LatePictureOutcome> | null;
};

const watchLatePicture = async ({
  wait,
  active,
  log,
  path,
  startedAtMs,
  now = Date.now,
}: PictureGateOptions): Promise<LatePictureOutcome> => {
  const elapsedMs = () => now() - startedAtMs;
  const superseded = (): LatePictureOutcome => {
    log.info({ path, elapsedMs: elapsedMs() }, "picture watch: player closed or file replaced before its first picture");
    return "superseded";
  };
  if (!active()) return superseded();
  log.info(
    { path, budgetMs: PICTURE_BUDGET_MS, elapsedMs: elapsedMs() },
    `${path} no picture from mpv within budget; opening the ready gate anyway, still watching`,
  );
  const shown = await wait(PICTURE_FAULT_MS - elapsedMs());
  // Checked before `shown`: after a newer load, the picture mpv shows is that load's.
  if (!active()) return superseded();
  if (shown) {
    log.info({ path, elapsedMs: elapsedMs() }, `${path} first picture came late`);
    return "shown-late";
  }
  log.warn({ path, elapsedMs: elapsedMs() }, `${path} still no picture from mpv long after the ready gate`);
  return "not-shown";
};

/** Resolves when mpv shows a picture or the budget passes, whichever is first. */
export const waitForPicture = async (options: PictureGateOptions): Promise<PictureGateResult> => {
  if (await options.wait(PICTURE_BUDGET_MS)) return { shown: true, late: null };
  return { shown: false, late: watchLatePicture(options) };
};
