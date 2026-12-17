/**
 * The steps of "Get subtitles" (PLAY-SUBGET-01, -02, -05, -12, -18), one implementation for every Badger client
 * (REL-FAM-02): look first, then list only the languages that exist (nothing preselected), then say what is happening
 * while the picked subtitle is downloaded and stored, then say it was added. The web UI package draws it with DOM
 * elements (`SubtitleFetchFlow`, `@space/ui/badger/subtitle-fetch`), the phone with React Native views; both drive
 * these steps through `useSubtitleFetchFlow`, and the app injects the search and the storage.
 */
import type { SubtitleCredit } from "./api";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildSubtitleEntries,
  fillSubtitleFetchCopy,
  nextSubtitleVersion,
  subtitleFetchCopy,
  subtitleFetchLabels,
  type FetchedSubtitleTrack,
  type SubtitleTitleMatch,
  type SubtitleFetchCandidate,
  type SubtitleFetchCopy,
  type SubtitleFetchEntry,
  type SubtitleFetchExistingTrack,
} from "./subtitleFetch";

/** `credit`: the line the subtitle source's terms ask for at the pick list, as the metadata service sends it (PLAY-SUBGET-25). */
export type SubtitleFetchSearchResult = { reachable: boolean; subtitles: SubtitleFetchCandidate[]; credit?: SubtitleCredit | null };
export type SubtitleFetchStage = "downloading" | "saving";

export type SubtitleFetchFlowState =
  /**
   * The media has no catalog id (PLAY-SUBGET-24): the user names the film or show. `matches` is null while the title
   * lookup runs, [] when nothing was found for `query`; picking a match runs the subtitle search for it.
   */
  | { step: "title"; query: string; matches: SubtitleTitleMatch[] | null }
  | { step: "looking" }
  | { step: "list"; entries: SubtitleFetchEntry[] }
  | { step: "none" }
  | { step: "unavailable" }
  | { step: "progress"; entry: SubtitleFetchEntry; stage: "getting" | SubtitleFetchStage; entries: SubtitleFetchEntry[] }
  | { step: "added"; entry: SubtitleFetchEntry }
  | { step: "failed"; entry: SubtitleFetchEntry; entries: SubtitleFetchEntry[] }
  /** A fetched subtitle's entry was picked: "Replace your French subtitle?" before anything changes (PLAY-SUBGET-18). */
  | { step: "confirm-replace"; entry: SubtitleFetchEntry; entries: SubtitleFetchEntry[] }
  /** The fetched subtitle now holds the next-best file; `entry.trackName` is the name it kept (PLAY-SUBGET-07). */
  | { step: "replaced"; entry: SubtitleFetchEntry }
  /** No file is left after the one the subtitle holds: nothing changed, back on the list. */
  | { step: "none-left"; entry: SubtitleFetchEntry; entries: SubtitleFetchEntry[] }
  /** The replacement failed: the old subtitle is kept, back on the list. */
  | { step: "replace-failed"; entry: SubtitleFetchEntry; entries: SubtitleFetchEntry[] };

/** What a client draws: a flow step, or "offline" when the device has no connection (PLAY-SUBGET-12). */
export type SubtitleFetchFlowView = SubtitleFetchFlowState | { step: "offline" };

export type SubtitleFetchFlowInput = {
  uiLanguage: string;
  /** The library file's original name, for ranking (PLAY-SUBGET-14). Never sent anywhere. */
  libraryFileName?: string | null;
  /** The library file's video frame rate, for ranking (PLAY-SUBGET-14); null when unknown. Never sent anywhere. */
  libraryFrameRate?: number | null;
  /** The subtitles the movie or episode already has (PLAY-SUBGET-17, -18). */
  existingTracks: readonly SubtitleFetchExistingTrack[];
  /**
   * Every subtitle of this movie or episode, through the metadata service (PLAY-SUBGET-03). Rejects when unavailable.
   * `match` is the film or show the user picked by title when the media has no catalog id (`findTitle`).
   */
  search: (match?: SubtitleTitleMatch) => Promise<SubtitleFetchSearchResult>;
  /**
   * Set when the media has no catalog id (`subtitleFetchNeedsTitle`, PLAY-SUBGET-24): the flow starts by looking up
   * `query` (the title the app shows) with `find`, the metadata service's anonymous title lookup, and the user picks
   * the film or show (or types another title) before any subtitle search. Rejects when unavailable.
   */
  findTitle?: { query: string; find: (query: string) => Promise<SubtitleTitleMatch[]> };
  /**
   * Downloads `entry.best`, encrypts and stores it as `entry.trackName`, and remembers it (PLAY-SUBGET-19). `signal`
   * aborts when the flow is left mid-way (Back in the player, PLAY-SUBGET-02): nothing more is stored.
   */
  store: (entry: SubtitleFetchEntry, report: (stage: SubtitleFetchStage) => void, signal: AbortSignal) => Promise<void>;
  /**
   * Downloads `file` and stores it in place of `track`, keeping its name (`replaceFetchedSubtitle`, PLAY-SUBGET-07);
   * `signal` aborts like `store`'s.
   */
  replace: (
    track: FetchedSubtitleTrack,
    file: SubtitleFetchCandidate,
    report: (stage: SubtitleFetchStage) => void,
    signal: AbortSignal
  ) => Promise<void>;
};

/** The step a search result leads to: the list, "no subtitles", or the "working on it" message (PLAY-SUBGET-05, -12). */
export const subtitleFetchResultState = (
  result: SubtitleFetchSearchResult,
  input: Pick<SubtitleFetchFlowInput, "uiLanguage" | "libraryFileName" | "libraryFrameRate" | "existingTracks">
): SubtitleFetchFlowState => {
  const entries = buildSubtitleEntries({
    candidates: result.subtitles,
    libraryFileName: input.libraryFileName,
    libraryFrameRate: input.libraryFrameRate,
    existingTracks: input.existingTracks,
    uiLanguage: input.uiLanguage,
    labels: subtitleFetchLabels(subtitleFetchCopy(input.uiLanguage)),
  });
  if (entries.length > 0) return { step: "list", entries };
  return { step: result.reachable ? "none" : "unavailable" };
};

/**
 * What picking an entry does (PLAY-SUBGET-18, -24): "add" a language the copy lacks; "replace" a fetched subtitle with
 * another version, after a confirmation; null for a subtitle the copy came with, which is greyed and never replaced or
 * downloaded again (the stored one is picked in the player's subtitle menu).
 */
export const subtitleFetchEntryAction = (entry: SubtitleFetchEntry): "add" | "replace" | null =>
  entry.already === null ? "add" : entry.replaces ? "replace" : null;

/** An entry's row in the list: "French", or "♻ French · Try another version" for a fetched one (PLAY-SUBGET-18). */
export const subtitleFetchEntryLabel = (copy: SubtitleFetchCopy, entry: SubtitleFetchEntry) =>
  subtitleFetchEntryAction(entry) === "replace" ? fillSubtitleFetchCopy(copy.replaceEntry, { name: entry.name }) : entry.name;

/** The line under a greyed entry, "Already in your media library"; null for an entry that can be picked. */
export const subtitleFetchEntryNote = (copy: SubtitleFetchCopy, entry: SubtitleFetchEntry) =>
  subtitleFetchEntryAction(entry) === null ? copy.already : null;

/** The confirmation before a fetched subtitle is replaced (PLAY-SUBGET-18): title, explanation, and the two choices. */
export const subtitleReplaceConfirmCopy = (copy: SubtitleFetchCopy, entry: SubtitleFetchEntry) => ({
  title: fillSubtitleFetchCopy(copy.replaceTitle, { name: entry.name }),
  body: fillSubtitleFetchCopy(copy.replaceBody, { name: entry.name }),
  confirm: copy.replaceConfirm,
  keep: copy.replaceKeep,
});

/**
 * The file "Try another version" puts in place of the entry's fetched subtitle: the one after the file it holds in the
 * entry's ranked list (PLAY-SUBGET-06, -07); null when none is left or the entry replaces nothing.
 */
export const subtitleEntryNextVersion = (entry: SubtitleFetchEntry, uiLanguage: string): SubtitleFetchCandidate | null =>
  entry.replaces ? (nextSubtitleVersion([entry], entry.replaces, subtitleFetchLabels(subtitleFetchCopy(uiLanguage)))?.file ?? null) : null;

/** The line of a finished replacement (PLAY-SUBGET-07): "French replaced with another version", or why it did not. */
export const subtitleReplaceLine = (copy: SubtitleFetchCopy, step: "replaced" | "none-left" | "replace-failed", entry: SubtitleFetchEntry) =>
  fillSubtitleFetchCopy(step === "replaced" ? copy.replaced : step === "none-left" ? copy.noneLeft : copy.replaceFailed, {
    name: entry.replaces?.label ?? entry.trackName,
  });

/** The line of a progress step: "Getting French subtitles", "Downloading", "Saving to your media library". */
export const subtitleFetchProgressLine = (copy: SubtitleFetchCopy, entry: SubtitleFetchEntry, stage: "getting" | SubtitleFetchStage) =>
  stage === "getting"
    ? fillSubtitleFetchCopy(copy.getting, { language: entry.name })
    : stage === "downloading"
      ? copy.downloading
      : copy.saving;

export type SubtitleFetchFlowRunner = {
  /** Looks up every subtitle of the media; each search starts fresh (PLAY-SUBGET-05). */
  search: (match?: SubtitleTitleMatch) => Promise<void>;
  /** The media has no catalog id: looks `query` up (`findTitle`) and shows the matches to pick from. */
  findTitle: (query: string) => Promise<void>;
  /** Starts with the title lookup when the media needs one, else with the subtitle search. */
  start: () => Promise<void>;
  /**
   * Stores the picked entry, resolving true once it was added; a fetched subtitle's entry asks to confirm first
   * ("confirm-replace", resolves false), or says "none-left" right away when no other version is left.
   */
  pick: (entry: SubtitleFetchEntry, entries: SubtitleFetchEntry[]) => Promise<boolean>;
  /** "Replace it": puts the next-best file in place of the fetched subtitle; resolves true once it was replaced. */
  confirmReplace: () => Promise<boolean>;
  /** "Keep the current one", Escape or Back on the confirmation: back to the list, nothing changed. */
  cancelReplace: () => void;
  /** Leaves the flow: a running store is aborted and no later step is reported. */
  dispose: () => void;
};

/**
 * The flow's steps without React, so they can be tested and driven by any client. `read` gives the current inputs;
 * `onCredit` gets the credit each search answer carries, null when it carries none (PLAY-SUBGET-25).
 */
export const createSubtitleFetchFlow = (
  read: () => SubtitleFetchFlowInput,
  onState: (state: SubtitleFetchFlowState) => void,
  onCredit?: (credit: SubtitleCredit | null) => void
): SubtitleFetchFlowRunner => {
  let disposed = false;
  let pickAbort: AbortController | null = null;
  let current: SubtitleFetchFlowState = { step: "looking" };
  const set = (state: SubtitleFetchFlowState) => {
    if (disposed) return;
    current = state;
    onState(state);
  };
  const run = async (
    entry: SubtitleFetchEntry,
    entries: SubtitleFetchEntry[],
    work: (report: (stage: SubtitleFetchStage) => void, signal: AbortSignal) => Promise<void>,
    first: "getting" | SubtitleFetchStage,
    done: SubtitleFetchFlowState,
    failed: SubtitleFetchFlowState
  ) => {
    pickAbort?.abort();
    const abort = new AbortController();
    pickAbort = abort;
    set({ step: "progress", entry, stage: first, entries });
    try {
      await work((stage) => {
        if (abort.signal.aborted || (current.step === "progress" && current.stage === stage)) return;
        set({ step: "progress", entry, stage, entries });
      }, abort.signal);
      if (abort.signal.aborted) return false;
      set(done);
      return true;
    } catch {
      if (!abort.signal.aborted) set(failed);
      return false;
    }
  };
  let titleRun = 0;
  const search = async (match?: SubtitleTitleMatch) => {
    titleRun += 1;
    set({ step: "looking" });
    try {
      const result = await read().search(match);
      if (!disposed) onCredit?.(result.credit ?? null);
      set(subtitleFetchResultState(result, read()));
    } catch {
      set({ step: "unavailable" });
    }
  };
  const findTitle = async (query: string) => {
    const finder = read().findTitle;
    if (!finder) return search();
    const run = (titleRun += 1);
    const trimmed = query.trim();
    set({ step: "title", query: trimmed, matches: trimmed ? null : [] });
    if (!trimmed) return;
    try {
      const matches = await finder.find(trimmed);
      if (run === titleRun) set({ step: "title", query: trimmed, matches });
    } catch {
      if (run === titleRun) set({ step: "unavailable" });
    }
  };
  return {
    search,
    findTitle,
    start: () => {
      const finder = read().findTitle;
      return finder ? findTitle(finder.query) : search();
    },
    pick: async (entry, entries) => {
      if (disposed) return false;
      const action = subtitleFetchEntryAction(entry);
      if (action === "replace") {
        set(
          subtitleEntryNextVersion(entry, read().uiLanguage)
            ? { step: "confirm-replace", entry, entries }
            : { step: "none-left", entry, entries }
        );
        return false;
      }
      if (action !== "add") return false;
      return run(entry, entries, (report, signal) => read().store(entry, report, signal), "getting", { step: "added", entry }, { step: "failed", entry, entries });
    },
    confirmReplace: async () => {
      if (disposed || current.step !== "confirm-replace") return false;
      const { entry, entries } = current;
      const track = entry.replaces;
      const file = subtitleEntryNextVersion(entry, read().uiLanguage);
      if (!track || !file) {
        set({ step: "none-left", entry, entries });
        return false;
      }
      // The replaced subtitle keeps its name (PLAY-SUBGET-07): that is the track a client switches on.
      const replaced: SubtitleFetchEntry = { ...entry, trackName: track.label, best: file };
      return run(
        entry,
        entries,
        (report, signal) => read().replace(track, file, report, signal),
        "downloading",
        { step: "replaced", entry: replaced },
        { step: "replace-failed", entry, entries }
      );
    },
    cancelReplace: () => {
      if (current.step === "confirm-replace") set({ step: "list", entries: current.entries });
    },
    dispose: () => {
      disposed = true;
      pickAbort?.abort();
    },
  };
};

export type UseSubtitleFetchFlowOptions = SubtitleFetchFlowInput & {
  /** The device has no connection: nothing is searched (PLAY-SUBGET-12). */
  offline?: boolean;
  /**
   * The subtitle was stored and the "added" message shown, or a fetched one replaced ("replaced"): switch on the
   * track named `entry.trackName`.
   */
  onAdded?: (entry: SubtitleFetchEntry) => void;
  /** Back / Done: leave the flow (the player resumes, PLAY-SUBGET-02). */
  onClose: () => void;
  /** How long "added" or "replaced" shows before `onAdded` + `onClose` run by themselves; omit to wait for Done. */
  autoCloseAfterAddedMs?: number;
};

export type SubtitleFetchFlowHandle = {
  view: SubtitleFetchFlowView;
  copy: SubtitleFetchCopy;
  pick: (entry: SubtitleFetchEntry, entries: SubtitleFetchEntry[]) => void;
  /** "Replace it" on the "confirm-replace" step (PLAY-SUBGET-18). */
  confirmReplace: () => void;
  /** "Keep the current one" (or Escape / Back) on the "confirm-replace" step: back to the list. */
  cancelReplace: () => void;
  /** The "title" step: look up another title the user typed. */
  findTitle: (query: string) => void;
  /** The "title" step: search subtitles for the film or show the user picked. */
  pickTitle: (match: SubtitleTitleMatch) => void;
  /** Done on the "added" or "replaced" step: `onAdded`, then `onClose`. */
  done: () => void;
  /** Shown with the pick list, `text` then `name` linked to `url` (PLAY-SUBGET-25); null when the service sent none. */
  credit: SubtitleCredit | null;
};

/**
 * The flow for one mounted panel: searches once on mount (and again when the connection comes back), then follows the
 * user's pick. Unmounting abandons a running download or save.
 */
export function useSubtitleFetchFlow(options: UseSubtitleFetchFlowOptions): SubtitleFetchFlowHandle {
  const { offline = false, uiLanguage, autoCloseAfterAddedMs } = options;
  const copy = subtitleFetchCopy(uiLanguage);
  const [state, setState] = useState<SubtitleFetchFlowState>({ step: "looking" });
  const [credit, setCredit] = useState<SubtitleCredit | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const flowRef = useRef<SubtitleFetchFlowRunner | null>(null);

  useEffect(() => {
    if (offline) return;
    const flow = createSubtitleFetchFlow(() => optionsRef.current, setState, setCredit);
    flowRef.current = flow;
    void flow.start();
    return () => {
      flow.dispose();
      if (flowRef.current === flow) flowRef.current = null;
    };
  }, [offline]);

  const addedEntry = state.step === "added" || state.step === "replaced" ? state.entry : null;
  useEffect(() => {
    if (!addedEntry || autoCloseAfterAddedMs === undefined) return;
    const timer = setTimeout(() => {
      optionsRef.current.onAdded?.(addedEntry);
      optionsRef.current.onClose();
    }, autoCloseAfterAddedMs);
    return () => clearTimeout(timer);
  }, [addedEntry, autoCloseAfterAddedMs]);

  const pick = useCallback((entry: SubtitleFetchEntry, entries: SubtitleFetchEntry[]) => {
    void flowRef.current?.pick(entry, entries);
  }, []);

  const confirmReplace = useCallback(() => {
    void flowRef.current?.confirmReplace();
  }, []);

  const cancelReplace = useCallback(() => {
    flowRef.current?.cancelReplace();
  }, []);

  const findTitle = useCallback((query: string) => {
    void flowRef.current?.findTitle(query);
  }, []);

  const pickTitle = useCallback((match: SubtitleTitleMatch) => {
    void flowRef.current?.search(match);
  }, []);

  const done = useCallback(() => {
    if (addedEntry) optionsRef.current.onAdded?.(addedEntry);
    optionsRef.current.onClose();
  }, [addedEntry]);

  return { view: offline ? { step: "offline" } : state, copy, pick, confirmReplace, cancelReplace, findTitle, pickTitle, done, credit };
}
