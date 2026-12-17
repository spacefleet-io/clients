import {
  buildSubtitleEntries,
  fillSubtitleFetchCopy,
  subtitleFetchCopy,
  subtitleFetchLabels,
  subtitleTitleMatchLabel,
  UnreadableSubtitleFileError,
  type FetchedSubtitleTrack,
  type StoredSubtitleFile,
  type SubtitleFetchCandidate,
  type SubtitleFetchEntry,
  type SubtitleFetchRequest,
  type SubtitleFetchTarget,
  type SubtitleTitleMatch,
} from "@space/shared/subtitleFetch";
import {
  subtitleEntryNextVersion,
  subtitleFetchEntryAction,
  subtitleFetchEntryLabel,
  subtitleFetchEntryNote,
  subtitleReplaceConfirmCopy,
  subtitleReplaceLine,
} from "@space/shared/subtitleFetchFlow";
import { LUA_OUTBOUND_CHANNELS, type SubtitleFetchView } from "@space/mpv-protocol";

/**
 * "Get more subtitles…" in the mpv player (PLAY-SUBGET-02): the shared "Get subtitles" flow drawn by sf-select.lua
 * over the paused video. The app does the search, download and storage; mpv only shows what this sends on
 * `sf-subtitle-fetch-json` and answers on `sf-subtitle-fetch` (`open`, `pick <key>`, `title <text>`, `cancel`).
 *
 * A language whose subtitle was fetched is listed as "♻ French · Try another version" (PLAY-SUBGET-18): picking it
 * shows the "Replace your French subtitle?" panel, answered `replace` ("Replace it") or `keep` ("Keep the current
 * one", Escape: back to the list). Replaced, the subtitle keeps its name and is switched on like an added one. With no
 * other version left the line says so right away; that line and a failed replacement go back to the list on Escape.
 *
 * A media with no catalog id starts with the title field (PLAY-SUBGET-24): the typed title is looked up, the user picks
 * the film or show, then its catalog id is searched (never the file name, PLAY-SUBGET-14); the media's identification is
 * not changed. The menu's "Add a subtitle file…" row (PLAY-SUBGET-23) answers `add-file`: the OS file picker, then
 * the file is stored like a fetched subtitle and switched on.
 */

export type MpvSubtitleFetchMessage =
  | { action: "open" }
  | { action: "add-file" }
  | { action: "replace" }
  | { action: "keep" }
  | { action: "pick"; key: string }
  | { action: "title"; text: string }
  | { action: "cancel" };

/** The player's answer on `sf-subtitle-fetch`, or null for any other script message. */
export const parseSubtitleFetchMessage = (msg: unknown): MpvSubtitleFetchMessage | null => {
  if (!msg || typeof msg !== "object") return null;
  const { type, name, args } = msg as { type?: unknown; name?: unknown; args?: unknown };
  if (type !== "script_message" || name !== LUA_OUTBOUND_CHANNELS.SUBTITLE_FETCH || !Array.isArray(args)) return null;
  const [action, key] = args;
  if (action === "open" || action === "add-file" || action === "replace" || action === "keep" || action === "cancel") return { action };
  if (action === "pick" && typeof key === "string" && key.length > 0) return { action, key };
  // An emptied field still answers: the field shows again.
  if (action === "title") return { action, text: typeof key === "string" ? key : "" };
  return null;
};

// A title match's list key is `title:<catalogId>` (language keys never start with it).
const OTHER_TITLE_KEY = "other-title";

export type MpvSubtitleFetchDeps = {
  uiLanguage: string;
  /** The film or episode playing; null when it has no catalog id (searched by title, or nothing to search). */
  target: SubtitleFetchTarget | null;
  search: (request: SubtitleFetchRequest) => Promise<{ reachable: boolean; subtitles: SubtitleFetchCandidate[] }>;
  /**
   * No catalog id but a title search can stand in (PLAY-SUBGET-24, `subtitleFetchNeedsTitle`): the title the app shows,
   * and the metadata service's title lookup. Absent with no `target`: the unavailable message.
   */
  findTitle?: { query: string; find: (query: string) => Promise<SubtitleTitleMatch[]> };
  /** The search target for the film or show picked by title (`subtitleFetchTarget(media, episodeId, match.catalogId)`). */
  targetFor?: (match: SubtitleTitleMatch) => SubtitleFetchTarget | null;
  /**
   * "Add a subtitle file…" (PLAY-SUBGET-23): the OS file picker (null when cancelled), and `storeSubtitleFile` bound
   * to this media (throws `UnreadableSubtitleFileError` before storing anything). Absent: `add-file` does nothing.
   */
  addFile?: {
    pick: () => Promise<{ name: string; content: string } | null>;
    store: (file: { name: string; content: string }) => Promise<StoredSubtitleFile>;
  };
  /** Stored and the "added" panel shown: the player switches the added file on and resumes. */
  onFileAdded?: (stored: StoredSubtitleFile) => void;
  /** Stops before adding anything once `signal` aborts (Escape while downloading or saving). */
  store: (entry: SubtitleFetchEntry, report: (stage: "downloading" | "saving") => void, signal: AbortSignal) => Promise<void>;
  show: (view: SubtitleFetchView) => void;
  /** Stored and the "added" panel shown: the player selects the new track and resumes. */
  onAdded: (entry: SubtitleFetchEntry) => void;
  /** Left without adding anything (Escape on the list, a message or the download): the player resumes. */
  onCancelled: () => void;
  /**
   * "Replace it" (PLAY-SUBGET-18, -07): `file` downloaded and stored in place of the fetched `track`, keeping its
   * name (`replaceFetchedSubtitle`); stops before changing anything once `signal` aborts.
   */
  replace: (
    track: FetchedSubtitleTrack,
    file: SubtitleFetchCandidate,
    report: (stage: "downloading" | "saving") => void,
    signal: AbortSignal
  ) => Promise<void>;
  /**
   * Replaced and the panel shown: the player switches the subtitle on (`entry.trackName`, the name it kept; the old
   * file is `entry.replaces`) and resumes, like after an add.
   */
  onReplaced: (entry: SubtitleFetchEntry) => void;
  /** How long the "added" panel stays before playback resumes. */
  addedHoldMs?: number;
  wait?: (ms: number) => Promise<void>;
};

export type MpvSubtitleFetch = {
  handle: (message: MpvSubtitleFetchMessage) => void;
  /** Playback ended or the file changed: drop whatever runs, without resuming. */
  dispose: () => void;
};

// title: the title field; finding: looking the title up; titles: the matches; other-title: nothing found for the
// picked title, "Search another title" offered; confirm: "Replace your French subtitle?"; replace-line: no other
// version left, or the replacement failed (Escape goes back to the list).
type Step =
  | "idle"
  | "title"
  | "finding"
  | "titles"
  | "looking"
  | "list"
  | "other-title"
  | "message"
  | "busy"
  | "added"
  | "confirm"
  | "replace-line";

export const createMpvSubtitleFetch = (deps: MpvSubtitleFetchDeps): MpvSubtitleFetch => {
  const copy = subtitleFetchCopy(deps.uiLanguage);
  const wait =
    deps.wait ??
    ((ms: number) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, ms);
      return promise;
    });
  let step: Step = "idle";
  let entries: SubtitleFetchEntry[] = [];
  // Bumped by every open / cancel / dispose: a search or store answering late for an earlier run is dropped.
  let run = 0;
  let storing: AbortController | null = null;
  let finishAdded: (() => void) | null = null;
  let matches: SubtitleTitleMatch[] = [];
  // The fetched subtitle's entry the confirmation asks about.
  let confirming: SubtitleFetchEntry | null = null;
  let lastQuery = deps.findTitle?.query ?? "";

  const message = (text: string) => {
    step = "message";
    deps.show({ panel: text, dismissable: true });
  };

  const open = async () => {
    const mine = ++run;
    entries = [];
    if (deps.target) return searchFor(deps.target, mine, false);
    if (deps.findTitle) return askTitle(deps.findTitle.query, copy.titlePrompt);
    message(copy.unavailable);
  };

  const askTitle = (query: string, prompt: string) => {
    step = "title";
    deps.show({ title: { prompt, field: copy.titleField, query } });
  };

  const findTitle = async (text: string) => {
    const finder = deps.findTitle;
    if (step !== "title" || !finder) return;
    const query = text.trim();
    if (!query) return askTitle("", copy.titlePrompt);
    const mine = ++run;
    lastQuery = query;
    step = "finding";
    deps.show({ panel: fillSubtitleFetchCopy(copy.findingTitle, { title: query }), dismissable: true });
    try {
      const found = await finder.find(query);
      if (mine !== run) return;
      matches = found;
    } catch {
      if (mine === run) message(copy.unavailable);
      return;
    }
    if (matches.length === 0) return askTitle(query, fillSubtitleFetchCopy(copy.noTitle, { title: query }));
    showTitles();
  };

  const showTitles = () => {
    step = "titles";
    deps.show({
      list: { prompt: copy.titlePrompt, items: matches.map((match) => ({ key: `title:${match.catalogId}`, label: subtitleTitleMatchLabel(match) })) },
    });
  };

  // The match is used for this search only: the media's identification is not changed (PLAY-SUBGET-24).
  const pickTitle = (key: string) => {
    const match = matches.find((item) => `title:${item.catalogId}` === key);
    if (!match) return;
    const target = deps.targetFor?.(match) ?? null;
    if (!target) return message(copy.unavailable);
    void searchFor(target, ++run, true);
  };

  const searchFor = async (target: SubtitleFetchTarget, mine: number, byTitle: boolean) => {
    step = "looking";
    deps.show({ panel: copy.looking, dismissable: true });
    try {
      const result = await deps.search(target.request);
      if (mine !== run) return;
      entries = buildSubtitleEntries({
        candidates: result.subtitles,
        libraryFileName: target.libraryFileName,
        libraryFrameRate: target.libraryFrameRate,
        existingTracks: target.existingTracks,
        uiLanguage: deps.uiLanguage,
        labels: subtitleFetchLabels(copy),
      });
      if (entries.length > 0) return showList();
      if (!result.reachable) return message(copy.unavailable);
      if (!byTitle) return message(copy.none);
      // Nothing for the picked film or show: offer another title (PLAY-SUBGET-24).
      step = "other-title";
      deps.show({ list: { prompt: copy.none, items: [{ key: OTHER_TITLE_KEY, label: copy.otherTitle }] } });
    } catch {
      if (mine === run) message(copy.unavailable);
    }
  };

  const showList = () => {
    step = "list";
    deps.show({
      list: {
        prompt: copy.pick,
        items: entries.map((entry) => {
          // mpv's list cannot grey a row: a subtitle the copy came with carries its note instead (PLAY-SUBGET-18).
          const label = subtitleFetchEntryLabel(copy, entry);
          const note = subtitleFetchEntryNote(copy, entry);
          return { key: entry.key, label: note ? `${label} · ${note}` : label };
        }),
      },
    });
  };

  const pick = async (key: string) => {
    if (step === "titles") return pickTitle(key);
    if (step === "other-title") return key === OTHER_TITLE_KEY ? askTitle(lastQuery, copy.titlePrompt) : undefined;
    const entry = step === "list" ? entries.find((item) => item.key === key) : undefined;
    if (!entry) return;
    const action = subtitleFetchEntryAction(entry);
    // A subtitle the copy came with stays listed, marked, and is never downloaded again (PLAY-SUBGET-18, -24): mpv
    // closed the list on the pick, so it shows again.
    if (action === null) return showList();
    // A fetched one asks first; with no other version left, the line says so right away (PLAY-SUBGET-18).
    if (action === "replace") {
      if (!subtitleEntryNextVersion(entry, deps.uiLanguage)) return replaceLine("none-left", entry);
      step = "confirm";
      confirming = entry;
      deps.show({ confirm: subtitleReplaceConfirmCopy(copy, entry) });
      return;
    }
    const mine = run;
    step = "busy";
    const controller = new AbortController();
    storing = controller;
    deps.show({ panel: fillSubtitleFetchCopy(copy.getting, { language: entry.name }), dismissable: true });
    try {
      await deps.store(
        entry,
        (stage) => {
          if (mine === run) deps.show({ panel: stage === "downloading" ? copy.downloading : copy.saving, dismissable: true });
        },
        controller.signal
      );
    } catch {
      if (mine === run) message(fillSubtitleFetchCopy(copy.failed, { name: entry.name }));
      return;
    } finally {
      if (storing === controller) storing = null;
    }
    if (mine !== run) return;
    deps.show({ panel: fillSubtitleFetchCopy(copy.added, { name: entry.trackName }), dismissable: true });
    // Escape on the "added" panel only skips the wait: the subtitle is stored either way.
    if (await holdThenClose(mine)) deps.onAdded(entry);
  };

  // The "added" / "replaced" panel stays a moment (Escape skips the wait), then closes.
  const holdThenClose = async (mine: number) => {
    step = "added";
    const skip = Promise.withResolvers<void>();
    finishAdded = skip.resolve;
    await Promise.race([wait(deps.addedHoldMs ?? 1500), skip.promise]);
    finishAdded = null;
    if (mine !== run) return false;
    step = "idle";
    deps.show({ close: true });
    return true;
  };

  // No other version left, or the replacement failed: the line stays until Escape, which goes back to the list.
  const replaceLine = (outcome: "none-left" | "replace-failed", entry: SubtitleFetchEntry) => {
    step = "replace-line";
    deps.show({ panel: subtitleReplaceLine(copy, outcome, entry), dismissable: true });
  };

  // "Keep the current one" (or Escape): nothing changed, back to the list.
  const keep = () => {
    if (step !== "confirm") return;
    confirming = null;
    showList();
  };

  // "Replace it": the next-best file of the entry's own list takes the fetched subtitle's place, under its name.
  const confirmReplace = async () => {
    const entry = confirming;
    if (step !== "confirm" || !entry) return;
    confirming = null;
    const track = entry.replaces;
    const file = subtitleEntryNextVersion(entry, deps.uiLanguage);
    if (!track || !file) return replaceLine("none-left", entry);
    const mine = run;
    step = "busy";
    const controller = new AbortController();
    storing = controller;
    deps.show({ panel: copy.downloading, dismissable: true });
    try {
      await deps.replace(
        track,
        file,
        (stage) => {
          if (mine === run) deps.show({ panel: stage === "downloading" ? copy.downloading : copy.saving, dismissable: true });
        },
        controller.signal
      );
    } catch {
      if (mine === run) replaceLine("replace-failed", entry);
      return;
    } finally {
      if (storing === controller) storing = null;
    }
    if (mine !== run) return;
    const replaced: SubtitleFetchEntry = { ...entry, trackName: track.label, best: file };
    deps.show({ panel: subtitleReplaceLine(copy, "replaced", replaced), dismissable: true });
    if (await holdThenClose(mine)) deps.onReplaced(replaced);
  };

  const addFile = async () => {
    const adding = deps.addFile;
    if (!adding) return;
    const mine = ++run;
    step = "busy";
    let file: { name: string; content: string } | null = null;
    try {
      file = await adding.pick();
    } catch {
      file = null;
    }
    if (mine !== run) return;
    // The picker cancelled: nothing changed, playback resumes.
    if (!file) {
      step = "idle";
      return deps.onCancelled();
    }
    // Storing cannot be stopped half-way: no Escape until it ends.
    deps.show({ panel: copy.addingFile, dismissable: false });
    let stored: StoredSubtitleFile;
    try {
      stored = await adding.store(file);
    } catch (error) {
      if (mine === run) message(error instanceof UnreadableSubtitleFileError ? copy.unreadableFile : copy.fileFailed);
      return;
    }
    if (mine !== run) return;
    deps.show({ panel: fillSubtitleFetchCopy(copy.added, { name: stored.label }), dismissable: true });
    if (await holdThenClose(mine)) deps.onFileAdded?.(stored);
  };

  const cancel = () => {
    if (step === "idle") return;
    if (step === "added") return finishAdded?.();
    if (step === "confirm") return keep();
    if (step === "replace-line") return showList();
    // Leaving while downloading or saving aborts the store: nothing is added (PLAY-SUBGET-02).
    storing?.abort();
    storing = null;
    run += 1;
    step = "idle";
    deps.show({ close: true });
    deps.onCancelled();
  };

  return {
    handle: (msg) => {
      if (msg.action === "open") void open();
      else if (msg.action === "add-file") void addFile();
      else if (msg.action === "replace") void confirmReplace();
      else if (msg.action === "keep") keep();
      else if (msg.action === "pick") void pick(msg.key);
      else if (msg.action === "title") void findTitle(msg.text);
      else cancel();
    },
    dispose: () => {
      storing?.abort();
      storing = null;
      confirming = null;
      run += 1;
      step = "idle";
    },
  };
};
