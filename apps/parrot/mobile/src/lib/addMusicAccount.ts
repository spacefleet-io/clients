// Adding music for the signed-in account (PAR-UP-17): its upload queue, and the pick or review that is open. It lives as
// long as the sign-in, not as long as a page, so an import carries on while the user browses.
import { scopeLogger } from "@space/mobile-shell/logger";
import { openPhoneUploadQueue, pickFiles, pickFolder, releaseFile, takeSharedFiles, type UploadNotice, type UploadProgress, type UploadSnapshot } from "@space/mobile-upload";
import { classifyAddMusicError, type AddMusicMeta, type AddMusicSent } from "./addMusic";
import { createAddMusicFlow, type AddMusicFlow } from "./addMusicFlow";
import { clearAddMusicPictures } from "./addMusicPictures";
import { openPhoneAddMusicReview, phoneAddMusicHandlers } from "./addMusicWiring";

const log = scopeLogger("add-music");

/**
 * What the file picker offers: songs and lyrics files. Phones know few of these by their exact type: an .lrc is often
 * plain bytes, a FLAC or Ogg file sometimes not "audio". The review leaves out what is neither.
 */
const PICKED_TYPES = ["audio/*", "application/ogg", "application/x-flac", "text/plain", "application/lrc", "application/octet-stream"];

export type AddMusicUploads = UploadSnapshot<AddMusicMeta, AddMusicSent>;
export type AddMusicBatch = AddMusicUploads["batches"][number];

export type AddMusicAccount = {
  flow: AddMusicFlow;
  uploads: { get: () => AddMusicUploads; subscribe: (listener: () => void) => () => void };
  /** Opens the phone's picker, then the review of what was picked; nothing when the user cancels it. */
  pick: (kind: "files" | "folder") => Promise<void>;
  /** Reads the songs another app shared to Parrot, for their review; false when there are none. */
  takeShared: () => Promise<boolean>;
  allowMobileData: (batchId: string) => Promise<void>;
  /** Sends the songs of an import that failed again. */
  retry: (batchId: string) => Promise<void>;
  /** Stops an import, or takes an ended one off the list. */
  remove: (batchId: string) => Promise<void>;
  /** Whatever held the uploads back may be over: the library opened, the connection came back, room was made. */
  resume: () => void;
  /** Sign-out. What was not sent yet stays on the phone for this account. */
  stop: () => void;
};

export const openAddMusicAccount = ({
  userId,
  openLibrary,
  describe,
  onImportEnded,
}: {
  userId: string;
  openLibrary: () => Promise<boolean>;
  describe: (progress: UploadProgress) => UploadNotice;
  onImportEnded: () => void;
}): AddMusicAccount => {
  const queue = openPhoneUploadQueue<AddMusicMeta, AddMusicSent>({
    owner: userId,
    handlers: phoneAddMusicHandlers({ userId }),
    classify: classifyAddMusicError,
    describe,
    log: (event, detail) => log.info(event, detail),
  });
  let uploads = queue.snapshot();
  const listeners = new Set<() => void>();
  /** The imports seen under way: one that ends refreshes the library once. */
  const underWay = new Set<string>();

  const flow = createAddMusicFlow({
    openLibrary,
    openReview: (picked, options) => openPhoneAddMusicReview(picked, { userId, queue }, options),
    releaseFile,
    onIdle: () => clearPictures(),
    log: (event, detail) => log.warn(event, detail),
  });

  /** The covers kept for the review go once no review and no import can still ask for them. */
  const clearPictures = () => {
    if (flow.state().step !== "idle" || uploads.batches.some((batch) => !batch.ended || batch.setAside.length > 0)) return;
    clearAddMusicPictures(userId).catch((error: unknown) => log.warn("add_music.pictures_not_cleared", { error: String(error) }));
  };

  queue.subscribe((next) => {
    uploads = next;
    let ended = false;
    for (const batch of next.batches) {
      if (!batch.ended) underWay.add(batch.id);
      else if (underWay.delete(batch.id)) ended = true;
    }
    for (const listener of [...listeners]) listener();
    if (!ended) return;
    onImportEnded();
    clearPictures();
  });

  return {
    flow,
    uploads: {
      get: () => uploads,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    pick: async (kind) => {
      const picked = await (kind === "files" ? pickFiles(PICKED_TYPES) : pickFolder());
      if (picked) await flow.open(picked);
    },
    takeShared: async () => {
      const shared = await takeSharedFiles();
      if (!shared) return false;
      void flow.open(shared);
      return true;
    },
    allowMobileData: queue.allowMobileData,
    retry: queue.retry,
    remove: queue.remove,
    resume: queue.resume,
    stop: () => {
      flow.stop();
      queue.stop();
      listeners.clear();
    },
  };
};
