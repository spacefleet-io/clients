import { useEffect, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { onReachable } from "@space/mobile-media-proxy/reachability";
import { onFilesShared } from "./native";
import type { UploadSnapshot, WatchedUploads } from "./queue";

const NO_UPLOADS: UploadSnapshot<never, never> = { batches: [] };
const never = () => () => {};

/** The imports being sent, and those that ended since the app started; none while the account's uploads open. */
export const useUploads = <Meta, Sent>(uploads: WatchedUploads<Meta, Sent> | undefined): UploadSnapshot<Meta, Sent> =>
  useSyncExternalStore<UploadSnapshot<Meta, Sent>>(uploads?.subscribe ?? never, uploads?.get ?? (() => NO_UPLOADS));

/** Carries on with held uploads when the server answers again, the app comes back to the front or the library opens. */
export const useResumeUploads = (resume: (() => void) | undefined, libraryReady: boolean) => {
  useEffect(() => {
    if (!resume) return;
    const unsubscribeReachable = onReachable(resume);
    const front = AppState.addEventListener("change", (state) => {
      if (state === "active") resume();
    });
    return () => {
      unsubscribeReachable();
      front.remove();
    };
  }, [resume]);
  useEffect(() => {
    if (libraryReady) resume?.();
  }, [libraryReady, resume]);
};

/**
 * Files shared from another app, taken once the account's uploads are open and whenever more come. They stay with the
 * system part of the app until then. `takeShared` answers false when nothing came.
 */
export const useSharedFiles = (
  takeShared: (() => Promise<boolean>) | undefined,
  on: { opened: () => void; failed: (error: unknown) => void }
) => {
  const latest = useRef(on);
  useEffect(() => {
    latest.current = on;
  });
  useEffect(() => {
    if (!takeShared) return;
    const take = () =>
      void takeShared().then(
        (came) => {
          if (came) latest.current.opened();
        },
        (error: unknown) => latest.current.failed(error)
      );
    take();
    return onFilesShared(take);
  }, [takeShared]);
};
