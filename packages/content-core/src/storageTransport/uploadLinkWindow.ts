/**
 * How many upload bytes may be on their way at once, over every upload of this process (INGS-LANE-06).
 *
 * @bugfix upload-backlog-starves-film-start (#8469): a ~4 MiB piece went to its socket in one go, eight pieces side by
 * side. On a 4 Mbit/s uplink that is a minute of data already handed to the system, which no pause can take back: a film
 * started meanwhile got its first pieces after 15 to 50 s instead of 4, under every "uploads while a video plays" mode.
 *
 * So frames are small, and the bytes sent but not yet acknowledged by the gateway stay within a window that follows the
 * link: an acknowledgement that comes quickly widens it, one that waited longer than {@link TARGET_QUEUE_MS} in a queue
 * narrows it. The uplink stays full and its queue stays short.
 */
import type { TunnelUploadPacing } from "@space/shared/storageTunnel";

export const UPLOAD_FRAME_BYTES = 128 * 1024;
/** The window at the start and at the least: about a second of a 4 Mbit/s uplink. */
export const MIN_WINDOW_BYTES = 4 * UPLOAD_FRAME_BYTES;
/** Extra time an acknowledgement may take over the fastest one seen before the window narrows. */
export const TARGET_QUEUE_MS = 500;
/** Most the window grows, and shrinks, per acknowledged byte once the first queue was seen. */
const GROWTH = 0.125;
const SHRINK = 0.5;

export type UploadLinkWindow = TunnelUploadPacing & {
  getState: () => { windowBytes: number; inFlightBytes: number; waiting: number };
};

export const createUploadLinkWindow = (): UploadLinkWindow => {
  let windowBytes = MIN_WINDOW_BYTES;
  let inFlightBytes = 0;
  let fastestMs = Number.POSITIVE_INFINITY;
  /** No queue seen yet: the window doubles per round trip, so a fast link is not held back. */
  let probing = true;
  const waiting: Array<{ bytes: number; go: () => void }> = [];

  const pump = () => {
    for (let next = waiting[0]; next; next = waiting[0]) {
      // A frame larger than the whole window still goes, alone.
      if (inFlightBytes > 0 && inFlightBytes + next.bytes > windowBytes) return;
      waiting.shift();
      inFlightBytes += next.bytes;
      next.go();
    }
  };

  const learn = (bytes: number, tookMs: number, sentAlone: boolean) => {
    // A frame sent alone met no queue of ours: its time is the link as it is now, also after a change of network.
    fastestMs = sentAlone ? tookMs : Math.min(fastestMs, tookMs);
    const queuedMs = tookMs - fastestMs;
    if (queuedMs > TARGET_QUEUE_MS / 2) probing = false;
    const room = (TARGET_QUEUE_MS - queuedMs) / TARGET_QUEUE_MS;
    // Uploads that leave the window half empty say nothing about a wider one.
    if (room > 0 && inFlightBytes < windowBytes / 2) return;
    const change = probing ? bytes : bytes * Math.max(-SHRINK, Math.min(GROWTH, room));
    windowBytes = Math.max(MIN_WINDOW_BYTES, windowBytes + change);
  };

  return {
    frameBytes: UPLOAD_FRAME_BYTES,
    beginFrame: async (bytes) => {
      await new Promise<void>((go) => {
        waiting.push({ bytes, go });
        pump();
      });
      const sentAt = performance.now();
      const sentAlone = inFlightBytes === bytes;
      return (acknowledged) => {
        if (acknowledged) learn(bytes, performance.now() - sentAt, sentAlone);
        inFlightBytes -= bytes;
        pump();
      };
    },
    getState: () => ({ windowBytes, inFlightBytes, waiting: waiting.length }),
  };
};

/** The runtime's one window: every upload of the process shares the computer's uplink. */
export const uploadLinkWindow: UploadLinkWindow = createUploadLinkWindow();
