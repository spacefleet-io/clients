// Which fleet app a phone module is running in (REL-FAM-03): the sign-in, the key step, the setup and the session of
// `phone-app/` are the same in every app and take only this. Texts an app says in its own words sit under its id
// (`parrot.key.title`), and so does everything the phone stores for it (`parrot.session`).
import type { ImageSourcePropType } from "react-native";
import type { SpaceAppId } from "@space/shared/appScope";
import type { PhonePairingAppName } from "../pairing-device";

export type PhoneAppIdentity = {
  id: SpaceAppId;
  name: PhonePairingAppName;
  mascot: ImageSourcePropType;
  /** The scheme a provider's sign-in comes back through: `<scheme>://auth/provider`. */
  linkScheme: string;
};
