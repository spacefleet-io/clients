import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createSecretFile, secretSafeStorage, taggedSecretFormat, writeFileDurably } from "@space/desktop-platform/secret-file";
import type { AccountUser } from "../account";
import { openAccountSecrets, type AccountSecrets, type AccountState } from "../account-main/secrets";
import { createSaveChain, type SaveChain } from "../saveChain";
import { DESKTOP_SETUP_STEPS, type DesktopSetupState } from "../start/state";

/** What every app keeps in its settings file; an app's own settings (`Extra`) lie beside these fields. */
type StoredState = AccountState & {
  version: 1;
  setup: DesktopSetupState;
  autoUpdate: boolean;
};

/**
 * What a desktop app keeps in `<userData>/<app>.json` (the setup answers, who is signed in, whose library key stayed
 * after the server refused their session, the automatic-updates setting and the app's own ones; never the token or the
 * key), plus the two secrets (session token, library key), each in its own `<name>.secret` file sealed by the operating
 * system's protected storage. When the secrets are written and dropped is `openAccountSecrets`.
 *
 * Each setter changes the in-memory value at once; it resolves once the file is durable and rejects if it cannot be
 * written.
 */
export type AccountStore<Extra extends object = Record<never, never>> = AccountSecrets & {
  readonly setup: DesktopSetupState;
  readonly user: AccountUser | null;
  /** REL-UPD-01: install new versions automatically (the default). */
  readonly autoUpdate: boolean;
  /** The app's own settings. */
  readonly extra: Extra;
  setAutoUpdate(enabled: boolean): Promise<void>;
  setExtra(patch: Partial<Extra>): Promise<void>;
  updateSetup(patch: Partial<DesktopSetupState>): Promise<void>;
  /** The settings writes still queued: a quit waits for them (PAR-PL-05). */
  readonly writes: Pick<SaveChain, "pending" | "idle">;
};

export const openAccountStore = async <Extra extends object = Record<never, never>>(input: {
  dir: string;
  /** The settings file's name (`parrot.json`). */
  file: string;
  defaultSetup: () => DesktopSetupState;
  /** The app's own settings out of the stored file ({} when there is none), each value checked. */
  readExtra: (stored: Record<string, unknown>) => Extra;
  /** Brings setup answers stored by an older version up to date, before the defaults fill the gaps. */
  migrateSetup?: (stored: Record<string, unknown>) => Record<string, unknown>;
  /** Electron's. */
  safeStorage: Parameters<typeof secretSafeStorage>[0];
  log: (line: string) => void;
}): Promise<AccountStore<Extra>> => {
  const statePath = join(input.dir, input.file);
  const sealed = secretSafeStorage(input.safeStorage);
  const secretFile = (name: "session" | "library-key") =>
    createSecretFile({
      path: join(input.dir, `${name}.secret`),
      format: taggedSecretFormat,
      safeStorage: sealed,
      log: input.log,
      label: `store ${name}`,
    });

  const readState = (): { state: StoredState; extra: Extra } => {
    try {
      const parsed = JSON.parse(readFileSync(statePath, "utf8")) as Partial<StoredState> & Record<string, unknown>;
      const storedSetup: Record<string, unknown> = parsed.setup ?? {};
      const setup: DesktopSetupState = { ...input.defaultSetup(), ...(input.migrateSetup?.(storedSetup) ?? storedSetup) };
      if (!DESKTOP_SETUP_STEPS.includes(setup.step)) setup.step = "language";
      return {
        state: {
          version: 1,
          setup,
          user: parsed.user?.id ? parsed.user : null,
          keyOwnerId: typeof parsed.keyOwnerId === "string" ? parsed.keyOwnerId : null,
          // A file from before REL-UPD-01 has no answer: automatic updates are on.
          autoUpdate: parsed.autoUpdate !== false,
        },
        extra: input.readExtra(parsed),
      };
    } catch {
      return { state: { version: 1, setup: input.defaultSetup(), user: null, keyOwnerId: null, autoUpdate: true }, extra: input.readExtra({}) };
    }
  };
  let { state, extra } = readState();
  /**
   * The settings writes, one at a time in call order, off the event loop (PERF-TIME-02: a sync fsync froze Electron
   * main for seconds while an upload filled the page cache). Each write carries the state at its call.
   */
  const writes = createSaveChain();
  const save = (): Promise<void> => {
    const body = `${JSON.stringify({ ...state, ...extra }, null, 2)}\n`;
    return writes.run(() => writeFileDurably(statePath, body));
  };
  const secrets = await openAccountSecrets({
    session: secretFile("session"),
    libraryKey: secretFile("library-key"),
    state: () => state,
    saveState: (account) => {
      state = { ...state, ...account };
      return save();
    },
    log: input.log,
  });

  return {
    get setup() {
      return state.setup;
    },
    get user() {
      return state.user;
    },
    get autoUpdate() {
      return state.autoUpdate;
    },
    get extra() {
      return extra;
    },
    setAutoUpdate(enabled) {
      state = { ...state, autoUpdate: enabled };
      return save();
    },
    setExtra(patch) {
      extra = { ...extra, ...patch };
      return save();
    },
    updateSetup(patch) {
      state = { ...state, setup: { ...state.setup, ...patch } };
      return save();
    },
    ...secrets,
    writes,
  };
};
