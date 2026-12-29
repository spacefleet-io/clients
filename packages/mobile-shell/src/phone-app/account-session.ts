// The account half of a phone app's session (ACCT-SIGNIN-01, UX-KEY-01): the saved sign-in and library key, what a
// sign-in and a sign-out do with them, the start and foreground checks of the kept key, the profiles and the account's
// own state from `/auth/me`. The other half, the open library, is the app's: it gives what to stop and to delete
// (`PhoneAppWork`) and reads the session and the key from here.
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import type { AccountAccess } from "@space/shared/accountAccess";
import { getLibraryMetaForLaunch, getMe, logout, type User } from "@space/shared/api";
import type { SpaceAppId } from "@space/shared/appScope";
import { keepsKeyOnSignIn, keyAfterSignedOut, type SignedOutReason } from "@space/shared/keptLibraryKey";
import type { ProfileStore } from "@space/shared/profileStore";
import { isNetworkFailure } from "@space/shared/signInError";
import { checkKeptLibraryKey, watchKeptLibraryKey, type KeptLibraryKeyVerdict } from "../keptLibraryKey";
import { decryptBase64ToBytes } from "../libraryEnvelope";
import { scopeLogger } from "../logger";
import type { ShellAuthSession } from "../services/auth";
import { setupSettlesLanguage, type PhoneAccountLanguage } from "./account-language";
import type { PhoneAppStores } from "./stores";

const log = scopeLogger("session");
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Why the sign-in screen is showing again: the server rejected the saved session (it shows a short explanation). */
export type SignInNotice = "sessionRejected" | null;

/** What the app does with its own library when the session or the key goes. */
export type PhoneAppWork = {
  /**
   * Stops everything running for this account and forgets what it kept outside the library. `keyForgotten`: only the
   * key goes, the user stays signed in.
   */
  stopWork: (why: SignedOutReason | "keyForgotten") => Promise<void>;
  /** Deletes the library's copy on this phone. */
  removeLibrary: () => Promise<unknown>;
  /** The app's own "no library is open" state, set together with the session and key that just went. */
  resetLibraryState: () => void;
};

/** `app`, `stores`, `profileStore` and `accountLanguage` are the app's own, the same for its whole life. */
export const usePhoneAccountSession = ({
  app,
  stores,
  profileStore,
  accountLanguage,
  work,
}: {
  app: SpaceAppId;
  stores: Pick<PhoneAppStores, "sessionStore" | "libraryKeyStore" | "setupStore" | "keptKeyOwnerStore">;
  profileStore: Pick<ProfileStore, "startSession" | "refresh" | "endSession" | "attachLibrary">;
  accountLanguage: Pick<PhoneAccountLanguage, "reconcileAfterSignIn" | "applyAccountLanguage" | "forgetAccountLanguage">;
  work: PhoneAppWork;
}) => {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<ShellAuthSession | null>(null);
  const [libraryKey, setLibraryKey] = useState<string | null>(null);
  const [signInNotice, setSignInNotice] = useState<SignInNotice>(null);
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const appWork = useRef(work);
  appWork.current = work;

  /** The first setup still has the sign-in's language to settle (UX-SETUP-08): it asks, not the session. */
  const languageLeftToSetup = useCallback(async (): Promise<boolean> => {
    try {
      return setupSettlesLanguage(await stores.setupStore.read());
    } catch {
      return false;
    }
  }, [stores]);

  useEffect(() => {
    void (async () => {
      try {
        const [stored, key] = await Promise.all([stores.sessionStore.read(), stores.libraryKeyStore.get()]);
        setSession(stored);
        setLibraryKey(stored ? key : null);
      } finally {
        setBooting(false);
      }
    })();
  }, [stores]);

  /**
   * Forgets the session and the library on this phone; the API is told only when the token still works. The library
   * key goes too on a Sign out, but stays after a rejected session, remembered as that account's.
   */
  const clearLocal = useCallback(
    async (reason: SignedOutReason) => {
      const keepKey = keyAfterSignedOut(reason) === "keep";
      const ownerId = session?.user.id ?? null;
      await appWork.current.stopWork(reason);
      await Promise.all([
        stores.sessionStore.write(null),
        appWork.current.removeLibrary(),
        keepKey
          ? ownerId
            ? stores.keptKeyOwnerStore.write(ownerId)
            : Promise.resolve()
          : Promise.all([stores.libraryKeyStore.clear(), stores.keptKeyOwnerStore.forget()]),
      ]);
      // The next sign-in asks which profile again (UX-PROF-01); a language pick still waiting for the account
      // belonged to this one (UX-I18N-07).
      await profileStore.endSession(ownerId);
      profileStore.attachLibrary(null);
      await accountLanguage.forgetAccountLanguage();
      log.info("signed_out", { reason, keptKey: keepKey });
      appWork.current.resetLibraryState();
      setLibraryKey(null);
      setSession(null);
    },
    [session, stores, profileStore, accountLanguage]
  );

  /**
   * The kept key is no longer the account's (UX-KEY-01, `../keptLibraryKey`): erased account-wide on another device (no
   * probe), or erased and remade there (the probe does not open). The session stays; the key and the app's library go,
   * and the gate shows the key step, which asks for the account's key when it has a probe and makes one when it has none.
   */
  const forgetLibraryKey = useCallback(
    async (verdict: KeptLibraryKeyVerdict) => {
      log.warn("kept_key.forgotten", { verdict });
      await appWork.current.stopWork("keyForgotten");
      await Promise.all([appWork.current.removeLibrary(), stores.libraryKeyStore.clear(), stores.keptKeyOwnerStore.forget()]);
      profileStore.attachLibrary(null);
      appWork.current.resetLibraryState();
      setLibraryKey(null);
    },
    [stores, profileStore]
  );

  /** The server refused the saved session: back to the sign-in, saying why (a Try again can never work). */
  const rejectSession = useCallback(async () => {
    setSignInNotice("sessionRejected");
    await clearLocal("sessionRejected");
  }, [clearLocal]);

  // Back to the front: the library may have been erased, or its key remade, on another device meanwhile (UX-KEY-01).
  // The start check belongs to the app's library load; this one runs on each foreground only.
  useEffect(() => {
    if (!session || !libraryKey) return;
    const { token } = session;
    return watchKeptLibraryKey({
      check: () =>
        checkKeptLibraryKey(libraryKey, {
          fetchMeta: () => getLibraryMetaForLaunch(token, app),
          decrypt: decryptBase64ToBytes,
          log: (event, details) => log.info(event, details),
        }),
      onStale: forgetLibraryKey,
      appState: AppState,
      atStart: false,
      log: (event, details) => log.info(event, details),
    });
  }, [app, session, libraryKey, forgetLibraryKey]);

  // The account's profiles (ACCT-PROF-01): the phone keeps its pick (UX-PROF-01); the TV asks at every start
  // (PAR-TV-02, UX-PROF-02). The list is read again each time the app comes back to the front, so a profile added,
  // renamed or deleted on another device shows here.
  useEffect(() => {
    if (session) void profileStore.startSession({ userId: session.user.id, token: session.token, askEveryStart: Platform.isTV });
  }, [session, profileStore]);

  const profilesUserId = session?.user.id ?? null;
  useEffect(() => {
    if (!profilesUserId) return;
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") void profileStore.refresh();
    });
    return () => subscription.remove();
  }, [profilesUserId, profileStore]);

  // One `/auth/me` read at start, after a sign-in and each time the app comes back to the front brings:
  // - the account's access (ACCT-UNPAID-03): an unpaid account sees the shared notice with its wipe date above the main
  //   screens; signed out, or before the first answer, nothing is known and nothing shows;
  // - UX-I18N-07: the account's one language, so a change made on another device shows here. A fresh sign-in already
  //   reconciled it, and while the first setup still has to ask (UX-SETUP-08) it is not shown over the one picked there.
  const sessionToken = session?.token ?? null;
  const reconciledToken = useRef<string | null>(null);
  /** The account read of the signed-in session, for the app's manual refresh (PAR-REFRESH-01); null signed out. */
  const refreshAccount = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    setAccess(null);
    if (!sessionToken) return;
    let live = true;
    const refresh = async (language: boolean) => {
      let user: User;
      try {
        user = (await getMe(sessionToken)).user;
      } catch (error) {
        // Never reached the server (the device's network, e.g. back from sleep before it reconnects): info, not a
        // reported warning (REL-LOG-06); the next return to the front reads again.
        log[isNetworkFailure(error) ? "info" : "warn"]("account.refresh_failed", { message: errorMessage(error) });
        return;
      }
      if (!live) return;
      setAccess(user.access ?? null);
      log.info("account.access", { state: user.access?.state ?? null });
      if (!language || (await languageLeftToSetup())) return;
      await accountLanguage.applyAccountLanguage(sessionToken, user);
    };
    void refresh(reconciledToken.current !== sessionToken);
    reconciledToken.current = null;
    refreshAccount.current = () => refresh(true);
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") void refresh(true);
    });
    return () => {
      live = false;
      refreshAccount.current = null;
      subscription.remove();
    };
  }, [sessionToken, accountLanguage, languageLeftToSetup]);

  const signIn = useCallback(
    async (next: ShellAuthSession) => {
      await stores.sessionStore.write(next);
      setSignInNotice(null);
      const keyOwnerId = await stores.keptKeyOwnerStore.read();
      if (!keepsKeyOnSignIn({ keyOwnerId, signedInUserId: next.user.id })) {
        log.info("kept_key_dropped", { reason: "other_account" });
        await stores.libraryKeyStore.clear();
      }
      await stores.keptKeyOwnerStore.forget();
      // UX-I18N-07: before setup, the language picked before signing in meets the account's (asked when they differ);
      // during the first setup, the setup asks right after this sign-in (UX-SETUP-08, `./setup-flow`).
      if (await languageLeftToSetup()) log.info("account_language.left_to_setup");
      else await accountLanguage.reconcileAfterSignIn(next.token);
      reconciledToken.current = next.token;
      setLibraryKey(await stores.libraryKeyStore.get());
      setSession(next);
    },
    [stores, accountLanguage, languageLeftToSetup]
  );

  const saveLibraryKey = useCallback(
    async (key: string) => {
      await stores.libraryKeyStore.set(key);
      await stores.libraryKeyStore.acknowledge();
      setLibraryKey(key);
    },
    [stores]
  );

  const signOut = useCallback(async () => {
    if (sessionToken) await logout(sessionToken).catch(() => undefined);
    setSignInNotice(null);
    await clearLocal("signOut");
  }, [sessionToken, clearLocal]);

  return {
    booting,
    session,
    libraryKey,
    access,
    signInNotice,
    signIn,
    saveLibraryKey,
    signOut,
    rejectSession,
    forgetLibraryKey,
    refreshAccount,
  };
};
