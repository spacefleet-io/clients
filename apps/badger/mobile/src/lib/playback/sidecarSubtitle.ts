import type { SubtitleTrack } from "@space/mobile-mpv-playback";
import { sidecarObjectKey, type SidecarReason } from "@space/mobile-mpv-playback/ocrTwin";

/** The playback proxy's URL for one stored object, decrypted on the way (subtitle sidecars, seek-bar preview sheets). */
export const playbackObjectUrl = (playUrl: string, objectKey: string): string =>
  `${playUrl.split("/playback/")[0]}/playback/object/${encodeURIComponent(objectKey)}`;

/**
 * Same URL shape `PlayerControls` uses when the user picks a subtitle. Under direct rendering a picture track with an
 * OCR twin loads the twin's SRT instead (PLAY-TRACK-05, `sidecarObjectKey`).
 */
export const sidecarSubtitleUrl = (playUrl: string, sub: SubtitleTrack, directRender: boolean, reason: SidecarReason): string =>
  playbackObjectUrl(playUrl, sidecarObjectKey(sub, directRender, reason));
