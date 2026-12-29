// "Get the key from another device" on the key screen (ACCT-PAIR-01): the shared phone panel, for Parrot.
import React from "react";
import { PhoneKeyPairingPanel } from "@space/mobile-shell/phone-app/key-pairing-panel";
import { useSession } from "../state/session";
import { createParrotCompletionDeps, createParrotPairingClient, PARROT_PAIRING_LOG_TAG } from "../setup/pairing";

export const KeyPairingPanel = ({ onKeySaved }: { onKeySaved: () => void }) => {
  const { session, saveLibraryKey } = useSession();
  return (
    <PhoneKeyPairingPanel
      app={{ id: "parrot", name: "Parrot" }}
      pairing={{ logTag: PARROT_PAIRING_LOG_TAG, createClient: createParrotPairingClient, completionDeps: createParrotCompletionDeps }}
      token={session?.token ?? null}
      saveLibraryKey={saveLibraryKey}
      onKeySaved={onKeySaved}
    />
  );
};
