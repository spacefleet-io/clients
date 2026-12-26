/**
 * The phone's and the TV's pieces of the daily check for new episodes (`startShowChecks`, LIB-SHOW-01) for one open
 * library: the metadata service's `details` op, the ticket floor the artwork copy keeps, and when to hold off (the app
 * is not in front, or something is playing). Kept apart from the library store so the store does not load the tunnel
 * and ticket modules.
 */
import { AppState } from "react-native";
import { SHOW_CHECKS_SETTING_KEY, startShowChecks, type ShowChecks } from "@space/metadata-client";
import { scopeLogger } from "@space/mobile-shell/logger";
import { ARTWORK_COPY_TICKET_FLOOR } from "./artworkCopy";
import type { LibraryDb } from "./libraryDb";
import { metadataClient, onTicketsArrived, ticketsHeld } from "./metadata/runtime";
import { isPlaybackOpen } from "./playback/openPlayback";

const log = scopeLogger("show-checks");

export const startLibraryShowChecks = (options: {
  db: Pick<LibraryDb, "listMedia" | "refreshShowEpisodes" | "catchUp" | "readSetting" | "writeSetting">;
  /** The ACCOUNT's language, asked at each lookup: new episode texts are shared by every device. */
  accountLanguage: () => string;
  onChanged: () => void;
}): Pick<ShowChecks, "idle" | "stop"> => {
  const { db } = options;
  let stopped = false;
  const checks = startShowChecks({
    listMedia: () => db.listMedia(),
    fetchDetails: async (catalogId) => (await metadataClient.details("tv", catalogId, options.accountLanguage())).item,
    refreshShowEpisodes: async (mediaId, item) => {
      const result = await db.refreshShowEpisodes(mediaId, item);
      if (result.changed && !stopped) options.onChanged();
      return result;
    },
    catchUp: () => db.catchUp(),
    readShared: () => db.readSetting(SHOW_CHECKS_SETTING_KEY),
    writeShared: (value) => db.writeSetting(SHOW_CHECKS_SETTING_KEY, value),
    canSpend: async () => (await ticketsHeld()) > ARTWORK_COPY_TICKET_FLOOR,
    isLibraryBusy: () => AppState.currentState !== "active" || isPlaybackOpen(),
    isCancelled: () => stopped,
    log: (message, details) => log.info(message, details),
  });
  // A pass stopped for want of tickets resumes when a batch lands.
  const unsubscribeTickets = onTicketsArrived(checks.request);
  return {
    idle: checks.idle,
    stop: () => {
      stopped = true;
      unsubscribeTickets();
      checks.stop();
    },
  };
};
