import { safeStorage } from "electron";
import { isUploadsDuringPlayback, type UploadsDuringPlayback } from "@space/content-core/uploadPlaybackGate";
import { openAccountStore, type AccountStore } from "@space/desktop-shell/app-main";
import type { DesktopSetupState } from "@space/desktop-shell/start-state";

/**
 * Parrot's own setting in `<userData>/parrot.json`: what imports do while a song plays on this computer (PAR-UP-15;
 * null until the user picks: the hardware's recommendation applies). The rest is every desktop app's `openAccountStore`.
 */
type ParrotSettings = { uploadsWhilePlaying: UploadsDuringPlayback | null };

export type ParrotStore = AccountStore<ParrotSettings>;

export const openParrotStore = (input: {
  dir: string;
  defaultSetup: () => DesktopSetupState;
  log: (line: string) => void;
}): Promise<ParrotStore> =>
  openAccountStore<ParrotSettings>({
    ...input,
    file: "parrot.json",
    safeStorage,
    readExtra: (stored) => ({
      uploadsWhilePlaying: isUploadsDuringPlayback(stored.uploadsWhilePlaying) ? stored.uploadsWhilePlaying : null,
    }),
    // A file from before setup stopped importing folders (UX-SETUP-06) may still hold them, or stop on their step:
    // the folders are dropped and a run quit there resumes on the step that came after it (UX-SETUP-07).
    migrateSetup: ({ folders: _folders, ...setup }) => {
      if (setup.step !== "folders") return setup;
      input.log("[parrot:setup] stored setup stopped on the removed folders step: resuming on start at login");
      return { ...setup, step: "startAtLogin" };
    },
  });
