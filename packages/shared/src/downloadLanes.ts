import type { StorageDownloadSession } from "./storageTunnel";

/** How many pieces of one stored file download side by side (PAR-PLAY-08), each on its own reused session. */
export const DOWNLOAD_LANES_PER_FILE = 4;
/** A file's sessions end once none of its pieces was asked for this long. */
export const DOWNLOAD_SESSION_IDLE_MS = 20_000;

/**
 * A connection can die without a word, and a phone then waits for its answer for ever. A session silent this long takes
 * no further piece: the next one opens a new session. Its own piece is still awaited, for a link that is only slow.
 */
export const DOWNLOAD_SESSION_STUCK_MS = 60_000;

/** `since`: when its running piece began, or the last one ended. */
type Lane = { session: StorageDownloadSession; queued: number; since: number };
type FileSessions = { token: string; profileId: string | null; lanes: Lane[]; idle: ReturnType<typeof setTimeout> | null };

export type DownloadLanes = {
  /** The piece's stored (sealed) bytes. */
  download: (token: string, objectKey: string, profileId: string | null) => Promise<Uint8Array>;
  /** Ends every session; a later download opens new ones. */
  clear: () => void;
};

/**
 * Downloads the pieces of stored files over reused tunnel sessions (STOR-REUSE-02). The pieces of one file (one media
 * placement, `media/<placementId>/…`) share up to `DOWNLOAD_LANES_PER_FILE` sessions: a piece goes to an idle session,
 * else a new one while there are fewer than that, else the least busy. The sessions end after
 * `DOWNLOAD_SESSION_IDLE_MS` without a piece, on `clear()`, and when the token or the profile changes.
 */
export const createDownloadLanes = (options: {
  openSession: (token: string, session: { objectKey: string; profileId: string | null }) => StorageDownloadSession;
  log?: (line: string) => void;
}): DownloadLanes => {
  const files = new Map<string, FileSessions>();

  const closeFile = (media: string, file: FileSessions) => {
    if (files.get(media) === file) files.delete(media);
    clearTimeout(file.idle ?? undefined);
    for (const lane of file.lanes) void lane.session.close().catch(() => undefined);
    file.lanes = [];
  };

  return {
    download: async (token, objectKey, profileId) => {
      // `media/<placementId>`: every piece of one stored file lives on its placement's silo.
      const media = objectKey.split("/").slice(0, 2).join("/");
      const known = files.get(media);
      const stale = known && (known.token !== token || known.profileId !== profileId);
      if (stale) closeFile(media, known);
      const file: FileSessions = known && !stale ? known : { token, profileId, lanes: [], idle: null };
      files.set(media, file);
      clearTimeout(file.idle ?? undefined);
      file.idle = null;
      const stuck = file.lanes.filter((each) => each.queued > 0 && Date.now() - each.since > DOWNLOAD_SESSION_STUCK_MS);
      if (stuck.length > 0) {
        file.lanes = file.lanes.filter((each) => !stuck.includes(each));
        options.log?.(`${media}: ${stuck.length} silent sessions left`);
        for (const each of stuck) void each.session.close().catch(() => undefined);
      }
      let lane = file.lanes.reduce<Lane | null>((best, next) => (!best || next.queued < best.queued ? next : best), null);
      if (!lane || (lane.queued > 0 && file.lanes.length < DOWNLOAD_LANES_PER_FILE)) {
        lane = { session: options.openSession(token, { objectKey, profileId }), queued: 0, since: 0 };
        file.lanes.push(lane);
        options.log?.(`${media}: session ${file.lanes.length} of ${DOWNLOAD_LANES_PER_FILE}`);
      }
      if (lane.queued === 0) lane.since = Date.now();
      lane.queued += 1;
      try {
        return await lane.session.download(objectKey);
      } finally {
        lane.queued -= 1;
        lane.since = Date.now();
        if (files.get(media) === file && file.lanes.every((each) => each.queued === 0)) {
          file.idle = setTimeout(() => closeFile(media, file), DOWNLOAD_SESSION_IDLE_MS);
          // On Node the timer must not keep the process alive; on a phone it is a number.
          const timer: unknown = file.idle;
          if (typeof timer === "object" && timer && "unref" in timer && typeof timer.unref === "function") timer.unref();
        }
      }
    },
    clear: () => {
      for (const [media, file] of [...files]) closeFile(media, file);
    },
  };
};
