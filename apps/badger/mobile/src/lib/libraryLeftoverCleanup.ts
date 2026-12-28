/**
 * STOR-PLACE-06 / STOR-PLACE-08 on the phone: once a day at most, deletes the stored pieces no title uses any more, so
 * an account without the computer app gets its space back too. ACCT-PLAN-13: it then deletes the videos above 1080p of
 * an account whose guarantee refund reached its deadline uncleared; after the sweep, whose proof a local change breaks.
 */
import { startPhoneDailyCleanup } from "@space/mobile-shell/dailyCleanup";
import type { LibraryDb } from "./libraryDb";

export const startLibraryLeftoverCleanup = (db: Pick<LibraryDb, "whenCaughtUp" | "deleteLeftovers" | "deleteVideosAbove1080p">): { stop: () => void } =>
  startPhoneDailyCleanup({
    storageKey: "badger.library.leftoverCleanupAt",
    whenReady: db.whenCaughtUp(),
    // Null, the day not counted as done, when either half could not finish: the next foreground tries again.
    run: async () => {
      const swept = await db.deleteLeftovers();
      return swept && (await db.deleteVideosAbove1080p()) ? swept : null;
    },
  });
