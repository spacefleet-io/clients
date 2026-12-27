/**
 * ACCT-DEV-05: where Badger and Parrot keep what a signed-in device cannot lose (the session, the key's acknowledgement,
 * the setup progress, the language). On the Apple TV AsyncStorage writes to the Caches folder, the only file storage
 * tvOS gives an app, and tvOS may empty it whenever it wants room: a TV signed in days ago then asked to sign in
 * again. There these few small values live in the Keychain, which tvOS never empties and which outlives a reinstall
 * (as the library key already does). Everywhere else this is AsyncStorage itself.
 *
 * A value an older version left in AsyncStorage moves to the Keychain the first time it is read. Not for large or
 * reloadable data: libraries, caches and histories stay on files.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import type { LibraryKeyKeychain } from "./libraryKey";
import { scopeLogger } from "./logger";

const log = scopeLogger("durable-storage");

export type DurableStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

/** Prefixed, so no storage key can ever land on the library key's own Keychain entry. */
const serviceOf = (key: string) => `durable.${key}`;

export const createDurableStorage = (input: {
  /** Asked at each use: a keychain that cannot load is a failed read or write, which AsyncStorage then covers. */
  keychain: () => LibraryKeyKeychain;
  asyncStorage: DurableStorage;
}): DurableStorage => {
  const { asyncStorage } = input;
  // One operation at a time per key: a read that moves an old value must not overwrite a value set meanwhile.
  const tails = new Map<string, Promise<unknown>>();
  const inTurn = <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const result = (tails.get(key) ?? Promise.resolve()).then(run);
    tails.set(
      key,
      result.catch(() => undefined)
    );
    return result;
  };

  /** Keychain, then no AsyncStorage copy; refused by the Keychain, AsyncStorage and no older Keychain value over it. */
  const write = async (key: string, value: string) => {
    const service = serviceOf(key);
    try {
      await input.keychain().setGenericPassword("durable", value, { service });
    } catch (error) {
      log.warn("write_failed", { key, message: String(error) });
      await asyncStorage.setItem(key, value);
      await forget(key);
      return;
    }
    await asyncStorage.removeItem(key);
  };

  const forget = async (key: string) => {
    try {
      await input.keychain().resetGenericPassword({ service: serviceOf(key) });
    } catch (error) {
      // Never thrown: a sign-out goes on to forget the library key after this.
      log.warn("remove_failed", { key, message: String(error) });
    }
  };

  return {
    getItem: (key) =>
      inTurn(key, async () => {
        try {
          const entry = await input.keychain().getGenericPassword({ service: serviceOf(key) });
          if (entry) return entry.password;
        } catch (error) {
          log.warn("read_failed", { key, message: String(error) });
          return asyncStorage.getItem(key);
        }
        const old = await asyncStorage.getItem(key);
        if (old !== null) {
          log.info("moved", { key });
          await write(key, old);
        }
        return old;
      }),
    setItem: (key, value) => inTurn(key, () => write(key, value)),
    removeItem: (key) =>
      inTurn(key, async () => {
        await forget(key);
        await asyncStorage.removeItem(key);
      }),
  };
};

const appleTvStorage = createDurableStorage({
  // Loaded on the Apple TV only: nothing else here needs the native keychain.
  keychain: () => require("react-native-keychain") as LibraryKeyKeychain,
  asyncStorage: AsyncStorage,
});

const deviceStorage = (): DurableStorage => (Platform.OS === "ios" && Platform.isTV ? appleTvStorage : AsyncStorage);

/** This device's durable storage; the platform is read at each call. */
export const durableStorage: DurableStorage = {
  getItem: (key) => deviceStorage().getItem(key),
  setItem: (key, value) => deviceStorage().setItem(key, value),
  removeItem: (key) => deviceStorage().removeItem(key),
};
