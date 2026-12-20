import { MpvControl } from "./MpvControl";
import { SubtitlePieceFollower } from "./subtitlePieceFollower";

/** The one follower over the native player: every subtitle load, removal and piece swap goes through it (PLAY-TRACK-07). */
export const subtitleFollower = new SubtitlePieceFollower(MpvControl);
