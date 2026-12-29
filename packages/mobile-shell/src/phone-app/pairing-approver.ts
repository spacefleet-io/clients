// A phone app approves a new device (ACCT-PAIR-01, ACCT-PAIR-02) with the shared approver (`../pairing-approve`). For an
// app without push: it has no push device id to send, so there is no "new device" notice to skip.
import { approvePairing, denyPairing, lookupPairing } from "@space/shared/api";
import type { SpaceAppId } from "@space/shared/appScope";
import type { PairingDeps } from "../pairing-approve";
import { pairingCheckDeps } from "../pairing-approve/checkDeps";
import { requireDeviceUnlock } from "../pairing-approve/deviceUnlock";

export const phoneApproverDeps = (app: SpaceAppId, getLibraryKey: () => Promise<string | null>): PairingDeps => ({
  lookup: lookupPairing,
  approve: (token, requestId, sealedKey, password) => approvePairing(token, requestId, sealedKey, undefined, password),
  deny: denyPairing,
  getLibraryKey,
  requireUnlock: requireDeviceUnlock,
  now: () => Date.now(),
  // sf-pair-v2 (PRIV-PAIR-01, PRIV-PAIR-02): the key probe check and the random-number exchange.
  ...pairingCheckDeps(app),
});
