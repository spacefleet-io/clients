// The key screen's pairing (ACCT-PAIR-01): the shared panel, in key mode, brings only the library key. The sign-in by
// pairing is `MobilePairSignIn` on the sign-in page (`./sign-in-screen`).
import React from "react";
import { useTranslation } from "../i18n";
import { completePairing } from "../pairing";
import { currentPhoneDeviceName } from "../pairing-device";
import { MobilePairingPanel, MobilePairingText } from "../pairing-panel";
import type { PhoneAppIdentity } from "./identity";
import type { PhoneAppPairing } from "./pairing";

/**
 * "Get the key from another device" on the key screen (ACCT-PAIR-01, PRIV-KEY-05): the phone, signed in by email,
 * keeps its session; the approval seals only the library key to it, which is checked and kept like a typed key.
 */
export const PhoneKeyPairingPanel = ({
  app,
  pairing,
  token,
  saveLibraryKey,
  onKeySaved,
}: {
  app: Pick<PhoneAppIdentity, "id" | "name">;
  pairing: PhoneAppPairing;
  token: string | null;
  saveLibraryKey: (key: string) => Promise<void>;
  onKeySaved: () => void;
}) => {
  const { t } = useTranslation();
  return (
    <MobilePairingPanel
      createClient={() => pairing.createClient(() => token)}
      complete={async (approved) => {
        // The shared completion stores the key in the key store; `saveLibraryKey` also opens the library with it.
        const completion = await completePairing(pairing.completionDeps(() => saveLibraryKey(approved.libraryKey), true), approved);
        if (completion.ok) onKeySaved();
        return completion;
      }}
      logTag={pairing.logTag}
      app={app.id}
      purpose="key"
      deviceName={currentPhoneDeviceName(app.name)}
      heading={<MobilePairingText tone="body">{t("phonePairing.keyTitle")}</MobilePairingText>}
      testIDPrefix="key-pairing"
    />
  );
};
