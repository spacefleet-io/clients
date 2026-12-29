// "Your profile" in a phone app's first setup, handed to `./setup-flow` with the app's profile store.
import React from "react";
import { View } from "react-native";
import type { ProfilesSnapshot } from "@space/shared/profileStore";
import { MobileProfilesScreen, type MobileProfilesScreenProps } from "../profiles/MobileProfilesScreen";
import { PhoneSetupProfileStep } from "../profiles/ProfileSetupStep";
import type { PhoneSetupStepProps } from "../setup/PhoneSetupFlow";

/**
 * "Your profile" (UX-SETUP-10): a numbered step right after the library key (or the sign-in when pairing brought the
 * key). The "who" question (UX-PROF-01) comes first when the account has several profiles and none is kept on this
 * phone, not counted; a profile already set up then skips the step.
 */
export const PhoneAppProfileStep = ({
  profiles: { profiles, activeId, needsChoice, status },
  store,
  moves,
  audience,
  pickLog,
  setupLog,
  ...step
}: PhoneSetupStepProps &
  Pick<MobileProfilesScreenProps, "store" | "moves" | "audience"> & {
    /** The store's snapshot, as the app's `useProfiles` reads it. */
    profiles: ProfilesSnapshot;
    pickLog: MobileProfilesScreenProps["log"];
    setupLog: MobileProfilesScreenProps["log"];
  }) => {
  if (status !== "ready") return <View testID="setup-profile-wait" />;
  if (needsChoice) return <MobileProfilesScreen store={store} moves={moves} startMode="pick" audience={audience} onClose={null} log={pickLog} />;
  return <PhoneSetupProfileStep {...step} profile={profiles.find(({ id }) => id === activeId) ?? null} log={setupLog} />;
};
