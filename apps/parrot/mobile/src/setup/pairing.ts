// Parrot as a new device in pairing (ACCT-PAIR-01, UX-SETUP-06): the shared phone pairing
// (`@space/mobile-shell/phone-app/pairing`) under Parrot's name, library and key store.
import { createPhonePairing } from "@space/mobile-shell/phone-app/pairing";
import { keptKeyOwnerStore, libraryKeyStore } from "../lib/stores";

export const {
  logTag: PARROT_PAIRING_LOG_TAG,
  createClient: createParrotPairingClient,
  completionDeps: createParrotCompletionDeps,
} = createPhonePairing({ id: "parrot", name: "Parrot", stores: { libraryKeyStore, keptKeyOwnerStore } });
