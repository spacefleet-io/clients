// "Save offline" on the screens (PAR-OFFL-01/02): what is kept on this phone, what still plays without the server, and
// the line under a kept album or playlist. The keep button is the one every phone app shares (`MobileKeepButton`). The
// song sheet's keep row and the copy question live with the other sheets (../state/playlistEditor).
import React, { useMemo, useSyncExternalStore } from "react";
import { MobileKeptLine, type KeepState } from "@space/mobile-shell/components";
import { offlineReach, type KeptKind, type KeptStatus, type OfflineReach } from "@space/parrot-core";
import { useOnWifiOrCable } from "@space/mobile-media-proxy/downloads";
import { useReach } from "@space/mobile-media-proxy/reachability";
import { getKeptStatus, subscribeKept } from "../lib/kept";
import { listSongs } from "../lib/library";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";

export type KeptView = {
  status: KeptStatus;
  /** The kept item itself (not a song a kept album or playlist holds). */
  entry: (kind: KeptKind, id: string) => KeptStatus["entries"][number] | undefined;
  state: (kind: KeptKind, id: string) => KeepState;
  /** Whether a song is on the kept list (on its own or through an album or playlist). */
  holdsSong: (trackId: string) => boolean;
};

/** What is kept on this phone, fresh on every change (a song finishing its download included). */
export const useKept = (): KeptView => {
  const status = useSyncExternalStore(subscribeKept, getKeptStatus);
  return useMemo(() => {
    const songs = new Map(status.songs.map((song) => [song.trackId, song.onDevice]));
    const entry = (kind: KeptKind, id: string) => status.entries.find((candidate) => candidate.kind === kind && candidate.id === id);
    return {
      status,
      entry,
      state: (kind, id) => {
        const kept = entry(kind, id);
        if (kept) return kept.done < kept.total ? "downloading" : "kept";
        // A song a kept album or playlist holds shows where it is (PAR-OFFL-01).
        if (kind === "song" && songs.has(id)) return songs.get(id) ? "kept" : "downloading";
        return "off";
      },
      holdsSong: (trackId) => songs.has(trackId),
    };
  }, [status]);
};

/**
 * While the server cannot be reached (PAR-OFFL-04, OFFL-NET-01), what still plays: the songs kept on the phone, and the
 * albums, artists and playlists holding one. Null while the server is reachable (or still being checked), when
 * everything plays. Screens grey out and disable the rest. The signal is the shared reachability: a weak link that is
 * attached but never answers counts as offline, not only no network at all.
 */
export const useOfflineReach = (): OfflineReach | null => {
  const online = useReach() !== "offline";
  const { status } = useKept();
  const { library } = useSession();
  const version = library.status === "ready" ? library.version : -1;
  const songs = useQuery(() => (online ? Promise.resolve(null) : listSongs()), [online, version]);
  return useMemo(() => {
    if (online) return null;
    const onDevice = new Set(status.songs.filter((song) => song.onDevice).map((song) => song.trackId));
    return offlineReach(onDevice, songs.data ?? []);
  }, [online, status, songs.data]);
};

/** The line under a kept album's or playlist's title; nothing when it is not kept. */
export const KeptLine = ({ kind, id, kept }: { kind: KeptKind; id: string; kept: KeptView }) => {
  const entry = kept.entry(kind, id);
  const mayDownload = useOnWifiOrCable();
  return entry ? <MobileKeptLine done={entry.done} total={entry.total} bytes={entry.bytes} waitingWifi={!mayDownload} /> : null;
};
