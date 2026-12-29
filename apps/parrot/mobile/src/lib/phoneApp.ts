// Parrot's name, mascot and link scheme for the screens every phone app shares (`@space/mobile-shell/phone-app/*`).
import type { PhoneAppIdentity } from "@space/mobile-shell/phone-app/identity";
import { PARROT_MASCOT } from "../brand";
import { PARROT_LINK_SCHEME } from "./linkScheme";

export const PARROT_APP: PhoneAppIdentity = { id: "parrot", name: "Parrot", mascot: PARROT_MASCOT, linkScheme: PARROT_LINK_SCHEME };
