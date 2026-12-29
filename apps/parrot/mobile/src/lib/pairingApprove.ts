// Parrot's phone approves a new device with the shared phone approver (ACCT-PAIR-01, ACCT-PAIR-02), and signs Badger in
// on the same phone (ACCT-PAIR-07).
import { approvePairingLocal, denyPairing, lookupPairing } from "@space/shared/api";
import type { PairingDeps } from "@space/mobile-shell/pairing-approve";
import type { SiblingApproveDeps } from "@space/pairing-crypto";
import { phoneApproverDeps } from "@space/mobile-shell/phone-app/pairing-approver";

export const createParrotPairingDeps = (getLibraryKey: () => Promise<string | null>): PairingDeps => phoneApproverDeps("parrot", getLibraryKey);

/**
 * Badger on this phone asks to sign in with Parrot's account (ACCT-PAIR-07): the API is told only to approve; the key,
 * sealed to Badger, goes back over the local channel. No unlock: the user answered on this unlocked phone.
 */
export const createParrotSiblingDeps = (getLibraryKey: () => Promise<string | null>): SiblingApproveDeps => ({
  lookup: lookupPairing,
  approveLocal: (token, requestId) => approvePairingLocal(token, requestId),
  deny: denyPairing,
  getLibraryKey,
  now: () => Date.now(),
});
