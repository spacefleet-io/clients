/**
 * STOR-PLACE-06 / STOR-PLACE-08 on the phone: once a day at most, deletes the stored pieces no title uses any more, so
 * an account without the computer app gets its space back too.
 */
import { startPhoneDailyCleanup } from "@space/mobile-shell/dailyCleanup";
import type { LibraryDb } from "./libraryDb";

export const startLibraryLeftoverCleanup = (db: Pick<LibraryDb, "whenCaughtUp" | "deleteLeftovers">): { stop: () => void } =>
  startPhoneDailyCleanup({ storageKey: "badger.library.leftoverCleanupAt", whenReady: db.whenCaughtUp(), run: () => db.deleteLeftovers() });
