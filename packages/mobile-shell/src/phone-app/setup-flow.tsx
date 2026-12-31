// A phone app's first setup (UX-SETUP-08, UX-SETUP-06): the language (step 0, from a menu that scrolls), the sign-in
// (`./sign-in-screen`, not counted), then the library key only after a regular sign-in, "Your profile" (UX-SETUP-10,
// the "who" question first when no profile is kept), notifications with the phone's permission prompt, and error
// reports, off unless chosen. Every screen has Back and Next and the numbered ones say "step N of M" (UX-SETUP-02);
// every answer is saved, so a setup left partway reopens at the step left (UX-SETUP-07). The walkthrough and its
// screens are `PhoneSetupFlow`; the app gives its answers' stores, its key step and its profile step
// (`./profile-step`).
import React, { useCallback, useMemo, type ComponentType } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import type { SpaceAppId } from "@space/shared/appScope";
import type { ErrorReportsSetting } from "../errorReporting";
import { PhoneSetupFlow, type PhoneSetupStepProps } from "../setup/PhoneSetupFlow";
import { phoneSetupPosition, type PhoneSetupProgress } from "../setup/phoneSetup";
import type { PhoneAccountLanguage } from "./account-language";
import type { PhoneLibraryKeyStepProps } from "./library-key";

/** The walkthrough at `progress.step` (already resolved against the session by the caller). */
export const PhoneAppSetupFlow = ({
  app,
  token,
  progress,
  save,
  accountLanguage,
  errorReports,
  KeyStep,
  ProfileStep,
}: {
  app: SpaceAppId;
  token: string | null;
  progress: PhoneSetupProgress;
  save: (next: PhoneSetupProgress) => Promise<void>;
  accountLanguage: Pick<PhoneAccountLanguage, "reconcileAfterSignIn" | "pickSignedInLanguage">;
  errorReports: { get: () => ErrorReportsSetting; set: (on: boolean) => Promise<void> };
  /** The app's library key step (`./library-key`); a component defined once, as `ProfileStep`. */
  KeyStep: ComponentType<Pick<PhoneLibraryKeyStepProps, "step" | "total" | "onLanguage" | "onKeySaved">>;
  ProfileStep: (props: PhoneSetupStepProps) => React.JSX.Element;
}) => {
  // Right after the sign-in, the language picked at step 0 meets the account's, asking when they differ
  // (UX-SETUP-08, UX-I18N-07): the sign-in leaves it to the setup while it is open.
  const reconcileLanguage = useCallback(async () => {
    if (token) await accountLanguage.reconcileAfterSignIn(token);
  }, [token, accountLanguage]);
  const screens = useMemo(
    () => ({
      // The library key step (UX-KEY-01), numbered as a setup step; Back signs out (the step before is the sign-in).
      libraryKey: ({ progress: at, advance, onLanguage }: PhoneSetupStepProps) => {
        const { step, total } = phoneSetupPosition(at);
        return <KeyStep step={step} total={total} onLanguage={(code) => void onLanguage(code)} onKeySaved={() => void advance()} />;
      },
      profileSetup: ProfileStep,
    }),
    [KeyStep, ProfileStep]
  );
  // The shared step leaves both ends to its parent: below the status bar (iPhone: the step bar was under the clock) and
  // above the home bar here, over the sky that stays drawn behind it to the screen's edges.
  return (
    <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom"]}>
      <PhoneSetupFlow
        progress={progress}
        save={save}
        reconcileLanguage={reconcileLanguage}
        // Setup runs signed in: the language picked is the account's too (UX-I18N-07).
        onLanguage={(code) => accountLanguage.pickSignedInLanguage(token, code)}
        notificationsBodyKey={`${app}.setup.notificationsBody`}
        errorReports={{ initial: () => errorReports.get().errorReports, save: errorReports.set }}
        screens={screens}
      />
    </SafeAreaView>
  );
};
