/**
 * The three loads a fresh mpv launch waits on before it spawns mpv: the metadata payload (subtitle caching, up to
 * its own budget), the HLS prewarm (init + first segments, up to its own budget) and the backdrop still (up to its
 * own timeout). None needs another's answer, so they start together and the launch waits for the slowest one
 * instead of their sum: on a 2-core Celeron the serial chain cost up to 6.5 s before mpv even started (#928).
 *
 * Each load keeps its own budget and fallback; a load that rejects rejects the whole wait (the caller's launch
 * error path), the others still run to their own end. Timings are the ms from the start to each load's answer.
 */
export interface PrelaunchLoads<M, P, B> {
  metadata: () => Promise<M>;
  prewarm: () => Promise<P>;
  backdrop: () => Promise<B>;
}

export interface PrelaunchTimings {
  metadataMs: number;
  prewarmMs: number;
  backdropMs: number;
  totalMs: number;
}

export interface PrelaunchResult<M, P, B> {
  metadata: M;
  prewarm: P;
  backdrop: B;
  timings: PrelaunchTimings;
}

export const runPrelaunchLoads = async <M, P, B>(
  loads: PrelaunchLoads<M, P, B>,
  now: () => number = Date.now,
): Promise<PrelaunchResult<M, P, B>> => {
  const startedAt = now();
  const timed = async <T>(run: () => Promise<T>): Promise<[T, number]> => {
    const value = await run();
    return [value, now() - startedAt];
  };
  const [[metadata, metadataMs], [prewarm, prewarmMs], [backdrop, backdropMs]] = await Promise.all([
    timed(loads.metadata),
    timed(loads.prewarm),
    timed(loads.backdrop),
  ]);
  return {
    metadata,
    prewarm,
    backdrop,
    timings: { metadataMs, prewarmMs, backdropMs, totalMs: now() - startedAt },
  };
};

/** `{ a: 1, b: null }` → `"a=1 b=-"`: launch stage timings as one log field the console preview never cuts. */
export const formatLaunchTimeline = (stages: Record<string, number | null>): string =>
  Object.entries(stages)
    .map(([name, ms]) => `${name}=${ms === null ? "-" : Math.round(ms)}`)
    .join(" ");

export interface HlsPrewarmResult {
  warmedKeys: string[];
  missedKeys: string[];
  elapsedMs: number;
}

export interface PrewarmLog {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

export interface PrewarmWithinBudgetOptions {
  prewarm: () => Promise<HlsPrewarmResult>;
  budgetMs: number;
  isOfflineSource: boolean;
  /** Fields every prewarm line carries (session id, resume offset). */
  logFields: Record<string, unknown>;
  log: PrewarmLog;
  startedAtMs: number;
  now?: () => number;
}

/**
 * The HLS prewarm of a launch, capped at `budgetMs`: past it the launch goes on and mpv fetches the cold chunks
 * itself (@bugfix mpv-window-hide-delay-uncapped-prewarm). `sourceUnreachable` is true only when the prewarm
 * answered having warmed nothing and missed something (the tunnel delivered nothing), never on a timeout nor for an
 * offline source (@bugfix offline-playback-silent-bounce-when-unreachable).
 *
 * A prewarm past its budget is the designed slow-link path, not a fault, so it logs at info: a warning opens a
 * Bugsink issue and an alert (REL-LOG-06, REL-LOG-12). A prewarm that throws is still a warning.
 */
export const prewarmWithinBudget = async ({
  prewarm,
  budgetMs,
  isOfflineSource,
  logFields,
  log,
  startedAtMs,
  now = Date.now,
}: PrewarmWithinBudgetOptions): Promise<{ sourceUnreachable: boolean }> => {
  const budget = Promise.withResolvers<null>();
  const timer = setTimeout(() => budget.resolve(null), budgetMs);
  try {
    const result = await Promise.race([prewarm(), budget.promise]);
    if (result === null) {
      log.info(
        { ...logFields, budgetMs, elapsedMs: now() - startedAtMs },
        "loadStream: hls prewarm exceeded budget — proceeding (mpv fetches the cold chunks itself)",
      );
      return { sourceUnreachable: false };
    }
    log.info(
      { ...logFields, warmed: result.warmedKeys.length, missed: result.missedKeys.length, elapsedMs: result.elapsedMs },
      "loadStream: hls prewarm complete",
    );
    return {
      sourceUnreachable: !isOfflineSource && result.warmedKeys.length === 0 && result.missedKeys.length > 0,
    };
  } catch (error) {
    log.warn(
      { ...logFields, elapsedMs: now() - startedAtMs, error: error instanceof Error ? error.message : String(error) },
      "loadStream: hls prewarm failed (proceeding with cold launch)",
    );
    return { sourceUnreachable: false };
  } finally {
    clearTimeout(timer);
  }
};