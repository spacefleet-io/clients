// What a phone app keeps of the account between two starts. The key is the account's one library key, kept under the
// same keychain service in every app (PLAT-SUITE-02); on Android each app has its own keychain, so each asks once.
import * as Keychain from "react-native-keychain";
import type { SpaceAppId } from "@space/shared/appScope";
import { durableStorage } from "../durableStorage";
import { createKeptKeyOwnerStore, createLibraryKeyStore } from "../libraryKey";
import { createAsyncStorageAuthSessionStore } from "../services/auth";
import { createPhoneSetupStore } from "../setup/phoneSetup";

export const createPhoneAppStores = (app: SpaceAppId) => ({
  sessionStore: createAsyncStorageAuthSessionStore({ asyncStorage: durableStorage, key: `${app}.session` }),
  libraryKeyStore: createLibraryKeyStore({ keychain: Keychain, asyncStorage: durableStorage }),
  /** How far the first-setup walkthrough got on this phone (UX-SETUP-06/07). */
  setupStore: createPhoneSetupStore({ asyncStorage: durableStorage, key: `${app}.setup` }),
  /**
   * Whose library key stayed on the phone after the server rejected their session: only that account gets it back at
   * the next sign-in. A key a pairing just brought belongs to the account signing in, so storing one forgets the owner.
   */
  keptKeyOwnerStore: createKeptKeyOwnerStore({ asyncStorage: durableStorage, key: `${app}.libraryKeyOwner` }),
});

export type PhoneAppStores = ReturnType<typeof createPhoneAppStores>;
