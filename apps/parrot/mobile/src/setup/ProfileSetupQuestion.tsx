// "Your profile" (UX-SETUP-10) in Parrot's phone setup, "Who's listening?" (UX-PROF-01) first when it has to be asked.
// After the setup, `App.tsx`'s `ProfileGate` shows the same step on its own and the update window (UX-UPDATE-01).
import React from "react";
import { PhoneAppProfileStep } from "@space/mobile-shell/phone-app/profile-step";
import type { PhoneSetupStepProps } from "@space/mobile-shell/setup-flow";
import { profileLibraryMoves } from "../lib/library";
import { profileStore, useProfiles } from "../lib/profiles";

export const profileSetupLog = (event: string, data: Record<string, unknown>) => console.info(`parrot.profile_setup.${event}`, JSON.stringify(data));
const pickLog = (event: string, data: Record<string, unknown>) => console.info(`parrot.profiles.screen.${event}`, JSON.stringify(data));

export const ProfileSetupPhoneStep = (props: PhoneSetupStepProps) => (
  <PhoneAppProfileStep
    {...props}
    profiles={useProfiles()}
    store={profileStore}
    moves={profileLibraryMoves}
    audience="listening"
    pickLog={pickLog}
    setupLog={profileSetupLog}
  />
);
