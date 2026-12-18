/** @req INGS-FALLBK-03 */
import { describe, expect, it } from "vitest";
import { FALLBACK_360P_BITRATE_KBPS, fallbackCopyAddsNothing } from "../src/fallbackCopy";

type Stream = Record<string, unknown>;

const video = (over: Stream = {}): Stream => ({
  codec_type: "video",
  codec_name: "h264",
  profile: "High",
  pix_fmt: "yuv420p",
  width: 854,
  height: 480,
  bit_rate: "600000",
  ...over,
});

const decide = (streams: Stream[], format: Record<string, unknown> = {}) => {
  const decision = fallbackCopyAddsNothing({ streams, format });
  console.info("[fallbackCopy.test] decision", { streams, format, decision });
  return decision;
};

describe("fallbackCopyAddsNothing (INGS-FALLBK-03)", () => {
  it("the 360p copy's nominal bitrate is 400 kbps, so the cut-off is 800 kbps", () => {
    expect(FALLBACK_360P_BITRATE_KBPS).toBe(400);
  });

  it("skips an H.264 480p original at 600 kbps", () => {
    expect(decide([video()])).toMatchObject({ skip: true, videoKbps: 600, bitrateFrom: "stream" });
  });

  it("skips an H.264 720p original exactly at 800 kbps", () => {
    expect(decide([video({ width: 1280, height: 720, bit_rate: "800000" })]).skip).toBe(true);
  });

  it("keeps the copy for an H.264 720p original at 900 kbps", () => {
    expect(decide([video({ width: 1280, height: 720, bit_rate: "900000" })])).toMatchObject({
      skip: false,
      reason: "bitrate-above-cutoff",
    });
  });

  it("keeps the copy for an HEVC 480p original at 300 kbps (old devices cannot decode HEVC)", () => {
    expect(decide([video({ codec_name: "hevc", profile: "Main", bit_rate: "300000" })])).toMatchObject({
      skip: false,
      reason: "codec-not-h264",
    });
  });

  it("keeps the copy for an H.264 1080p original at 500 kbps", () => {
    expect(decide([video({ width: 1920, height: 1080, bit_rate: "500000" })])).toMatchObject({
      skip: false,
      reason: "above-720p",
    });
  });

  it("keeps the copy for a wide 1920x700 original (fewer than 720 rows, but full-HD width: a 1080p file)", () => {
    expect(decide([video({ width: 1920, height: 700, bit_rate: "500000" })])).toMatchObject({
      skip: false,
      reason: "above-720p",
    });
  });

  it("keeps the copy for a 10-bit H.264 480p original", () => {
    expect(decide([video({ profile: "High 10", pix_fmt: "yuv420p10le" })])).toMatchObject({
      skip: false,
      reason: "not-8bit-420",
    });
  });

  it("keeps the copy for a 4:2:2 H.264 original", () => {
    expect(decide([video({ profile: "High 4:2:2", pix_fmt: "yuv422p" })]).skip).toBe(false);
  });

  it("accepts full-range 8-bit 4:2:0 (yuvj420p, common on phones)", () => {
    expect(decide([video({ pix_fmt: "yuvj420p" })]).skip).toBe(true);
  });

  it("keeps the copy when no bitrate is known anywhere", () => {
    expect(decide([video({ bit_rate: undefined })])).toMatchObject({
      skip: false,
      reason: "bitrate-unknown",
      videoKbps: null,
    });
  });

  it("reads the Matroska BPS tag when the stream has no bit_rate", () => {
    expect(decide([video({ bit_rate: undefined, tags: { "BPS-eng": "700000" } })])).toMatchObject({
      skip: true,
      videoKbps: 700,
      bitrateFrom: "stream-tag",
    });
  });

  it("falls back to the container bitrate (which includes audio) when the stream has none", () => {
    expect(decide([video({ bit_rate: undefined })], { bit_rate: "750000" })).toMatchObject({
      skip: true,
      videoKbps: 750,
      bitrateFrom: "format",
    });
    expect(decide([video({ bit_rate: undefined })], { bit_rate: "1200000" }).skip).toBe(false);
  });

  it("falls back to size and duration when neither stream nor container states a bitrate", () => {
    // 4_500_000 bytes over 60 s = 600 kbps
    expect(decide([video({ bit_rate: undefined })], { size: "4500000", duration: "60" })).toMatchObject({
      skip: true,
      videoKbps: 600,
      bitrateFrom: "size",
    });
  });

  it("ignores cover art and judges the real video stream", () => {
    const cover = video({ codec_name: "mjpeg", disposition: { attached_pic: 1 }, bit_rate: undefined });
    expect(decide([cover, video()]).skip).toBe(true);
  });

  it("keeps the copy when the file has no video stream", () => {
    expect(decide([{ codec_type: "audio", codec_name: "aac" }])).toMatchObject({ skip: false, reason: "no-video" });
  });

  it("keeps the copy when the height is unknown", () => {
    expect(decide([video({ height: undefined, width: undefined })])).toMatchObject({
      skip: false,
      reason: "size-unknown",
    });
  });
});
