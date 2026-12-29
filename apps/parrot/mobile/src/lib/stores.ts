// The phone's persisted sign-in, library key and setup (`@space/mobile-shell/phone-app/stores`), under Parrot's name.
import { createPhoneAppStores } from "@space/mobile-shell/phone-app/stores";

export const { sessionStore, libraryKeyStore, setupStore, keptKeyOwnerStore } = createPhoneAppStores("parrot");
