import { getLibraryMeta, getLibraryMetaForKeyStep, resetLibrary } from "@space/shared/api";
import type { SpaceAppId } from "@space/shared/appScope";
import { keyStepMetaReadLine } from "@space/shared/keyStepMetaRead";
import { generateLibraryKeyWords } from "@space/shared/libraryKeyWords";
import type { CreateKeyResult } from "../account";
import { checkKeyAgainstAccount, type AccountKeyResult } from "../accountKeyCheck";
import { checkKeptLibraryKey } from "../libraryKeptKey";
import type { LibraryKeyEraseOutcome } from "../libraryKeyErase";
import { eraseAccountLibrary } from "./libraryErase";
import { makeAccountKey } from "./makeAccountKey";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type LibraryKeysDeps = {
  /** The library apps a key is tried on when the account has no probe: the asking app's own first. */
  appIds: readonly [SpaceAppId, ...SpaceAppId[]];
  token: () => string | null;
  keptKey: () => string | null;
  /** The language a new key's 12 words are written in. */
  language: () => Parameters<typeof generateLibraryKeyWords>[0];
  /** An app's library opened with the key: null when there is none, throws `DECRYPT_FAILED` on a wrong key. */
  fetchSnapshot: (input: { token: string; keyBase64: string; appId: SpaceAppId }) => Promise<unknown>;
  decryptProbe: (key: string, probe: string) => Promise<unknown>;
  /** Publishes the app's first, empty library with the key, which writes the account's key probe (PRIV-KEY-01). */
  claimAccount: (token: string, key: string) => Promise<void>;
  /** Keeps a checked key on this computer. */
  keepKey: (key: string) => Promise<void>;
  /** Forgets this computer's key and everything kept under it; setup goes back to the key step. */
  forgetKeyHere: () => Promise<void>;
  log: (line: string) => void;
  fail: (line: string) => void;
};

/**
 * PRIV-KEY-01: the account's one library key, as a desktop app's main process handles it: checked before it is kept,
 * made for a new account, forgotten when it is no longer the account's, erased with the whole vault.
 */
export const createLibraryKeys = (deps: LibraryKeysDeps) => {
  const { appIds, log, fail } = deps;
  /** UX-KEY-02: every key-step meta read is logged as one anonymous line (outcome, time, attempts, why it failed). */
  const readKeyProbe = async (token: string) =>
    (await getLibraryMetaForKeyStep(token, appIds[0], { onRead: (read) => (read.outcome === "ok" ? log : fail)(keyStepMetaReadLine(read)) })).keyProbe ?? null;

  /** Whether the key is the account's. Keeps nothing, except that an account with no key at all is claimed with it. */
  const verify = (token: string, key: string): Promise<AccountKeyResult> =>
    checkKeyAgainstAccount(key, {
      appIds,
      fetchSnapshot: (appId) => deps.fetchSnapshot({ token, keyBase64: key, appId }),
      fetchKeyProbe: () => readKeyProbe(token),
      decryptProbe: deps.decryptProbe,
      claimAccount: (claimed) => deps.claimAccount(token, claimed),
      log,
      fail,
    });

  /** A key typed in, or handed over by another device while signed in: checked, then kept. */
  const check = async (raw: string): Promise<AccountKeyResult> => {
    const token = deps.token();
    if (!token) return { ok: false, error: "network", message: "not signed in" };
    const key = raw.replace(/\s+/g, "");
    const verdict = await verify(token, key);
    if (!verdict.ok) return verdict;
    await deps.keepKey(key);
    return { ok: true };
  };

  /**
   * The key step's first question (UX-KEY-01): an account with no library and no key probe gets a new key's words to
   * show; nothing is kept until the user has written it down and `check` claims the account with it.
   */
  const create = async (): Promise<CreateKeyResult> => {
    const token = deps.token();
    if (!token) return { ok: false, error: "network", message: "not signed in", errorClass: "session" };
    const newKey = generateLibraryKeyWords(deps.language());
    return makeAccountKey(newKey, {
      appIds,
      fetchSnapshot: (appId) => deps.fetchSnapshot({ token, keyBase64: newKey.keyBase64, appId }),
      fetchKeyProbe: () => readKeyProbe(token),
      log,
      fail,
    });
  };

  /** At launch: a kept key that is no longer the account's (the vault was erased from any app or device) is forgotten. */
  const forgetStale = async (token: string) => {
    const key = deps.keptKey();
    if (!key) return;
    const verdict = await checkKeptLibraryKey(key, {
      readKeyProbe: async () => (await getLibraryMeta(token, appIds[0])).keyProbe ?? null,
      decryptProbe: deps.decryptProbe,
      // An account from before key probes: the key is the account's when it opens any app's library.
      opensAccountLibrary: async (keyBase64) => {
        let found = false;
        for (const appId of appIds) {
          try {
            if (await deps.fetchSnapshot({ token, keyBase64, appId })) return true;
          } catch (error) {
            if (errorText(error) !== "DECRYPT_FAILED") throw error;
            found = true;
          }
        }
        return found ? false : null;
      },
      log,
    });
    // The answer may come long after the app opened: another account, or another key, may be here by now.
    if (verdict === "stale" && deps.token() === token && deps.keptKey() === key) await deps.forgetKeyHere();
  };

  /** The key step's last resort: the account's whole vault is erased (every app, every profile), then this computer's key. */
  const erase = async (password: unknown, twoFactorCode: unknown): Promise<LibraryKeyEraseOutcome> => {
    const token = deps.token();
    if (!token) return { status: "failed", reason: "other", message: "not signed in" };
    return eraseAccountLibrary(String(password ?? ""), typeof twoFactorCode === "string" ? twoFactorCode : undefined, {
      reset: (pass, code) => resetLibrary(token, pass, code),
      clearLocal: deps.forgetKeyHere,
      log,
      fail,
    });
  };

  return { verify, check, create, forgetStale, erase };
};

export type LibraryKeys = ReturnType<typeof createLibraryKeys>;
