// The active profile's listening history for Home (PAR-HOME-02, ACCT-PROF-01): the phone's own plays, loaded from
// AsyncStorage when a profile is picked and kept up to date from the player's states (a new song records a play, a
// playing song its position every few seconds and on pause), merged with the plays every other device saved in the
// library: Home's sections are the account's, not the phone's. Next to it the profile's last queue, which Home's "Jump
// back in" resumes (PAR-HOME-01): saved each time the player's queue changes (song, songs, shuffle, repeat), and its
// place on the same cadence and on pause. The library carries the last session any device saved, which Home resumes
// when it is newer than the phone's own; the phone's session and plays go to the library when the music pauses for a
// few seconds or the app goes to the background.
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { AudioPlayback, type AudioPlaybackState } from "@space/mobile-audio-playback";
import { scopeLogger } from "@space/mobile-shell/logger";
import {
  createHomePublisher,
  emptyHistory,
  HISTORY_POSITION_EVERY_MS,
  mergeHistories,
  newerSavedQueue,
  rememberPlayerQueue,
  rememberPosition,
  type ListeningHistory,
  type SavedQueue,
} from "@space/parrot-core";
import { viewingScopeFor } from "@space/shared/profileViewing";
import { historyStep, loadHistory, loadSavedQueue, saveHistory, saveSavedQueue, type HistoryOwner } from "../lib/history";
import { readLastSession, readListeningHistory, saveHome } from "../lib/library";
import { nowPlayingTitles } from "../lib/nowPlaying";
import { useSession } from "./session";

const log = scopeLogger("last-queue");

const HistoryContext = createContext<ListeningHistory>(emptyHistory());
const SavedQueueContext = createContext<SavedQueue | null>(null);

export const useListeningHistory = (): ListeningHistory => useContext(HistoryContext);

/** The active profile's last queue on this phone (PAR-HOME-02); null before anything played here. */
export const useSavedQueue = (): SavedQueue | null => useContext(SavedQueueContext);

/** What makes the player's queue another one: its song, its length, its place, the song after it, shuffle and repeat. */
const queueShape = (state: AudioPlaybackState): string =>
  [state.mediaId, state.count, state.index, state.nextKey ?? "", state.shuffle, state.repeat].join("|");

export const HistoryProvider = ({ owner: { userId, profileId, isMain }, children }: { owner: HistoryOwner; children: React.ReactNode }) => {
  const [history, setHistory] = useState<ListeningHistory>(emptyHistory);
  const [savedQueue, setSavedQueue] = useState<SavedQueue | null>(null);
  const current = useRef<ListeningHistory>(history);
  const currentQueue = useRef<SavedQueue | null>(null);
  const lastMediaId = useRef<string | null>(null);
  const lastShape = useRef<string | null>(null);
  /** The profile's last session as the open library holds it (another device's, or this phone's once published). */
  const synced = useRef<SavedQueue | null>(null);
  /** The profile's plays from every device as the open library holds them (PAR-HOME-02). */
  const [syncedHistory, setSyncedHistory] = useState<ListeningHistory | null>(null);
  const syncedHistoryRef = useRef<ListeningHistory | null>(null);
  const accountHistory = useMemo(() => mergeHistories(history, syncedHistory), [history, syncedHistory]);
  /** Takes the synced session when it was saved after the phone's own; set by the profile's effect below. */
  const mergeSynced = useRef<(why: string) => void>(() => undefined);
  const { library } = useSession();
  const libraryVersion = library.status === "ready" ? library.version : null;
  useEffect(() => {
    let live = true;
    // Another profile's history never shows nor takes a play while this one loads.
    let loaded = false;
    current.current = emptyHistory();
    setHistory(current.current);
    currentQueue.current = null;
    setSavedQueue(null);
    lastShape.current = null;
    synced.current = null;
    syncedHistoryRef.current = null;
    setSyncedHistory(null);
    const owner = { userId, profileId, isMain };
    const scope = viewingScopeFor({ id: profileId, isMain });
    const apply = (next: ListeningHistory) => {
      if (next === current.current) return;
      current.current = next;
      setHistory(next);
      void saveHistory(owner, next);
    };
    const applyQueue = (next: SavedQueue | null, why: string) => {
      if (!live || !next || next === currentQueue.current) return;
      currentQueue.current = next;
      setSavedQueue(next);
      void saveSavedQueue(owner, next);
      if (why !== "position") log.info("queue.saved", { why, songs: next.songs.length, current: next.songs[next.position], positionMs: next.positionMs, shuffle: next.shuffle, repeat: next.repeat });
    };
    mergeSynced.current = (why) => {
      if (!live || !loaded) return;
      const next = newerSavedQueue(currentQueue.current, synced.current);
      if (next === currentQueue.current || !next) return;
      log.info("queue.synced_newer", { why, songs: next.songs.length, current: next.songs[next.position], positionMs: next.positionMs, savedAt: next.savedAt, localSavedAt: currentQueue.current?.savedAt ?? null });
      applyQueue(next, "synced");
    };
    // Not at every song: each save publishes the whole library.
    const publisher = createHomePublisher({
      current: () => currentQueue.current,
      synced: () => synced.current,
      history: () => current.current,
      syncedHistory: () => syncedHistoryRef.current,
      publish: async (home) => {
        const version = await saveHome(scope, home);
        if (version === null) return;
        if (home.session) synced.current = home.session;
        const plays = await readListeningHistory(scope);
        if (!live) return;
        syncedHistoryRef.current = plays;
        setSyncedHistory(plays);
        log.info("history.published", { version, albums: plays?.albums.length ?? 0 });
      },
      log: (message, details) => log.info(`home.${message.replace(/[^a-z]+/gi, "_")}`, details ?? {}),
    });
    let wasPlaying: boolean | null = null;
    const rememberQueue = (state: AudioPlaybackState) => {
      if (!state.mediaId) return;
      const shape = queueShape(state);
      if (shape === lastShape.current) {
        applyQueue(rememberPosition(currentQueue.current, state.mediaId, state.positionMs, Date.now()), "position");
        return;
      }
      lastShape.current = shape;
      // The whole native queue (PAR-HOME-02): the songs already played and the shuffle order too, so Resume puts
      // Previous and the order back as they were (PAR-HOME-01).
      void AudioPlayback.getQueue().then(
        (queue) => {
          log.info("queue.read", { songs: queue.ids.length, index: queue.index, shuffled: state.shuffle, current: queue.ids[queue.index] ?? null, order: queue.order.join(","), ids: queue.ids.join(",") });
          applyQueue(
            rememberPlayerQueue(
              currentQueue.current,
              { ids: queue.ids, order: queue.order, index: queue.index, shuffle: state.shuffle, repeat: state.repeat, positionMs: state.positionMs },
              Date.now(),
            ),
            "queue",
          );
        },
        (error: unknown) => log.warn("queue.read_failed", { message: error instanceof Error ? error.message : String(error) }),
      );
    };
    const step = (state: AudioPlaybackState) => {
      if (!live || !loaded) return;
      apply(historyStep(current.current, lastMediaId.current, state, nowPlayingTitles, Date.now()));
      if (state.mediaId) lastMediaId.current = state.mediaId;
      rememberQueue(state);
      if (state.playing !== wasPlaying) {
        wasPlaying = state.playing;
        publisher.playing(state.playing);
      }
    };
    void Promise.all([loadHistory(owner), loadSavedQueue(owner)]).then(([history, saved]) => {
      if (!live) return;
      loaded = true;
      current.current = history;
      setHistory(history);
      currentQueue.current = saved;
      setSavedQueue(saved);
      log.info("queue.loaded", saved ? { songs: saved.songs.length, current: saved.songs[saved.position], positionMs: saved.positionMs } : { saved: false });
      mergeSynced.current("loaded");
      // What was already playing at sign-in is not a new play: only its position is kept from here on.
      void AudioPlayback.getState().then((state) => {
        lastMediaId.current = state.mediaId;
      }, () => undefined);
    });
    const subscription = AudioPlayback.onState(step);
    const timer = setInterval(() => {
      void AudioPlayback.getState().then((state) => (state.playing ? step(state) : undefined), () => undefined);
    }, HISTORY_POSITION_EVERY_MS);
    const appState = AppState.addEventListener("change", (status) => {
      if (status === "background" || status === "inactive") publisher.flush(status);
    });
    return () => {
      live = false;
      subscription.remove();
      clearInterval(timer);
      appState.remove();
      publisher.stop();
      mergeSynced.current = () => undefined;
    };
  }, [userId, profileId, isMain]);

  // The library opened, or a newer one came from another device (PAR-SYNC-01): its session and plays are read again.
  useEffect(() => {
    if (libraryVersion === null) return;
    let live = true;
    const scope = viewingScopeFor({ id: profileId, isMain });
    void Promise.all([readLastSession(scope), readListeningHistory(scope)]).then(
      ([session, plays]) => {
        if (!live) return;
        synced.current = session;
        syncedHistoryRef.current = plays;
        setSyncedHistory(plays);
        log.info("queue.synced_read", session ? { libraryVersion, songs: session.songs.length, current: session.songs[session.position], positionMs: session.positionMs, savedAt: session.savedAt } : { libraryVersion, saved: false });
        log.info("history.synced_read", { libraryVersion, albums: plays?.albums.length ?? 0 });
        mergeSynced.current("library");
      },
      (error: unknown) => log.warn("queue.synced_read_failed", { message: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      live = false;
    };
  }, [libraryVersion, profileId, isMain]);

  return (
    <HistoryContext.Provider value={accountHistory}>
      <SavedQueueContext.Provider value={savedQueue}>{children}</SavedQueueContext.Provider>
    </HistoryContext.Provider>
  );
};
