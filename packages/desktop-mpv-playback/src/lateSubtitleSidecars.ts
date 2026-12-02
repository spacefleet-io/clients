/**
 * Launch-time subtitle sidecars for the desktop's external mpv (PLAY-TRACK-07 interim).
 *
 * mpv reads an external subtitle file up to the playing moment before it shows the next frame, so a sidecar handed
 * to it as a raw proxy URL holds the picture while the file downloads (a 30 MB PGS track, resumed late in the film,
 * froze the bundled mpv ~2 s and dropped 50 frames in a probe). The main process caches each sidecar on disk; from
 * there `sub-add` takes milliseconds. So launch never waits on a download: sidecars already on disk go in the launch
 * payload, the others are fetched in the background and handed to mpv (through sf.lua) once each is on disk. A
 * sidecar whose fetch fails is logged and left out; mpv never gets a raw proxy URL from this path.
 */

export type SubtitleSidecar = {
  url: string;
  title?: string | null;
  lang?: string | null;
  format?: string | null;
  selected?: boolean;
};

/**
 * The main-process disk cache (`sf-mpv-cache-subtitles`). Answers one entry per input, in order; an entry's `url` is
 * the cached file path, or "" when the file is not on disk (with `cachedOnly`, nothing is fetched).
 */
export type SubtitleSidecarCache = (
  entries: SubtitleSidecar[],
  options: { cachedOnly: boolean },
) => Promise<ReadonlyArray<{ url: string } | null | undefined>>;

type SidecarLog = {
  info: (fields: Record<string, unknown>, message: string) => void;
  warn: (fields: Record<string, unknown>, message: string) => void;
};

/** `/playback/object/<key>`: the part of a proxy URL that survives a runtime restart (its port changes). */
const sidecarKey = (url: string): string => {
  const index = url.indexOf("/playback/object/");
  return index >= 0 ? url.slice(index) : url;
};

/** Splits the launch sidecars into those already on disk (cached path) and those still to fetch (raw URL). */
export const splitLaunchSidecars = async (
  entries: SubtitleSidecar[],
  cache: SubtitleSidecarCache,
): Promise<{ ready: SubtitleSidecar[]; pending: SubtitleSidecar[] }> => {
  if (entries.length === 0) return { ready: [], pending: [] };
  const onDisk = await cache(entries, { cachedOnly: true });
  const ready: SubtitleSidecar[] = [];
  const pending: SubtitleSidecar[] = [];
  entries.forEach((entry, index) => {
    const path = onDisk[index]?.url;
    if (path) ready.push({ ...entry, url: path });
    else pending.push(entry);
  });
  return { ready, pending };
};

export type LateSubtitleSidecars = {
  /**
   * True while this fill is fetching the sidecar at `url` (raw proxy URL): nobody else should `sub-add` it. Released
   * once the sidecar is in mpv or its fetch failed, so a later pick goes through the normal path.
   */
  owns: (url: string) => boolean;
  /** Resolves once every pending sidecar has landed or failed. */
  settled: Promise<void>;
  /** Stops handing sidecars to mpv (a newer launch payload replaced this one). */
  cancel: () => void;
};

/**
 * Fetches each pending sidecar onto disk and re-sends the whole list (ready + landed so far) to mpv; sf.lua adds only
 * entries it does not have yet. mpv numbers tracks in the order they are added and the subtitle menu lists them in
 * that order, so a landed sidecar is handed over only once every pending sidecar before it has landed or failed: the
 * menu keeps the file's track order whichever download finishes first (PLAY-TRACK-12). A landed sidecar is selected
 * exactly when `stillSelected` says it is the user's current choice, so a pick made during the download is honoured
 * and never overridden.
 */
export const fillLateSidecars = (params: {
  ready: SubtitleSidecar[];
  pending: SubtitleSidecar[];
  cache: SubtitleSidecarCache;
  stillSelected: (entry: SubtitleSidecar) => boolean;
  isCurrent: () => boolean;
  send: (sidecars: SubtitleSidecar[]) => Promise<unknown>;
  log: SidecarLog;
}): LateSubtitleSidecars => {
  const { ready, pending, cache, stillSelected, isCurrent, send, log } = params;
  const owned = new Set(pending.map((entry) => sidecarKey(entry.url)));
  // Per pending index: the cached path once fetched, "" once it failed or was dropped, undefined while in flight.
  const paths: Array<string | undefined> = pending.map(() => undefined);
  const landed: SubtitleSidecar[] = [];
  let handedOver = 0;
  let cancelled = false;
  const startedAt = Date.now();
  // Hands over, in pending order, every sidecar whose predecessors have all landed or failed.
  const handOver = async () => {
    const batch: SubtitleSidecar[] = [];
    while (handedOver < pending.length && paths[handedOver] !== undefined) {
      const entry = pending[handedOver]!;
      const path = paths[handedOver]!;
      handedOver += 1;
      if (!path) continue;
      const elapsedMs = Date.now() - startedAt;
      if (cancelled || !isCurrent()) {
        owned.delete(sidecarKey(entry.url));
        log.info({ url: entry.url, elapsedMs, cancelled }, "sidecar.late_dropped (playback moved on)");
        continue;
      }
      const selected = stillSelected(entry);
      landed.push({ ...entry, url: path, selected });
      batch.push(entry);
      log.info({ url: entry.url, path, lang: entry.lang ?? null, selected, elapsedMs }, "sidecar.late_added");
    }
    if (batch.length === 0) return;
    try {
      await send([...ready, ...landed]);
    } finally {
      for (const entry of batch) owned.delete(sidecarKey(entry.url));
    }
  };
  const fillOne = async (entry: SubtitleSidecar, index: number) => {
    let path = "";
    try {
      path = (await cache([entry], { cachedOnly: false }))[0]?.url ?? "";
      if (!path) {
        log.warn({ url: entry.url, lang: entry.lang ?? null, selected: entry.selected ?? false, elapsedMs: Date.now() - startedAt }, "sidecar.late_failed");
      }
    } catch (error) {
      log.warn({ url: entry.url, error: error instanceof Error ? error.message : String(error) }, "sidecar.late_failed");
    }
    if (!path) owned.delete(sidecarKey(entry.url));
    paths[index] = path;
    await handOver();
  };
  log.info({ ready: ready.length, pending: pending.length }, "sidecar.launch_split");
  const settled = Promise.all(pending.map(fillOne)).then(() => undefined);
  return {
    owns: (url) => owned.has(sidecarKey(url)),
    settled,
    cancel: () => {
      cancelled = true;
    },
  };
};
