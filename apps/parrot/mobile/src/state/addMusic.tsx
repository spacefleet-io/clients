// Adding music (PAR-UP-17) for the pages of the signed-in phone: opens the account's uploads at sign-in and carries on
// with what was left unfinished, whatever page is shown.
import React, { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "@space/mobile-shell/i18n";
import { scopeLogger } from "@space/mobile-shell/logger";
import { useResumeUploads, useSharedFiles, useUploads } from "@space/mobile-upload";
import { openAddMusicAccount, type AddMusicAccount, type AddMusicUploads } from "../lib/addMusicAccount";
import { openLibraryForSongs, type AddMusicFlowState } from "../lib/addMusicFlow";
import { createMissingLibrary } from "../lib/library";
import { useSession, type SessionState } from "./session";

type LibraryStatus = SessionState["library"]["status"];

const log = scopeLogger("add-music");

const AddMusicContext = createContext<AddMusicAccount | null>(null);

/** Null while the account's uploads open, for the first moment after the sign-in. */
export const useAddMusic = () => useContext(AddMusicContext);

const IDLE: AddMusicFlowState = { step: "idle", problem: null };
const never = () => () => {};

/** What is picked, being read or reviewed. */
export const useAddMusicFlow = (): AddMusicFlowState => {
  const flow = useAddMusic()?.flow;
  return useSyncExternalStore(flow?.subscribe ?? never, flow?.state ?? (() => IDLE));
};

/** The imports being sent, and those that ended since the app started. */
export const useAddMusicUploads = (): AddMusicUploads => useUploads(useAddMusic()?.uploads);

/**
 * Takes the songs another app shares to Parrot, those that started the app included. Songs shared before the sign-in
 * stay with the system part of the app until an account opens.
 */
export const useSharedMusic = (on: { opened: () => void; failed: () => void }) =>
  useSharedFiles(useAddMusic()?.takeShared, {
    opened: on.opened,
    failed: (error) => {
      log.warn("add_music.share_unreadable", { error: String(error) });
      on.failed();
    },
  });

export const AddMusicProvider = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation();
  const { session, libraryKey, library, reloadLibrary } = useSession();
  const userId = session?.user.id ?? null;
  const [account, setAccount] = useState<AddMusicAccount | null>(null);
  // The account outlives a render: what it asks later reads the latest session and words.
  const latest = useRef({ t, session, status: library.status, reloadLibrary });
  const statusListeners = useRef(new Set<(status: LibraryStatus) => void>());

  useEffect(() => {
    latest.current = { t, session, status: library.status, reloadLibrary };
  });

  useEffect(() => {
    if (!userId || !libraryKey) return;
    const reload = () => void latest.current.reloadLibrary();
    const opened = openAddMusicAccount({
      userId,
      openLibrary: () =>
        openLibraryForSongs({
          status: () => latest.current.status,
          subscribe: (listener) => {
            statusListeners.current.add(listener);
            return () => void statusListeners.current.delete(listener);
          },
          create: async () => {
            const token = latest.current.session?.token;
            if (token) await createMissingLibrary(token, libraryKey);
          },
          reload,
        }),
      describe: ({ done, total }) => ({
        channel: latest.current.t("parrot.addMusic.noticeTitle"),
        title: latest.current.t("parrot.addMusic.noticeTitle"),
        text: latest.current.t("parrot.addMusic.noticeText", { done, total }),
      }),
      onImportEnded: reload,
    });
    setAccount(opened);
    return () => {
      opened.stop();
      setAccount(null);
    };
  }, [userId, libraryKey]);

  useEffect(() => {
    for (const listener of [...statusListeners.current]) listener(library.status);
  }, [library.status]);
  useResumeUploads(account?.resume, library.status === "ready");

  return <AddMusicContext.Provider value={account}>{children}</AddMusicContext.Provider>;
};
