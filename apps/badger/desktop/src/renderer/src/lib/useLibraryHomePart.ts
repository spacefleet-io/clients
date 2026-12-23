import { useCallback, useEffect, useRef, useState } from "react";
import type { LibrarySnapshot } from "@space/shared/libraryTypes";
import { LibraryDb } from "@/lib/libraryDb";

type Profile = { id: string; isMain: boolean };
type HomePartRequest = { token: string; keyBase64: string; userId: string; traceId: string };

/**
 * LIB-SYNC-29, the first download of a library on this computer: Home is painted from the library's small Home part
 * while the whole one is on its way. No library is open meanwhile, so nothing can be saved from the part.
 *
 * `shown` is true only while the load is running and only for the profile the lists were read for.
 */
export const useLibraryHomePart = (input: {
  profile: Profile | null;
  loading: boolean;
  /** The whole library is open. */
  hasLibrary: boolean;
  /** LIB-LOAD-01: this computer's library shows while the server answers; it is not open for changes yet. */
  localShown: boolean;
  /** Paints the lists; false when the window cannot take them now. */
  show: (lists: LibrarySnapshot) => boolean;
  log: (traceId: string, stage: string, details: Record<string, unknown>) => void;
}) => {
  const { profile, loading, hasLibrary, localShown } = input;
  const [request, setRequest] = useState<HomePartRequest | null>(null);
  const [shownProfileId, setShownProfileId] = useState<string | null>(null);
  /** The request the part may still answer. Cleared at once when the whole library arrives: a late part never covers it. */
  const wantedRef = useRef<HomePartRequest | null>(null);
  const waitersRef = useRef<Array<(open: boolean) => void>>([]);
  const changeWaitersRef = useRef<Array<(open: boolean) => void>>([]);
  const inputRef = useRef(input);
  inputRef.current = input;
  const shown = loading && shownProfileId !== null && shownProfileId === profile?.id;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const changesWait = shown || (loading && localShown);
  const changesWaitRef = useRef(changesWait);
  changesWaitRef.current = changesWait;

  const begin = useCallback((next: HomePartRequest) => {
    wantedRef.current = next;
    setRequest(next);
  }, []);

  const wholeArrived = useCallback(() => {
    wantedRef.current = null;
    setRequest(null);
  }, []);

  const profileId = profile?.id ?? null;
  const isMain = profile?.isMain === true;
  useEffect(() => {
    if (!request || !profileId) return;
    const { traceId, ...account } = request;
    const startedAt = performance.now();
    let cancelled = false;
    const log = (stage: string, details: Record<string, unknown> = {}) =>
      inputRef.current.log(traceId, `homePart.${stage}`, {
        elapsedMs: Math.round(performance.now() - startedAt),
        ...details,
      });
    log("start");
    LibraryDb.homePart({ ...account, profile: { id: profileId, isMain } })
      .then((lists) => {
        if (!lists?.media.length) return log("absent");
        const titles = lists.media.length;
        if (cancelled || wantedRef.current !== request) return log("late", { titles });
        if (!inputRef.current.show(lists)) return log("notShown", { titles });
        setShownProfileId(profileId);
        log("shown", { titles, version: lists.version });
      })
      .catch((error: unknown) => log("failed", { message: error instanceof Error ? error.message : String(error) }));
    return () => {
      cancelled = true;
    };
  }, [request, profileId, isMain]);

  useEffect(() => {
    if (!loading) setShownProfileId(null);
  }, [loading]);

  useEffect(() => {
    if (shown) return;
    for (const resolve of waitersRef.current.splice(0)) resolve(hasLibrary);
  }, [shown, hasLibrary]);

  useEffect(() => {
    if (changesWait) return;
    for (const resolve of changeWaitersRef.current.splice(0)) resolve(hasLibrary);
  }, [changesWait, hasLibrary]);

  /** Opening a title and Play wait here: true once the whole library is open, false when it did not open. */
  const awaitWholeLibrary = useCallback(
    () =>
      shownRef.current ? new Promise<boolean>((resolve) => waitersRef.current.push(resolve)) : Promise.resolve(true),
    []
  );

  /** A change waits here: true once the library is open for changes, false when it did not open. */
  const awaitOpenLibrary = useCallback(
    () =>
      changesWaitRef.current
        ? new Promise<boolean>((resolve) => changeWaitersRef.current.push(resolve))
        : Promise.resolve(true),
    []
  );

  return { shown, changesWait, begin, wholeArrived, awaitWholeLibrary, awaitOpenLibrary };
};
