// @bugfix @regression-proof #8001 (PLAY-TRACK-14): FFmpeg's HLS demuxer rounds the film's start to the nearest
// microsecond and each packet's DTS down, so a first DTS that is no whole number of microseconds could lose the first
// keyframe. The real player is covered by hls-early-audio-pick.test.ts.
import { describe, expect, it } from "vitest";
import { alignFirstKeyframe, leadRungIndex } from "../src/main/hlsFirstKeyframe";

const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};
const u32 = (...values: number[]) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => out.writeInt32BE(value, i * 4));
  return out;
};
const mdhd = (timescale: number, version = 0) =>
  box("mdhd", version === 1 ? u32(1 << 24, 0, 0, 0, 0, timescale, 0, 0, 0) : u32(0, 0, 0, timescale, 0, 0));
const init = (timescale: number, edits: Buffer | null, version = 0) =>
  box("moov", box("mvhd", u32(0, 0, 0, 1000, 0)), box("trak", box("tkhd", u32(0)),
    ...(edits ? [box("edts", box("elst", edits))] : []), box("mdia", mdhd(timescale, version))));
const oneEdit = (mediaTime: number) => u32(0, 1, 0, mediaTime, 0x10000);
/** A picture that starts `ms` after the film: FFmpeg writes an empty edit first. */
const lateEdits = (ms: number, mediaTime: number) => u32(0, 2, ms, -1, 0x10000, 0, mediaTime, 0x10000);

/** The two roundings of FFmpeg n8.1's hls.c, on exact integers. */
const nearest = (mediaTime: number, timescale: number) =>
  -((2n * BigInt(mediaTime) * 1_000_000n + BigInt(timescale)) / (2n * BigInt(timescale)));
const floor = (mediaTime: number, timescale: number) =>
  -((BigInt(mediaTime) * 1_000_000n + BigInt(timescale) - 1n) / BigInt(timescale));

describe("alignFirstKeyframe", () => {
  it.each([
    [12288, 1024, 1023],
    [16384, 1376, 1365],
    [16000, 1328, 1328],
    [24000, 0, 0],
  ])("timescale %i: media_time %i is served as %i", (timescale, stored, served) => {
    const source = init(timescale, oneEdit(stored));
    const before = Buffer.from(source);
    const result = alignFirstKeyframe(source);
    expect(result.dts).toEqual({ mediaTime: served, timescale });
    expect(result.init).toEqual(init(timescale, oneEdit(served)));
    expect(source, "the cached bytes stay as stored").toEqual(before);
  });

  // -774/12288 s is what the ffmpeg 6.1 of the desktop E2E runner writes for an MKV with sound: 20 ms, then 1020.
  it.each([
    [12288, 20, 1020, 1019, 773],
    [16000, 20, 1328, 1328, 1008],
    // No B-frames: media_time cannot go below 0, so it goes up.
    [12288, 20, 0, 1, -245],
  ])("timescale %i, picture %i ms late: media_time %i is served as %i", (timescale, ms, stored, served, net) => {
    const result = alignFirstKeyframe(init(timescale, lateEdits(ms, stored)));
    expect(result.init).toEqual(init(timescale, lateEdits(ms, served)));
    expect(result.dts).toEqual({ mediaTime: net, timescale });
  });

  it("makes both roundings agree within 1 ms for every B-frame delay at the usual timescales", () => {
    let moved = 0;
    for (const timescale of [11988, 12288, 12800, 15360, 16000, 16384, 24000, 25000, 30000, 48000, 60000, 90000]) {
      for (let stored = 0; stored <= timescale / 4; stored += 1) {
        const { mediaTime } = alignFirstKeyframe(init(timescale, oneEdit(stored))).dts!;
        if (nearest(mediaTime, timescale) !== floor(mediaTime, timescale)) {
          throw new Error(`timescale=${timescale} stored=${stored} served=${mediaTime} still rounds apart`);
        }
        if (mediaTime !== stored) moved += 1;
        if ((stored - mediaTime) / timescale > 0.001) throw new Error(`timescale=${timescale} stored=${stored} moved to ${mediaTime}`);
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("reads a 64-bit mdhd and a track with no edit list (it starts at 0)", () => {
    expect(alignFirstKeyframe(init(12288, oneEdit(1024), 1)).dts).toEqual({ mediaTime: 1023, timescale: 12288 });
    expect(alignFirstKeyframe(init(12288, null)).dts).toEqual({ mediaTime: 0, timescale: 12288 });
  });

  it.each([
    ["an empty first edit", init(12288, u32(0, 1, 100, -1, 0x10000))],
    ["two edits", init(12288, u32(0, 2, 100, 1024, 0x10000, 100, 2048, 0x10000))],
    ["a 64-bit edit list", init(12288, u32(1 << 24, 1, 0, 0, 0, 1024, 0x10000))],
    ["not an MP4", Buffer.from("not an init segment at all")],
    ["an empty object", Buffer.alloc(0)],
  ])("serves %s untouched, with its start unknown", (_name, source) => {
    const result = alignFirstKeyframe(source);
    expect(result.init).toBe(source);
    expect(result.dts).toBeNull();
  });
});

describe("leadRungIndex", () => {
  const rung = (bitrateKbps: number | null, mediaTime: number | null) =>
    ({ bitrateKbps, dts: mediaTime === null ? null : { mediaTime, timescale: 12288 } });

  it.each([
    ["the rung that starts earliest leads", [rung(8000, 0), rung(2000, 512), rung(800, 1023)], 2],
    ["equal starts keep the order", [rung(8000, 1023), rung(2000, 1023)], 0],
    ["an unknown start keeps the order", [rung(8000, 0), rung(2000, null), rung(800, 1023)], 0],
    ["never past a rung of the same bitrate", [rung(null, 0), rung(null, 1023)], 0],
  ])("%s", (_name, rungs, lead) => {
    expect(leadRungIndex(rungs)).toBe(lead);
  });
});
