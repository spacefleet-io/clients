// A phone app as a new device in pairing (ACCT-PAIR-01, UX-SETUP-06): the phone shows a QR code and a short code, a
// signed-in app approves it, and the approval brings both the session and the library key. The flow, the key check and
// the completion are `../pairing`; the app gives its name, its library and its stores.
import { createPairingClientCore } from "@space/pairing-crypto";
import { getApiBaseUrl } from "@space/shared/api";
import type { SpaceAppId } from "@space/shared/appScope";
import { decryptBase64ToBytes } from "../libraryEnvelope";
import { scopeLogger } from "../logger";
import { createPairingCompletionDeps, type PairingCompletionDeps } from "../pairing";
import { currentPhoneDeviceName, type PhonePairingAppName } from "../pairing-device";
import type { PhoneAppStores } from "./stores";

export type PhoneAppPairing = {
  logTag: string;
  /** `sessionToken`: key mode, the signed-in phone asks only for the library key with its own session (its key screen). */
  createClient: (sessionToken?: () => string | null) => ReturnType<typeof createPairingClientCore>;
  /** `keepSession`: key mode, a refused key never signs this phone out. */
  completionDeps: (setSession: PairingCompletionDeps["setSession"], keepSession?: boolean) => PairingCompletionDeps;
};

export const createPhonePairing = (app: {
  id: SpaceAppId;
  name: PhonePairingAppName;
  stores: Pick<PhoneAppStores, "libraryKeyStore" | "keptKeyOwnerStore">;
}): PhoneAppPairing => {
  const logTag = `${app.id}.pairing`;
  const log = scopeLogger(logTag);
  return {
    logTag,
    createClient: (sessionToken) =>
      createPairingClientCore({
        // The approver reads "Parrot on Parrot (Pixel 8) wants to sign in"; the session is `parrot-mobile` (ACCT-PAIR-05).
        appId: app.id,
        getApiBaseUrl,
        deviceType: "mobile",
        deviceName: () => currentPhoneDeviceName(app.name),
        fallbackDeviceName: `${app.name} (phone)`,
        sessionToken,
        // Long polls: one request held open by the API instead of one every few seconds.
        pollWaitSeconds: 25,
        log: (message, extra) => log.info(message, extra),
      }),
    completionDeps: (setSession, keepSession = false) =>
      createPairingCompletionDeps({
        library: app.id,
        decrypt: decryptBase64ToBytes,
        logTag,
        // The paired key is the signing-in account's own, so no kept key from a rejected session competes with it.
        setStoredLibraryKey: async (key) => {
          await app.stores.libraryKeyStore.set(key);
          await app.stores.keptKeyOwnerStore.forget();
        },
        setLibraryKeyAcknowledged: () => app.stores.libraryKeyStore.acknowledge(),
        setSession,
        keepSession,
      }),
  };
};
