import { durableStorage } from "@space/mobile-shell/durable-storage";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, getMe, isSessionRejected, login as apiLogin, logout as apiLogout, type LoginDevice, User } from "@space/shared/api";
import { isNetworkFailure } from "@space/shared/signInError";
import { keepsKeyOnSignIn, keyAfterSignedOut, type SignedOutReason } from "@space/shared/keptLibraryKey";
import { LibraryDb } from "../lib/libraryDb";
import { scopeLogger } from "@space/mobile-shell/logger";
import { forgetKnownSessions } from "../lib/pairing/deviceWatch";
import { clearPlayStartWarm } from "../lib/playback/playStartCache";
import { clearLibraryKey, keptKeyOwnerStore } from "../lib/onboarding";
import { publishSiblingStatus } from "@space/mobile-shell/sibling";

const log = scopeLogger("auth");

const TOKEN_KEY = "sf_auth_token";
const USER_KEY = "sf_auth_user";

export type AuthContextValue = {
  user: User | null;
  token: string | null;
  loading: boolean;
  /** `device`: the name and type the account's device list shows for this session (ACCT-DEV-01). */
  login: (email: string, password: string, code?: string, device?: LoginDevice) => Promise<void>;
  /** Starts a session from a token the API already issued (device pairing), persisted exactly like `login`. */
  setSession: (token: string, user: User) => Promise<void>;
  /** The user's own Sign out forgets the library key; a session the server refused keeps it (#1361). */
  logout: (reason: SignedOutReason) => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (user: User | null) => void;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/**
 * A key kept from a refused session goes back only to its account (PRIV-KEY-03): another account signing in on this
 * phone or TV drops it before its session starts, and the owner is forgotten either way.
 */
const dropKeptKeyOfAnotherAccount = async (signedInUserId: string) => {
  const keyOwnerId = await keptKeyOwnerStore.read().catch(() => null);
  if (!keepsKeyOnSignIn({ keyOwnerId, signedInUserId })) {
    log.info("kept_key_dropped", { reason: "other_account" });
    await clearLibraryKey().catch(() => undefined);
  }
  await keptKeyOwnerStore.forget().catch(() => undefined);
};

const loadStoredUser = async () => {
  const raw = await durableStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
};

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUserState] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // The token the current session was started with; a late `/auth/me` answer for a token that has since been
  // replaced (login) or dropped (logout) must not resurrect the old session.
  const sessionTokenRef = useRef<string | null>(null);
  // `logout` reads the user through this ref, not as a dependency: every `/auth/me` answer is a new user object, and a
  // `logout` (and so `refresh`) whose identity followed it re-ran every effect keyed on them. The player's "re-read
  // the account after a failed open" effect then called `/auth/me` in a loop until the API rate limit refused the
  // session (prod, 2026-12-09).
  const userRef = useRef<User | null>(user);
  userRef.current = user;

  const persistUser = useCallback(async (next: User | null) => {
    if (!next) {
      await durableStorage.removeItem(USER_KEY);
      return;
    }
    await durableStorage.setItem(USER_KEY, JSON.stringify(next));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const storedToken = await durableStorage.getItem(TOKEN_KEY);
    const storedUser = await loadStoredUser();
    if (!storedToken) {
      sessionTokenRef.current = null;
      setUserState(null);
      setToken(null);
      setLoading(false);
      log.info("load.no_token");
      return;
    }
    sessionTokenRef.current = storedToken;
    setToken(storedToken);

    // The server check only confirms or rejects the saved session. With a saved user the app can render from
    // its local copy right away, so the check runs behind the first paint instead of holding it (and, with
    // the API unreachable, holding it for as long as the request stalls).
    const validate = async () => {
      try {
        const res = await getMe(storedToken);
        if (sessionTokenRef.current !== storedToken) return;
        setUserState(res.user);
        await persistUser(res.user);
      } catch (err) {
        // Never reached the server (the device's network, e.g. back from sleep before it reconnects): info, not a
        // reported error (REL-LOG-06); the session is kept below either way.
        log[isNetworkFailure(err) ? "info" : "error"]("load.failed", { error: err instanceof Error ? err.message : String(err) });
        if (sessionTokenRef.current !== storedToken) return;
        if (isSessionRejected(err)) {
          sessionTokenRef.current = null;
          setToken(null);
          setUserState(null);
          await durableStorage.removeItem(TOKEN_KEY);
          await durableStorage.removeItem(USER_KEY);
          // The refused session keeps the key (`keyAfterSignedOut`), for its own account only.
          if (storedUser?.id) await keptKeyOwnerStore.write(storedUser.id).catch(() => undefined);
        } else {
          // Offline / server down: keep the stored session so downloads stay playable.
          log.info("load.offline_keep_session", { hasUser: Boolean(storedUser) });
        }
      }
    };

    if (storedUser) {
      setUserState(storedUser);
      setLoading(false);
      await validate();
      return;
    }
    try {
      await validate();
    } finally {
      setLoading(false);
    }
  }, [persistUser]);

  useEffect(() => {
    void load();
  }, [load]);

  // Parrot on this phone offers "Continue with your Badger account" only while a session is held here (ACCT-PAIR-07):
  // the native status store gets the account (never the token) and loses it with the session.
  const sessionUserId = token ? user?.id ?? null : null;
  const sessionEmail = token ? user?.email ?? null : null;
  useEffect(() => {
    if (loading) return;
    void publishSiblingStatus(sessionUserId && sessionEmail ? { email: sessionEmail, userId: sessionUserId } : null);
  }, [loading, sessionUserId, sessionEmail]);

  const login = useCallback(
    async (email: string, password: string, code?: string, device?: LoginDevice) => {
      log.info("login.start");
      const response = await apiLogin(email, password, code, undefined, device);
      await dropKeptKeyOfAnotherAccount(response.user.id);
      sessionTokenRef.current = response.token;
      setToken(response.token);
      setUserState(response.user);
      await durableStorage.setItem(TOKEN_KEY, response.token);
      await persistUser(response.user);
      log.info("login.success", { userId: response.user?.id ?? null });
    },
    [persistUser]
  );

  const setSession = useCallback(
    async (nextToken: string, nextUser: User) => {
      log.info("setSession.start");
      await dropKeptKeyOfAnotherAccount(nextUser.id);
      sessionTokenRef.current = nextToken;
      setToken(nextToken);
      setUserState(nextUser);
      await durableStorage.setItem(TOKEN_KEY, nextToken);
      await persistUser(nextUser);
      log.info("setSession.success", { userId: nextUser.id ?? null });
    },
    [persistUser]
  );

  const logout = useCallback(async (reason: SignedOutReason) => {
    const key = keyAfterSignedOut(reason);
    log.info("logout", { reason, key });
    if (token) {
      await apiLogout(token).catch(() => undefined);
    }
    // Whose key a refused session keeps; the saved user covers a session whose state has not caught up yet.
    const ownerId = userRef.current?.id ?? (await loadStoredUser().catch(() => null))?.id ?? null;
    sessionTokenRef.current = null;
    setToken(null);
    setUserState(null);
    await durableStorage.removeItem(TOKEN_KEY);
    await durableStorage.removeItem(USER_KEY);
    await forgetKnownSessions().catch(() => undefined);
    await LibraryDb.clearLocalCache().catch(() => undefined);
    if (key === "clear") {
      await clearLibraryKey().catch(() => undefined);
      await keptKeyOwnerStore.forget().catch(() => undefined);
    } else if (ownerId) {
      await keptKeyOwnerStore.write(ownerId).catch(() => undefined);
    }
    clearPlayStartWarm();
  }, [token]);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const res = await getMe(token);
      setUserState(res.user);
      await persistUser(res.user);
    } catch (error) {
      log.warn("refresh.failed", { status: error instanceof ApiError ? error.status : null, error: error instanceof Error ? error.message : String(error) });
      if (error instanceof ApiError && error.status === 401) {
        await logout("sessionRejected");
      }
    }
  }, [logout, persistUser, token]);

  const setUser = useCallback(
    (next: User | null) => {
      setUserState(next);
      void persistUser(next);
    },
    [persistUser]
  );

  const value = useMemo(
    () => ({ user, token, loading, login, setSession, logout, refresh, setUser }),
    [user, token, loading, login, setSession, logout, refresh, setUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("AUTH_CONTEXT_MISSING");
  }
  return value;
};
