// Parrot's first setup on a phone (UX-SETUP-08, UX-SETUP-06): the shared phone one
// (`@space/mobile-shell/phone-app/setup-flow`), with Parrot's answers, key step and profile step.
import React from "react";
import type { PhoneSetupProgress } from "@space/mobile-shell/setup";
import { PhoneAppSetupFlow } from "@space/mobile-shell/phone-app/setup-flow";
import { pickSignedInLanguage, reconcileAfterSignIn } from "../lib/accountLanguage";
import { getErrorReportsSetting, setErrorReports } from "../lib/errorReports";
import { ParrotLibraryKeyStep } from "../screens/LibraryKeyScreen";
import { useSession } from "../state/session";
import { ProfileSetupPhoneStep } from "./ProfileSetupQuestion";

const ACCOUNT_LANGUAGE = { reconcileAfterSignIn, pickSignedInLanguage };
const ERROR_REPORTS = { get: getErrorReportsSetting, set: setErrorReports };

export const SetupFlow = ({ progress, save }: { progress: PhoneSetupProgress; save: (next: PhoneSetupProgress) => Promise<void> }) => {
  const { session } = useSession();
  return (
    <PhoneAppSetupFlow
      app="parrot"
      token={session?.token ?? null}
      progress={progress}
      save={save}
      accountLanguage={ACCOUNT_LANGUAGE}
      errorReports={ERROR_REPORTS}
      KeyStep={ParrotLibraryKeyStep}
      ProfileStep={ProfileSetupPhoneStep}
    />
  );
};
