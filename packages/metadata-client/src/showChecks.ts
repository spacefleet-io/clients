// LIB-SHOW-01: looks for new episodes of the shows in the library, once a day per show still airing, in every client
// (Kodi has the same rules in `show_checks.py`). The rules, the pass and the record the devices share live here; each
// client brings its library, its lookup and its idea of "busy". Portable: no React, no DOM, no node:*.
import type { TitleDetails } from "@space/shared/api";
import type { EpisodeMoveSuggestion, ShowEpisodeNotListed, ShowEpisodeRefreshResult } from "@space/shared/libraryTypes";
import { MetadataRequestError, NoTicketError } from "./client";

/** A running show is checked once a day (Chris 2026-10-29: "once a day seems fine for a check"). */
export const SHOW_CHECK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Gap between two shows: one lookup at a time. */
export const SHOW_CHECK_REQUEST_GAP_MS = 2_000;
/** Consecutive network or service failures after which the pass stops until the next one. */
export const SHOW_CHECK_MAX_CONSECUTIVE_FAILURES = 3;
/** A show whose last attempt failed is tried again after this long. */
export const SHOW_CHECK_FAILURE_RETRY_MS = 24 * 60 * 60 * 1000;
/** Lets the library settle and the first screen render before the first pass looks anything up. */
export const SHOW_CHECK_START_DELAY_MS = 60_000;
/** A pass runs every hour while the app stays open, so a show is checked on its air day and never drifts a day. */
export const SHOW_CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** The synced library setting that says when each show was last checked, by any device. */
export const SHOW_CHECKS_SETTING_KEY = "show_checks_v1";
/** A shared check dated later than this is from a device whose clock is wrong: it must not silence the others. */
const SHARED_CLOCK_TOLERANCE_MS = 60 * 60 * 1000;

/** Statuses of a show that will not get new episodes. */
const FINISHED_STATUSES: Record<string, true> = { ended: true, canceled: true, cancelled: true };

/** An episode the metadata service did not list at a check (LIB-SHOW-02), with when it was first and last found missing. */
export type NotListedSighting = {
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  firstSeenAt: string;
  lastSeenAt: string;
  /** LIB-SHOW-04: set for an episode that has a file; the move the latest check suggests for it. */
  move?: EpisodeMoveSuggestion;
};

/** What this device knows of a show's checks. */
export type ShowCheckEntry = {
  /** Last successful check, or "" when none has succeeded yet. */
  refreshedAt: string;
  status: string | null;
  nextEpisodeAirDate: string | null;
  /** Set when the last attempt failed; cleared by the next success. */
  lastFailedAt?: string;
  /** LIB-SHOW-02/04: stored episodes the last successful check found missing. Desktop only. */
  notListed?: Record<string, NotListedSighting>;
  /** LIB-SHOW-02/04: episode ids the user chose to keep ("Keep", "No"); not offered again while they stay missing. */
  declined?: string[];
};

export type ShowCheckState = Record<string, ShowCheckEntry>;

/** What every device knows of a show's checks, inside the encrypted library. */
export type SharedShowCheck = {
  checkedAt: string;
  status: string | null;
  nextEpisodeAirDate: string | null;
  /** The answer no longer lists an episode we have: the desktop looks for itself, to ask about it (LIB-SHOW-02/04). */
  missing?: true;
  /** The metadata service has no page for the show. A network failure is the device's own business and never lands here. */
  failedAt?: string;
};

type SharedShowChecks = Record<string, SharedShowCheck>;

type CheckableShow = { id: string; type: string; catalogId?: number | null };

export type ShowCheckDeps<Media extends CheckableShow = CheckableShow> = {
  listMedia: () => readonly Media[] | Promise<readonly Media[]>;
  /** The title as the metadata service has it, in the account's language. */
  fetchDetails: (catalogId: number, show: Media) => Promise<TitleDetails>;
  /** Merges the lists into the complete stored title and publishes it; reads and writes with nothing in between. */
  refreshShowEpisodes: (mediaId: string, item: TitleDetails) => Promise<ShowEpisodeRefreshResult>;
  /**
   * Syncs, then says whether this copy may publish a whole title: it holds everything the server has, and the server
   * takes our changes. False when offline, signed out, unpaid or over the quota.
   */
  catchUp: () => Promise<boolean>;
  readShared: () => string | null | Promise<string | null>;
  writeShared: (value: string) => void | Promise<void>;
  /** This device's own record. The desktop keeps it across restarts, the others for as long as they run. */
  loadState: () => ShowCheckState;
  saveState: (state: ShowCheckState) => void;
  /** An import or playback is running, or the app is in the background: the pass leaves the rest for the next one. */
  isLibraryBusy: () => boolean | Promise<boolean>;
  /** Signed out, another profile, or the app closed: nothing more is read or written. */
  isCancelled: () => boolean;
  /** False while lookups are kept for what the user is waiting for. */
  canSpend?: () => boolean | Promise<boolean>;
  /** This client asks about episodes that are gone (LIB-SHOW-02/04), so it needs its own two sightings of them. */
  asksAboutMissing?: boolean;
  sleep: (ms: number) => Promise<void>;
  log: (message: string, details: Record<string, unknown>) => void;
  now?: () => number;
};

export type ShowCheckSummary = {
  candidates: number;
  due: number;
  refreshed: number;
  changed: number;
  addedEpisodes: number;
  failed: number;
  stoppedBecause: "done" | "busy" | "failures" | "cancelled" | "behind" | "tickets";
};

export const isFinishedShowStatus = (status: string | null | undefined) =>
  typeof status === "string" && FINISHED_STATUSES[status.trim().toLowerCase()] === true;

/**
 * True when a failure says the metadata service or the network is down, so the rest of the pass would fail too. A show
 * the service has no page for (a 404, or its `missing_metadata` answer) fails on its own and does not.
 */
export const isPassWideFailure = (err: unknown): boolean => {
  if (err instanceof MetadataRequestError) return err.status !== 404;
  if (err instanceof Error && err.message === "CATALOG_404") return false;
  return true;
};

/** Why a show is due now, or null when it is not. */
export const showCheckDueReason = (entry: ShowCheckEntry | undefined, nowMs: number): "never" | "stale" | "air-day" | null => {
  if (entry?.lastFailedAt) {
    const failedAtMs = Date.parse(entry.lastFailedAt);
    if (Number.isFinite(failedAtMs) && nowMs - failedAtMs < SHOW_CHECK_FAILURE_RETRY_MS) return null;
  }
  if (!entry || entry.refreshedAt === "") return "never";
  if (isFinishedShowStatus(entry.status)) return null;
  const refreshedAtMs = Date.parse(entry.refreshedAt);
  if (!Number.isFinite(refreshedAtMs) || nowMs - refreshedAtMs >= SHOW_CHECK_MAX_AGE_MS) return "stale";
  // The announced air day has come and the show was last checked before it: check once on that day.
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const checkedOn = entry.refreshedAt.slice(0, 10);
  if (entry.nextEpisodeAirDate && entry.nextEpisodeAirDate <= today && checkedOn < entry.nextEpisodeAirDate) return "air-day";
  return null;
};

const text = (value: unknown) => (typeof value === "string" ? value : null);
const lastAttempt = (check: SharedShowCheck) => Math.max(Date.parse(check.checkedAt) || 0, Date.parse(check.failedAt ?? "") || 0);

/** The shared record. Anything unreadable, or dated in the future, counts as never checked. */
export const parseSharedShowChecks = (raw: string | null, nowMs: number): SharedShowChecks => {
  if (!raw) return {};
  try {
    const { v, shows } = JSON.parse(raw) as { v?: unknown; shows?: unknown };
    if (v !== 1 || !shows || typeof shows !== "object") return {};
    const checks: SharedShowChecks = {};
    for (const [mediaId, value] of Object.entries(shows as Record<string, Partial<SharedShowCheck> | null>)) {
      if (!value || typeof value.checkedAt !== "string") continue;
      const check: SharedShowCheck = {
        checkedAt: value.checkedAt,
        status: text(value.status),
        nextEpisodeAirDate: text(value.nextEpisodeAirDate),
        ...(value.missing === true ? { missing: true as const } : {}),
        ...(typeof value.failedAt === "string" ? { failedAt: value.failedAt } : {}),
      };
      if (lastAttempt(check) <= nowMs + SHARED_CLOCK_TOLERANCE_MS) checks[mediaId] = check;
    }
    return checks;
  } catch {
    return {};
  }
};

/** What the due rules read for a show: the latest check of any device, or only our own where we need our own sightings. */
const knownCheck = (
  own: ShowCheckEntry | undefined,
  shared: SharedShowCheck | undefined,
  asksAboutMissing: boolean
): ShowCheckEntry | undefined => {
  if (!shared || (asksAboutMissing && (shared.missing || own?.notListed))) return own;
  const latest: ShowCheckEntry =
    own && own.refreshedAt >= shared.checkedAt
      ? { refreshedAt: own.refreshedAt, status: own.status, nextEpisodeAirDate: own.nextEpisodeAirDate }
      : { refreshedAt: shared.checkedAt, status: shared.status, nextEpisodeAirDate: shared.nextEpisodeAirDate };
  const lastFailedAt = [own?.lastFailedAt ?? "", shared.failedAt ?? ""].sort()[1]!;
  return lastFailedAt > latest.refreshedAt ? { ...latest, lastFailedAt } : latest;
};

/**
 * The sightings after a successful check: an episode still missing keeps its first sighting, one the service lists
 * again is forgotten (a later sighting starts over), and a "keep" only lasts while the episode stays missing.
 */
const trackNotListed = (
  previous: ShowCheckEntry | undefined,
  notListed: readonly ShowEpisodeNotListed[],
  seenAt: string
): Pick<ShowCheckEntry, "notListed" | "declined"> => {
  if (notListed.length === 0) return {};
  const sightings: Record<string, NotListedSighting> = {};
  for (const episode of notListed) {
    sightings[episode.id] = {
      seasonNumber: episode.seasonNumber,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      firstSeenAt: previous?.notListed?.[episode.id]?.firstSeenAt ?? seenAt,
      lastSeenAt: seenAt,
      ...(episode.move ? { move: episode.move } : {}),
    };
  }
  const declined = (previous?.declined ?? []).filter((id) => id in sightings);
  return { notListed: sightings, ...(declined.length > 0 ? { declined } : {}) };
};

export const runShowCheckPass = async <Media extends CheckableShow>(deps: ShowCheckDeps<Media>): Promise<ShowCheckSummary> => {
  const now = deps.now ?? Date.now;
  const asksAboutMissing = deps.asksAboutMissing === true;
  const listShows = async () => (await deps.listMedia()).filter((row) => row.type === "tv" && Number(row.catalogId) > 0);

  const listDue = async () => {
    const shows = await listShows();
    const state = deps.loadState();
    const shared = parseSharedShowChecks(await deps.readShared(), now());
    const checks = shows.map((row) => {
      const check = knownCheck(state[row.id], shared[row.id], asksAboutMissing);
      return { row, reason: showCheckDueReason(check, now()), failed: Boolean(check?.lastFailedAt) };
    });
    // Never-checked and stale shows first; a show whose last attempt failed goes last.
    const due = checks.filter((check) => check.reason !== null).sort((a, b) => Number(a.failed) - Number(b.failed));
    return { shows, due };
  };

  let { shows, due } = await listDue();
  const summary: ShowCheckSummary = {
    candidates: shows.length,
    due: due.length,
    refreshed: 0,
    changed: 0,
    addedEpisodes: 0,
    failed: 0,
    stoppedBecause: "done",
  };
  /** Offline is no failure of the show being checked: the pass stops and nothing is recorded. */
  const catchUp = async () => {
    try {
      return await deps.catchUp();
    } catch (error) {
      deps.log("[show-refresh] sync failed", { error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  };
  /** Why the pass must stop here, or null to go on. */
  const mustStop = async (): Promise<ShowCheckSummary["stoppedBecause"] | null> => {
    if (deps.isCancelled()) return "cancelled";
    if (await deps.isLibraryBusy()) return "busy";
    return deps.isCancelled() ? "cancelled" : null;
  };

  // Another device may have checked since we last synced: ask the server before spending a lookup, and only then.
  if (due.length > 0) {
    let stop = await mustStop();
    if (!stop && !(await catchUp())) stop = deps.isCancelled() ? "cancelled" : "behind";
    if (stop) {
      summary.stoppedBecause = stop;
      deps.log("[show-refresh] pass put off", { ...summary });
      return summary;
    }
    ({ shows, due } = await listDue());
    summary.candidates = shows.length;
    summary.due = due.length;
  }
  deps.log("[show-refresh] pass start", { candidates: shows.length, due: due.length });

  const known = new Set(shows.map((row) => row.id));
  // The desktop's dialog (LIB-SHOW-02) saves the user's answers to the same store while a pass runs, so every write
  // re-reads what is stored and replaces only this show's entry, built from the stored one. Shows that left the
  // library are forgotten on the way.
  const writeEntry = (mediaId: string, build: (stored: ShowCheckEntry | undefined) => ShowCheckEntry) => {
    const fresh = Object.fromEntries(Object.entries(deps.loadState()).filter(([id]) => known.has(id)));
    fresh[mediaId] = build(fresh[mediaId]);
    deps.saveState(fresh);
  };

  /** What this pass learned, for the other devices. */
  const learned: SharedShowChecks = {};
  let consecutiveFailures = 0;
  for (const [index, { row, reason }] of due.entries()) {
    let stop = await mustStop();
    if (!stop && deps.canSpend && !(await deps.canSpend())) stop = "tickets";
    if (stop) {
      if (stop === "busy") deps.log("[show-refresh] library busy, standing down", { remaining: due.length - index });
      summary.stoppedBecause = stop;
      break;
    }
    const catalogId = Number(row.catalogId);
    try {
      const details = await deps.fetchDetails(catalogId, row);
      // The whole title is published, so an old copy would put back what another device changed meanwhile.
      if (!deps.isCancelled() && !(await catchUp())) stop = "behind";
      stop = (await mustStop()) ?? stop;
      if (stop) {
        summary.stoppedBecause = stop;
        break;
      }
      const result = await deps.refreshShowEpisodes(row.id, details);
      const refreshedAt = new Date(now()).toISOString();
      const facts = { status: details.status ?? null, nextEpisodeAirDate: details.nextEpisodeAirDate ?? null };
      writeEntry(row.id, (previous) => ({
        refreshedAt,
        ...facts,
        ...(asksAboutMissing ? trackNotListed(previous, result.notListed, refreshedAt) : {}),
      }));
      learned[row.id] = { checkedAt: refreshedAt, ...facts, ...(result.notListed.length > 0 ? { missing: true as const } : {}) };
      summary.refreshed += 1;
      if (result.changed) summary.changed += 1;
      summary.addedEpisodes += result.addedEpisodes;
      consecutiveFailures = 0;
      deps.log("library.showRefresh", { mediaId: row.id, catalogId, reason, source: "background", ...facts, ...result });
    } catch (err) {
      if (deps.isCancelled()) {
        summary.stoppedBecause = "cancelled";
        break;
      }
      if (err instanceof NoTicketError) {
        summary.stoppedBecause = "tickets";
        break;
      }
      summary.failed += 1;
      const passWide = isPassWideFailure(err);
      consecutiveFailures = passWide ? consecutiveFailures + 1 : 0;
      const lastFailedAt = new Date(now()).toISOString();
      writeEntry(row.id, (previous) => ({ refreshedAt: "", status: null, nextEpisodeAirDate: null, ...previous, lastFailedAt }));
      if (!passWide) learned[row.id] = { checkedAt: "", status: null, nextEpisodeAirDate: null, failedAt: lastFailedAt };
      deps.log("[show-refresh] show failed", {
        mediaId: row.id,
        catalogId,
        passWide,
        retryInMs: SHOW_CHECK_FAILURE_RETRY_MS,
        error: err instanceof Error ? err.message : String(err),
      });
      if (consecutiveFailures >= SHOW_CHECK_MAX_CONSECUTIVE_FAILURES) {
        summary.stoppedBecause = "failures";
        break;
      }
    }
    if (index < due.length - 1) await deps.sleep(SHOW_CHECK_REQUEST_GAP_MS);
  }

  // One write per pass, over what the other devices recorded meanwhile. A pass that ended early shares what it did.
  if (Object.keys(learned).length > 0 && !deps.isCancelled()) {
    const caughtUp = await catchUp();
    if (caughtUp && !deps.isCancelled()) {
      const stillThere = new Set((await listShows()).map((row) => row.id));
      const checks = parseSharedShowChecks(await deps.readShared(), now());
      for (const [mediaId, check] of Object.entries(learned)) {
        const stored = checks[mediaId];
        if (stored && lastAttempt(stored) > lastAttempt(check)) continue;
        // A failed attempt says nothing about the episodes: what the last good one found stays.
        checks[mediaId] = check.checkedAt === "" && stored ? { ...stored, failedAt: check.failedAt } : check;
      }
      const kept = Object.fromEntries(Object.entries(checks).filter(([mediaId]) => stillThere.has(mediaId)));
      if (!deps.isCancelled()) await deps.writeShared(JSON.stringify({ v: 1, shows: kept }));
      deps.log("[show-refresh] checks shared", { checked: Object.keys(learned).length, shows: Object.keys(kept).length });
    } else {
      deps.log("[show-refresh] checks not shared: library not caught up", { checked: Object.keys(learned).length });
    }
  }
  deps.log("[show-refresh] pass done", { ...summary });
  return summary;
};

export type ShowChecks = {
  /** Runs a pass now, or once more after the running one. Before the first pass is due, that one does the work. */
  request: () => void;
  /** Settles when no pass is running. */
  idle: () => Promise<void>;
  stop: () => void;
};

/**
 * Runs passes for as long as a library is open: one a minute after it opened, then one an hour, one at a time. A pass
 * looks up only the shows that are due, so most do nothing.
 */
export const startShowChecks = <Media extends CheckableShow>(
  deps: Omit<ShowCheckDeps<Media>, "loadState" | "saveState" | "sleep"> &
    Partial<Pick<ShowCheckDeps<Media>, "loadState" | "saveState" | "sleep">> & { startDelayMs?: number }
): ShowChecks => {
  let own: ShowCheckState = {};
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  const isCancelled = () => stopped || deps.isCancelled();
  const pass: ShowCheckDeps<Media> = {
    loadState: () => own,
    saveState: (state) => {
      own = state;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...deps,
    isCancelled,
  };
  const run = async () => {
    do {
      again = false;
      await runShowCheckPass(pass).catch((error: unknown) => {
        deps.log("[show-refresh] pass failed", { error: error instanceof Error ? error.message : String(error) });
      });
    } while (again && !isCancelled());
  };
  let hourly: ReturnType<typeof setInterval> | null = null;
  const request = () => {
    if (isCancelled() || !hourly) return;
    if (running) {
      again = true;
      return;
    }
    running = run().finally(() => {
      running = null;
    });
  };
  const first = setTimeout(() => {
    hourly = setInterval(request, SHOW_CHECK_INTERVAL_MS);
    request();
  }, deps.startDelayMs ?? SHOW_CHECK_START_DELAY_MS);
  return {
    request,
    idle: async () => {
      while (running) await running;
    },
    stop: () => {
      stopped = true;
      clearTimeout(first);
      if (hourly) clearInterval(hourly);
    },
  };
};
