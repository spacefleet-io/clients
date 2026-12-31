// Parrot's library key step (UX-KEY-01, UX-SETUP-06): the shared phone one (`@space/mobile-shell/phone-app/library-key`),
// in the setup's key step and on its own after a sign-out once setup is done.
import React from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { PhoneLibraryKeyStep, type PhoneLibraryKeyStepProps } from "@space/mobile-shell/phone-app/library-key";
import { claimAccountKey } from "../lib/library";
import { PARROT_APP } from "../lib/phoneApp";
import { useSession } from "../state/session";
import { useSignOut } from "../state/useSignOut";
import { KeyPairingPanel } from "./PairingPanel";

export const ParrotLibraryKeyStep = (props: Pick<PhoneLibraryKeyStepProps, "step" | "total" | "header" | "onLanguage" | "onKeySaved">) => {
  const { session, saveLibraryKey } = useSession();
  const signOut = useSignOut();
  return (
    <PhoneLibraryKeyStep
      {...props}
      app={PARROT_APP}
      token={session?.token ?? null}
      saveLibraryKey={saveLibraryKey}
      claimAccountKey={claimAccountKey}
      signOut={signOut}
      renderOtherDevice={(onKeySaved) => <KeyPairingPanel onKeySaved={onKeySaved} />}
    />
  );
};

/**
 * After a sign-out once the setup is done: the same step, without the setup's numbering; between the status bar and the
 * home bar, as the setup's own key step (`SetupFlow`).
 */
export const LibraryKeyScreen = () => (
  <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom"]}>
    <ParrotLibraryKeyStep header={null} />
  </SafeAreaView>
);
