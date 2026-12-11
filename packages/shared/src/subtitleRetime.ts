/**
 * Retiming a fetched subtitle to the user's video speed (PLAY-SUBGET-26). A subtitle file's frame rate says which
 * playback speed its timing follows: film/NTSC speed (23.976, 24, 29.97 telecined film, 30, 59.94, 60) or PAL speed
 * (25, 50, film sped up by 4.2%). When the subtitle's speed and the video's differ, every cue time is scaled by
 * 23.976/25 (PAL video) or 25/23.976 (film video); nothing else in the file changes.
 */

/** The video a subtitle is fetched for: its frame rate (PLAY-SUBGET-14) and length, each null when unknown. */
export type SubtitleRetimeVideo = { frameRate: number | null; durationSeconds: number | null };

export type SubtitleSpeedFamily = "film" | "pal";

export const isKnownFrameRate = (fps: number | null | undefined): fps is number =>
  typeof fps === "number" && Number.isFinite(fps) && fps > 0;

const FILM_FPS = 24000 / 1001;
const PAL_FPS = 25;
const FILM_RATES = [24000 / 1001, 24, 30000 / 1001, 30, 60000 / 1001, 60];
const PAL_RATES = [25, 50];
/** Two frame rates within this many frames a second are the same (23.976 and 23.98 name one rate). */
const SPEED_TOLERANCE = 0.05;
/** How far past the video's end the retimed last cue may end before the subtitle's frame rate is not believed. */
export const SUBTITLE_RETIME_END_MARGIN_SECONDS = 5;

const near = (fps: number, rates: readonly number[]) => rates.some((rate) => Math.abs(rate - fps) < SPEED_TOLERANCE);

/** The playback speed a frame rate's timing follows, or null for an unknown or unusual rate. */
export const subtitleSpeedFamily = (fps: number | null | undefined): SubtitleSpeedFamily | null => {
  if (!isKnownFrameRate(fps)) return null;
  if (near(fps, FILM_RATES)) return "film";
  if (near(fps, PAL_RATES)) return "pal";
  return null;
};

/**
 * What every cue time is multiplied by so a subtitle made at `subtitleFps` follows a video at `videoFps`, or null when
 * it already does (same speed) or either speed is unknown. Never the raw ratio of the two rates: 29.97 is film speed.
 */
export const subtitleRetimeFactor = (videoFps: number | null | undefined, subtitleFps: number | null | undefined): number | null => {
  const video = subtitleSpeedFamily(videoFps);
  const subtitle = subtitleSpeedFamily(subtitleFps);
  if (!video || !subtitle || video === subtitle) return null;
  return video === "pal" ? FILM_FPS / PAL_FPS : PAL_FPS / FILM_FPS;
};

// One timestamp: [H+:]MM:SS(,|.)fraction. SRT writes 00:01:02,345, WebVTT 01:02.345 or 00:01:02.345, ASS 0:01:02.34.
const STAMP = String.raw`(?:\d+:)?\d{1,2}:\d{2}[.,]\d+`;
const STAMP_PARTS = /^(?:(\d+):)?(\d{1,2}):(\d{2})([.,])(\d+)$/;
const CUE_LINE = new RegExp(String.raw`^([ \t]*)(${STAMP})([ \t]*-->[ \t]*)(${STAMP})`, "gm");
const VTT_INLINE = /<((?:\d+:)?\d{2}:\d{2}\.\d{3})>/g;
const ASS_EVENT = new RegExp(String.raw`^((?:Dialogue|Comment):[^,\r\n]*,)(${STAMP})(,)(${STAMP})`, "gm");

/** `stamp` times `factor`, written the way it was (hours width, separator, fraction digits); its new seconds too. */
const scaleStamp = (stamp: string, factor: number): { text: string; seconds: number } => {
  const parts = STAMP_PARTS.exec(stamp);
  if (!parts) return { text: stamp, seconds: 0 };
  const [, hoursText, minutesText, secondsText, separator, fractionText] = parts as unknown as [string, string | undefined, string, string, string, string];
  const unit = 10 ** fractionText.length;
  const total = ((Number(hoursText ?? 0) * 60 + Number(minutesText)) * 60 + Number(secondsText)) * unit + Number(fractionText);
  const scaled = Math.round(total * factor);
  const fraction = scaled % unit;
  const wholeSeconds = Math.floor(scaled / unit);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor(wholeSeconds / 60) % 60;
  const seconds = wholeSeconds % 60;
  const pad = (value: number, width: number) => String(value).padStart(width, "0");
  const head = hoursText !== undefined || hours > 0 ? `${pad(hours, hoursText?.length ?? 2)}:` : "";
  return {
    text: `${head}${pad(minutes, minutesText.length)}:${pad(seconds, 2)}${separator}${pad(fraction, fractionText.length)}`,
    seconds: scaled / unit,
  };
};

/**
 * The subtitle text with every cue time multiplied by `factor` and every other byte as it was, plus how many cues it
 * has and when the last one now ends (seconds). Null for a format it cannot read (only SRT, WebVTT, ASS and SSA).
 */
export const retimeSubtitleText = (
  content: string,
  format: string,
  factor: number
): { content: string; cues: number; lastEndSeconds: number } | null => {
  let cues = 0;
  let lastEndSeconds = 0;
  const cue = (_: string, before: string, start: string, between: string, end: string) => {
    const scaledEnd = scaleStamp(end, factor);
    cues += 1;
    lastEndSeconds = Math.max(lastEndSeconds, scaledEnd.seconds);
    return `${before}${scaleStamp(start, factor).text}${between}${scaledEnd.text}`;
  };
  switch (format.toLowerCase()) {
    case "srt":
      return { content: content.replace(CUE_LINE, cue), cues, lastEndSeconds };
    case "vtt": {
      const timed = content.replace(CUE_LINE, cue).replace(VTT_INLINE, (_, stamp: string) => `<${scaleStamp(stamp, factor).text}>`);
      return { content: timed, cues, lastEndSeconds };
    }
    case "ass":
    case "ssa":
      return { content: content.replace(ASS_EVENT, cue), cues, lastEndSeconds };
    default:
      return null;
  }
};

/**
 * A downloaded subtitle as it should be stored for `video` (PLAY-SUBGET-26): retimed when its frame rate's speed
 * differs from the video's, else unchanged. Also unchanged when the retimed last cue would end more than a few seconds
 * after the video does (the file's frame rate tag is then not believed), for a format it cannot read, or for a file
 * with no cues. Logs the decision (frame rates and timings only, never a title or file name).
 */
export const retimeFetchedSubtitle = <File extends { format: string; content: string }>(
  file: File,
  video: SubtitleRetimeVideo | null,
  subtitleFps: number | null | undefined
): File => {
  const base = {
    videoFps: video?.frameRate ?? null,
    subtitleFps: subtitleFps ?? null,
    videoSeconds: video?.durationSeconds ?? null,
    format: file.format,
  };
  const keep = (reason: string, details: Record<string, unknown> = {}) => {
    console.info("[subtitle-retime] kept", JSON.stringify({ ...base, reason, ...details }));
    return file;
  };
  const videoFamily = subtitleSpeedFamily(video?.frameRate);
  const subtitleFamily = subtitleSpeedFamily(subtitleFps);
  if (!videoFamily) return keep("video-frame-rate-unknown");
  if (!subtitleFamily) return keep("subtitle-frame-rate-unknown");
  const factor = subtitleRetimeFactor(video?.frameRate, subtitleFps);
  if (factor === null) return keep("same-speed", { speed: videoFamily });
  const retimed = retimeSubtitleText(file.content, file.format, factor);
  if (!retimed) return keep("format-not-retimable", { factor });
  if (retimed.cues === 0) return keep("no-cues", { factor });
  const videoSeconds = video?.durationSeconds ?? null;
  if (videoSeconds !== null && videoSeconds > 0 && retimed.lastEndSeconds > videoSeconds + SUBTITLE_RETIME_END_MARGIN_SECONDS) {
    return keep("would-end-after-video", { factor, cues: retimed.cues, lastEndSeconds: retimed.lastEndSeconds });
  }
  console.info(
    "[subtitle-retime] retimed",
    JSON.stringify({ ...base, from: subtitleFamily, to: videoFamily, factor, cues: retimed.cues, lastEndSeconds: retimed.lastEndSeconds })
  );
  return { ...file, content: retimed.content };
};

/**
 * The frame rate a stored fetched subtitle's timing follows (PLAY-SUBGET-26), kept as a synced library-wide setting
 * per stored file: `subtitle_timing_v1:<objectKey>` → "25", "23.976", or "unknown" when its file had no frame rate.
 * A stored file without one was saved before retiming existed and follows its file's frame rate tag. Clients that
 * do not know the key ignore it; a retimed copy is a new stored file with its own key.
 */
export const SUBTITLE_TIMING_KEY_PREFIX = "subtitle_timing_v1:";

export const subtitleTimingKey = (objectKey: string) => `${SUBTITLE_TIMING_KEY_PREFIX}${objectKey}`;

export const subtitleTimingValue = (fps: number | null | undefined): string =>
  isKnownFrameRate(fps) ? String(Math.round(fps * 1000) / 1000) : "unknown";

/** A stored timing value: its frame rate, "unknown", or null when none is recorded (or it cannot be read). */
export const parseSubtitleTiming = (raw: string | null | undefined): number | "unknown" | null => {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (value === "unknown") return "unknown";
  const fps = Number(value);
  return isKnownFrameRate(fps) ? fps : null;
};
