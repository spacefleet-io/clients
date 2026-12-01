// Home's Resume on the phone and the TV (PAR-HOME-01, PAR-TV-03): the last queue put back on the native player as it
// stood. Its songs load in the order they were queued with the restored song to start on, so Previous goes back
// through the songs played before it; with shuffle on the saved play order goes with them, so nothing is reshuffled
// (`playerQueueOf` from @space/parrot-core). Then repeat as it was.
import { AudioPlayback } from "@space/mobile-audio-playback";
import { playerQueueOf, type RestoredQueue } from "@space/parrot-core";
import { scopeLogger } from "@space/mobile-shell/logger";

const log = scopeLogger("home");

type Play<T> = (tracks: T[], index: number, album: undefined, options: { startPositionMs?: number; shuffle?: boolean; order?: number[]; openPlayer?: boolean }) => Promise<boolean>;

/** Resolves to true once the queue plays again; the play's own error shows otherwise. */
export const resumeSavedQueue = async <T extends { id: string }>(play: Play<T>, restored: RestoredQueue<T>, options: { openPlayer?: boolean } = {}): Promise<boolean> => {
  const { tracks, start, order } = playerQueueOf(restored);
  const { shuffle, repeat } = restored.queue;
  log.info("resume_queue", {
    songs: tracks.length,
    start,
    position: restored.queue.position,
    trackId: restored.track.id,
    startMs: restored.startMs,
    shuffle,
    repeat,
    order: order ? order.join(",") : null,
  });
  const started = await play(tracks, start, undefined, { shuffle, order, startPositionMs: restored.startMs, ...options });
  if (!started) return false;
  await AudioPlayback.setRepeatMode(repeat).catch((reason: unknown) =>
    log.warn("resume_queue.repeat_failed", { message: reason instanceof Error ? reason.message : String(reason) }),
  );
  return true;
};
