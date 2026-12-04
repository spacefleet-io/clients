// The active profile's listening history on this phone (PAR-HOME-02, ACCT-PROF-01), for Home: loaded from AsyncStorage
// when a profile is picked, and kept up to date from the player's states (a new song records a play, a playing song its
// position every few seconds and on pause). Next to it the profile's last queue, which Home's "Jump back in" resumes
// (PAR-HOME-01): saved each time the player's queue changes (song, songs, shuffle, repeat), and its place on the same
// cadence and on pause. Only this phone writes them; they never leave the phone.
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AudioPlayback, type AudioPlaybackState } from "@space/mobile-audio-playback";
import { scopeLogger } from "@space/mobile-shell/logger";
import { emptyHistory, HISTORY_POSITION_EVERY_MS, rememberPlayerQueue, rememberPosition, type ListeningHistory, type SavedQueue } from "@space/parrot-core";
import { historyStep, loadHistory, loadSavedQueue, saveHistory, saveSavedQueue, type HistoryOwner } from "../lib/history";
import { nowPlayingTitles } from "../lib/nowPlaying";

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

  useEffect(() => {
    let live = true;
    // Another profile's history never shows nor takes a play while this one loads.
    let loaded = false;
    current.current = emptyHistory();
    setHistory(current.current);
    currentQueue.current = null;
    setSavedQueue(null);
    lastShape.current = null;
    const owner = { userId, profileId, isMain };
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
    };
    void Promise.all([loadHistory(owner), loadSavedQueue(owner)]).then(([history, saved]) => {
      if (!live) return;
      loaded = true;
      current.current = history;
      setHistory(history);
      currentQueue.current = saved;
      setSavedQueue(saved);
      log.info("queue.loaded", saved ? { songs: saved.songs.length, current: saved.songs[saved.position], positionMs: saved.positionMs } : { saved: false });
      // What was already playing at sign-in is not a new play: only its position is kept from here on.
      void AudioPlayback.getState().then((state) => {
        lastMediaId.current = state.mediaId;
      }, () => undefined);
    });
    const subscription = AudioPlayback.onState(step);
    const timer = setInterval(() => {
      void AudioPlayback.getState().then((state) => (state.playing ? step(state) : undefined), () => undefined);
    }, HISTORY_POSITION_EVERY_MS);
    return () => {
      live = false;
      subscription.remove();
      clearInterval(timer);
    };
  }, [userId, profileId, isMain]);

  return (
    <HistoryContext.Provider value={history}>
      <SavedQueueContext.Provider value={savedQueue}>{children}</SavedQueueContext.Provider>
    </HistoryContext.Provider>
  );
};
