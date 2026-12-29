import { keepsKeyOnSignIn, keyAfterSignedOut, type SignedOutReason } from "@space/shared/keptLibraryKey";
import type { AccountUser } from "../account";

/** One secret kept on disk, sealed by the operating system (`createSecretFile` of `@space/desktop-platform/secret-file`). */
export type SecretFile = { read(): Promise<string | null>; write(value: string): Promise<void>; remove(): void };

/** Who is signed in, and whose library key stayed after the server refused their session (only that account gets it back). */
export type AccountState = { user: AccountUser | null; keyOwnerId: string | null };

export type AccountSecretsDeps = {
  session: SecretFile;
  libraryKey: SecretFile;
  state: () => AccountState;
  /** The in-memory state changes at once; resolves once it is durable. */
  saveState: (state: AccountState) => Promise<void>;
  log: (line: string) => void;
};

/**
 * The session token and the library key a desktop app's main process keeps, and what a sign-in or a sign-out does to
 * them. Both are read once when the store opens (`safeStorage` decrypts asynchronously) and served from memory.
 */
export const openAccountSecrets = async (deps: AccountSecretsDeps) => {
  let token = await deps.session.read();
  let libraryKey = await deps.libraryKey.read();
  const dropKey = () => {
    deps.libraryKey.remove();
    libraryKey = null;
  };
  return {
    token: () => token,
    libraryKey: () => libraryKey,
    async signIn(user: AccountUser, sessionToken: string) {
      if (!keepsKeyOnSignIn({ keyOwnerId: deps.state().keyOwnerId, signedInUserId: user.id })) {
        deps.log("[store] kept library key belongs to another account: dropped");
        dropKey();
      }
      await deps.session.write(sessionToken);
      token = sessionToken;
      await deps.saveState({ user, keyOwnerId: null });
    },
    /**
     * Forgets the session. The library key goes too on a Sign out, but stays after a refused session, remembered as
     * that account's.
     */
    async signOut(reason: SignedOutReason) {
      const keepKey = keyAfterSignedOut(reason) === "keep" && libraryKey !== null;
      deps.session.remove();
      token = null;
      if (!keepKey) dropKey();
      const { user, keyOwnerId } = deps.state();
      deps.log(`[store] signed out (${reason}), library key ${keepKey ? "kept" : "forgotten"}`);
      await deps.saveState({ user: null, keyOwnerId: keepKey ? (user?.id ?? keyOwnerId) : null });
    },
    async setLibraryKey(keyBase64: string) {
      await deps.libraryKey.write(keyBase64);
      libraryKey = keyBase64;
      const { user, keyOwnerId } = deps.state();
      if (keyOwnerId !== null) await deps.saveState({ user, keyOwnerId: null });
    },
    /** After the account's library was erased (PRIV-KEY-01): the key opens nothing any more. */
    clearLibraryKey() {
      dropKey();
      deps.log("[store] library key forgotten (library erased)");
    },
  };
};

export type AccountSecrets = Awaited<ReturnType<typeof openAccountSecrets>>;
