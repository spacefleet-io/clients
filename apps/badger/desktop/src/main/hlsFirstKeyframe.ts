/**
 * Keeps a film's first keyframe reachable by a seek back into the first segment (PLAY-TRACK-14).
 *
 * FFmpeg's HLS demuxer (n8.1, libavformat/hls.c) takes the film's start from the first packet of the playlist listed
 * first, rounded to the nearest microsecond. After a seek to the first segment it drops every video packet before that
 * start, this time rounding the packet's DTS down. The first keyframe is then dropped, and the picture jumps to the
 * next one, when:
 * - that DTS is no whole number of microseconds and the two roundings differ: `alignFirstKeyframe`;
 * - the playlist listed first starts later than the one playing: `leadRungIndex`.
 */

/**
 * First video DTS of an init segment, as `-mediaTime / timescale` seconds. `mediaTime` is the edit list's `media_time`
 * (the B-frame delay) less the empty edit before it, so it is negative for a picture that starts after the film.
 */
export type FirstVideoDts = { mediaTime: number; timescale: number };

type Box = { type: string; start: number; body: number; end: number };

const childBoxes = (data: Buffer, from: number, to: number): Box[] => {
  const boxes: Box[] = [];
  let start = from;
  while (start + 8 <= to) {
    const size = data.readUInt32BE(start);
    // 0 (to the end of the file) and 1 (64-bit size) never occur in the small boxes of an init segment.
    if (size < 8 || start + size > to) break;
    boxes.push({ type: data.toString("latin1", start + 4, start + 8), start, body: start + 8, end: start + size });
    start += size;
  }
  return boxes;
};

const findBox = (data: Buffer, path: readonly string[]): Box | null => {
  let box: Box = { type: "", start: 0, body: 0, end: data.length };
  for (const type of path) {
    const next = childBoxes(data, box.body, box.end).find((child) => child.type === type);
    if (!next) return null;
    box = next;
  }
  return box;
};

/** An edit list whose `media_time` can be changed: where it is, its value, and the empty edit before it. */
type Edit = { offset: number; mediaTime: number; emptyTicks: number };

/**
 * The track's timing; null when the layout is not one FFmpeg's dash muxer writes: no edit list, one edit, or an empty
 * edit then one edit (ffmpeg 6.1 for an MKV with sound, any version for a picture that starts after the film).
 */
const readTiming = (init: Buffer): { timescale: number; edit: Edit | null } | null => {
  const mdhd = findBox(init, ["moov", "trak", "mdia", "mdhd"]);
  if (!mdhd) return null;
  const timescaleOffset = mdhd.body + (init[mdhd.body] === 1 ? 20 : 12);
  if (timescaleOffset + 4 > mdhd.end) return null;
  const timescale = init.readUInt32BE(timescaleOffset);
  if (timescale === 0) return null;
  const elst = findBox(init, ["moov", "trak", "edts", "elst"]);
  if (!elst) return { timescale, edit: null };
  // Version and flags (4), entry count (4), then per 32-bit edit: duration (4), media_time (4), rate (4).
  if (elst.body + 20 > elst.end || init[elst.body] !== 0) return null;
  const count = init.readUInt32BE(elst.body + 4);
  if (elst.body + 8 + count * 12 > elst.end) return null;
  let emptyTicks = 0;
  if (count === 2 && init.readInt32BE(elst.body + 12) === -1) {
    // An edit's duration is in the film's timescale; FFmpeg converts it to the track's, to the nearest tick.
    const mvhd = findBox(init, ["moov", "mvhd"]);
    if (!mvhd) return null;
    const filmTimescaleOffset = mvhd.body + (init[mvhd.body] === 1 ? 20 : 12);
    if (filmTimescaleOffset + 4 > mvhd.end) return null;
    const filmTimescale = init.readUInt32BE(filmTimescaleOffset);
    if (filmTimescale === 0) return null;
    emptyTicks = Math.round((init.readUInt32BE(elst.body + 8) * timescale) / filmTimescale);
  } else if (count !== 1) {
    return null;
  }
  const offset = elst.body + 12 * count;
  const mediaTime = init.readInt32BE(offset);
  return mediaTime < 0 ? null : { timescale, edit: { offset, mediaTime, emptyTicks } };
};

/** True when `-mediaTime / timescale` seconds, to the nearest microsecond, is later than the same rounded down. */
const roundsApart = (mediaTime: number, timescale: number): boolean => {
  const micros = mediaTime * 1_000_000;
  const rest = ((micros % timescale) + timescale) % timescale;
  // FFmpeg rounds a half away from zero: down for a negative DTS, up for a positive one.
  return rest !== 0 && (rest * 2 < timescale || (rest * 2 === timescale && mediaTime < 0));
};

/**
 * The init segment with its first DTS moved, by less than 1 ms, to where both roundings agree: later, or earlier when
 * `media_time` would go below zero. Same length; the bytes given are never changed in place.
 */
export const alignFirstKeyframe = (
  init: Buffer,
): { init: Buffer; dts: FirstVideoDts | null; storedMediaTime: number | null } => {
  const timing = readTiming(init);
  if (!timing) return { init, dts: null, storedMediaTime: null };
  const { timescale, edit } = timing;
  if (!edit) return { init, dts: { mediaTime: 0, timescale }, storedMediaTime: 0 };
  const storedMediaTime = edit.mediaTime - edit.emptyTicks;
  let mediaTime = storedMediaTime;
  while (mediaTime + edit.emptyTicks > 0 && roundsApart(mediaTime, timescale)) mediaTime -= 1;
  if (roundsApart(mediaTime, timescale)) {
    mediaTime = storedMediaTime;
    while (roundsApart(mediaTime, timescale)) mediaTime += 1;
  }
  const dts = { mediaTime, timescale };
  if (mediaTime === storedMediaTime) return { init, dts, storedMediaTime };
  const aligned = Buffer.from(init);
  aligned.writeInt32BE(mediaTime + edit.emptyTicks, edit.offset);
  return { init: aligned, dts, storedMediaTime };
};

/**
 * The rung to list first in the master playlist: the one that starts earliest, so no rung starts before the film's
 * start. 0 (keep the order) when a start is unknown, or when an earlier rung has the same bitrate: the renderer tells
 * rungs of one bitrate apart by their order (hlsVariantPick.ts).
 */
export const leadRungIndex = (
  rungs: ReadonlyArray<{ bitrateKbps: number | null; dts: FirstVideoDts | null }>,
): number => {
  let lead = 0;
  let earliest = Number.POSITIVE_INFINITY;
  for (const [index, { dts }] of rungs.entries()) {
    if (!dts) return 0;
    const start = -dts.mediaTime / dts.timescale;
    if (start < earliest) {
      lead = index;
      earliest = start;
    }
  }
  const sameBitrate = rungs.findIndex((rung) => rung.bitrateKbps === rungs[lead]?.bitrateKbps);
  return sameBitrate < lead ? 0 : lead;
};
