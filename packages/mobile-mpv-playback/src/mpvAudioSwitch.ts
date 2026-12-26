import { AudioTrackSwitch } from "./audioTrackSwitch";
import { MpvControl } from "./MpvControl";

/** The one audio switch over the native player. */
export const mpvAudioSwitch = new AudioTrackSwitch(MpvControl);
