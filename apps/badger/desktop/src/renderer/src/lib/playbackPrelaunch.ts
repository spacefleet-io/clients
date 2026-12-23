/**
 * The two loads a fresh mpv launch waits on before it spawns mpv: the metadata payload (subtitle caching, up to its
 * own budget) and the backdrop still (up to its own timeout). Neither needs the other's answer, so they start together
 * and the launch waits for the slower one instead of their sum (#928). The HLS prewarm starts just before them and
 * holds nothing: see `watchPrewarm`.
 *
 * Each load keeps its own budget and fallback; a load that rejects rejects the whole wait (the caller's launch
 * error path), the others still run to their own end. Timings are the ms from the start to each load's answer.
 */
export interface PrelaunchLoads<M, B> {
  metadata: () => Promise<M>;
  backdrop: () => Promise<B>;
}

export interface PrelaunchTimings {
  metadataMs: number;
  backdropMs: number;
  totalMs: number;
}

export interface PrelaunchResult<M, B> {
  metadata: M;
  backdrop: B;
  timings: PrelaunchTimings;
}

export const runPrelaunchLoads = async <M, B>(
  loads: PrelaunchLoads<M, B>,
  now: () => number = Date.now,
): Promise<PrelaunchResult<M, B>> => {
  const startedAt = now();
  const timed = async <T>(run: () => Promise<T>): Promise<[T, number]> => {
    const value = await run();
    return [value, now() - startedAt];
  };
  const [[metadata, metadataMs], [backdrop, backdropMs]] = await Promise.all([
    timed(loads.metadata),
    timed(loads.backdrop),
  ]);
  return {
    metadata,
    backdrop,
    timings: { metadataMs, backdropMs, totalMs: now() - startedAt },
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

export interface PrewarmWatchOptions {
  prewarm: () => Promise<HlsPrewarmResult>;
  /** Past this the prewarm is logged as slow. Nothing waits for it. */
  slowAfterMs: number;
  isOfflineSource: boolean;
  /** Fields every prewarm line carries (session id, resume offset). */
  logFields: Record<string, unknown>;
  log: PrewarmLog;
  now?: () => number;
}

export interface PrewarmWatch {
  /** Resolves when the source turns out unreachable before the stream opened. Never rejects, may never settle. */
  unreachable: Promise<void>;
  /** True once `unreachable` has resolved. */
  isUnreachable: () => boolean;
  /** Waits up to `ms` for the prewarm's answer: true when it says the source is unreachable. */
  unreachableWithin: (ms: number) => Promise<boolean>;
  /** mpv opened the stream: a later answer no longer matters. */
  streamOpened: () => void;
}

/**
 * Starts the HLS prewarm of a launch and watches its answer without holding the launch: mpv opens while the first
 * pieces download, and its reads join the fetches already under way (PLAY-ABR-05).
 *
 * The source is unreachable only when the prewarm answered having warmed nothing and missed something (the tunnel
 * delivered nothing), never because it is slow nor for an offline source
 * (@bugfix offline-playback-silent-bounce-when-unreachable).
 *
 * A slow prewarm is the ordinary slow-link path, not a fault, so it logs at info: a warning opens a Bugsink issue and
 * an alert (REL-LOG-06, REL-LOG-12). A prewarm that throws is still a warning.
 */
export const watchPrewarm = ({
  prewarm,
  slowAfterMs,
  isOfflineSource,
  logFields,
  log,
  now = Date.now,
}: PrewarmWatchOptions): PrewarmWatch => {
  const startedAtMs = now();
  const verdict = Promise.withResolvers<void>();
  let opened = false;
  let unreachable = false;
  const slowTimer = setTimeout(() => {
    log.info(
      { ...logFields, slowAfterMs, elapsedMs: now() - startedAtMs },
      "loadStream: hls prewarm still running (mpv waits for the same pieces)",
    );
  }, slowAfterMs);
  const answered = (async () => {
    try {
      const result = await prewarm();
      const nothingArrived = !isOfflineSource && result.warmedKeys.length === 0 && result.missedKeys.length > 0;
      log.info(
        {
          ...logFields,
          warmed: result.warmedKeys.length,
          missed: result.missedKeys.length,
          elapsedMs: result.elapsedMs,
          nothingArrived,
          streamAlreadyOpen: opened,
        },
        "loadStream: hls prewarm complete",
      );
      if (nothingArrived && !opened) {
        unreachable = true;
        verdict.resolve();
      }
    } catch (error) {
      log.warn(
        { ...logFields, elapsedMs: now() - startedAtMs, error: error instanceof Error ? error.message : String(error) },
        "loadStream: hls prewarm failed (mpv fetches the pieces itself)",
      );
    } finally {
      clearTimeout(slowTimer);
    }
  })();
  return {
    unreachable: verdict.promise,
    isUnreachable: () => unreachable,
    unreachableWithin: async (ms) => {
      const budget = Promise.withResolvers<void>();
      const timer = setTimeout(budget.resolve, ms);
      await Promise.race([answered, budget.promise]);
      clearTimeout(timer);
      return unreachable;
    },
    streamOpened: () => {
      opened = true;
    },
  };
};
