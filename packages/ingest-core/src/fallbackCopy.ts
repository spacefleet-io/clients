/**
 * INGS-FALLBK-03: the 360p fallback copy is skipped when the original already plays everywhere it would.
 *
 * The copy exists for weak players (Raspberry Pi 3, old Androids) and slow links (4G). An original that is already
 * H.264, 8-bit 4:2:0, no bigger than 720p and no heavier than twice the copy's nominal bitrate gives those players
 * nothing the copy would: storing both only doubles the bytes. Pure and dependency-free so the runtime can decide at
 * submit time from one ffprobe, before any format job exists.
 */
import { guessQualityLabel } from "./labQueueShared";
import { QUALITY_ORDER } from "./quality";

/** Nominal (target) bitrate of the 360p copy on hardware encoders; also the base of the skip cut-off. */
export const FALLBACK_360P_BITRATE_KBPS = 400;
/** An original at or under this video bitrate is light enough to stream where the copy would. */
export const FALLBACK_SKIP_MAX_KBPS = FALLBACK_360P_BITRATE_KBPS * 2;

type ProbeStream = Record<string, unknown>;
type ProbeFormat = Record<string, unknown>;

export type FallbackCopyDecision = {
  skip: boolean;
  reason:
    | "adds-nothing"
    | "no-video"
    | "codec-not-h264"
    | "size-unknown"
    | "above-720p"
    | "not-8bit-420"
    | "bitrate-unknown"
    | "bitrate-above-cutoff";
  codec: string | null;
  width: number | null;
  height: number | null;
  pixFmt: string | null;
  profile: string | null;
  videoKbps: number | null;
  bitrateFrom: "stream" | "stream-tag" | "format" | "size" | null;
  maxKbps: number;
};

const EIGHT_BIT_420: Record<string, true> = { yuv420p: true, yuvj420p: true };
const NON_420_8BIT_PROFILE = /10|4:2:2|4:4:4|422|444/i;

const positiveNumber = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** Matroska keeps per-track statistics as `BPS` / `BPS-eng` tags instead of a stream bit_rate. */
const tagBitrate = (stream: ProbeStream): number | null => {
  const tags = stream.tags as Record<string, unknown> | undefined;
  if (!tags) return null;
  for (const [key, value] of Object.entries(tags)) {
    if (/^BPS(-|$)/i.test(key)) {
      const n = positiveNumber(value);
      if (n !== null) return n;
    }
  }
  return null;
};

const videoBitrate = (
  stream: ProbeStream,
  format: ProbeFormat,
): { bps: number; from: NonNullable<FallbackCopyDecision["bitrateFrom"]> } | null => {
  const fromStream = positiveNumber(stream.bit_rate);
  if (fromStream !== null) return { bps: fromStream, from: "stream" };
  const fromTag = tagBitrate(stream);
  if (fromTag !== null) return { bps: fromTag, from: "stream-tag" };
  // The container figures include audio: they overstate the video and so only ever skip less.
  const fromFormat = positiveNumber(format.bit_rate);
  if (fromFormat !== null) return { bps: fromFormat, from: "format" };
  const size = positiveNumber(format.size);
  const duration = positiveNumber(format.duration);
  if (size !== null && duration !== null) return { bps: (size * 8) / duration, from: "size" };
  return null;
};

export const fallbackCopyAddsNothing = (probe: {
  streams?: readonly ProbeStream[] | null;
  format?: ProbeFormat | null;
}): FallbackCopyDecision => {
  const decision: FallbackCopyDecision = {
    skip: false,
    reason: "no-video",
    codec: null,
    width: null,
    height: null,
    pixFmt: null,
    profile: null,
    videoKbps: null,
    bitrateFrom: null,
    maxKbps: FALLBACK_SKIP_MAX_KBPS,
  };
  const stream = (probe.streams ?? []).find(
    (s) =>
      s.codec_type === "video" &&
      positiveNumber((s.disposition as Record<string, unknown> | undefined)?.attached_pic) === null,
  );
  if (!stream) return decision;

  decision.codec = str(stream.codec_name)?.toLowerCase() ?? null;
  decision.width = positiveNumber(stream.width);
  decision.height = positiveNumber(stream.height);
  decision.pixFmt = str(stream.pix_fmt)?.toLowerCase() ?? null;
  decision.profile = str(stream.profile);
  const bitrate = videoBitrate(stream, probe.format ?? {});
  decision.videoKbps = bitrate ? Math.round(bitrate.bps / 1000) : null;
  decision.bitrateFrom = bitrate?.from ?? null;

  if (decision.codec !== "h264") return { ...decision, reason: "codec-not-h264" };
  if (decision.height === null) return { ...decision, reason: "size-unknown" };
  const label = guessQualityLabel(decision.height, decision.width ?? undefined);
  if (QUALITY_ORDER.indexOf(label) < QUALITY_ORDER.indexOf("720p")) return { ...decision, reason: "above-720p" };
  if (
    decision.pixFmt === null ||
    !EIGHT_BIT_420[decision.pixFmt] ||
    (decision.profile !== null && NON_420_8BIT_PROFILE.test(decision.profile))
  ) {
    return { ...decision, reason: "not-8bit-420" };
  }
  if (bitrate === null) return { ...decision, reason: "bitrate-unknown" };
  if (bitrate.bps > FALLBACK_SKIP_MAX_KBPS * 1000) return { ...decision, reason: "bitrate-above-cutoff" };
  return { ...decision, skip: true, reason: "adds-nothing" };
};
