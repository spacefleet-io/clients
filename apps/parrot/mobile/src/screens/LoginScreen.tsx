// Parrot's sign-in on the phone and the TV: the shared phone one (`@space/mobile-shell/phone-app/sign-in-screen`), with
// Parrot's name, pairing and session.
import React from "react";
import { PhoneSignInScreen, type PhoneSignInScreenProps } from "@space/mobile-shell/phone-app/sign-in-screen";
import { setParrotLanguage } from "../lib/i18n";
import { PARROT_APP } from "../lib/phoneApp";
import { createParrotCompletionDeps, createParrotPairingClient, PARROT_PAIRING_LOG_TAG } from "../setup/pairing";
import { useSession } from "../state/session";
import { SiblingOffer } from "./SiblingOffer";

const PAIRING = { logTag: PARROT_PAIRING_LOG_TAG, createClient: createParrotPairingClient, completionDeps: createParrotCompletionDeps };

export const LoginScreen = ({ onPaired, onBack }: Pick<PhoneSignInScreenProps, "onPaired" | "onBack">) => {
  const { signIn, signInNotice } = useSession();
  return (
    <PhoneSignInScreen
      app={PARROT_APP}
      pairing={PAIRING}
      setLanguage={setParrotLanguage}
      signIn={signIn}
      sessionRejected={signInNotice === "sessionRejected"}
      // ACCT-PAIR-07: Badger signed in on this phone offers its account; nothing when it is not.
      siblingOffer={<SiblingOffer onPaired={onPaired ?? (async () => undefined)} />}
      onPaired={onPaired}
      onBack={onBack}
    />
  );
};
