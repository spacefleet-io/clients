/**
 * PLAY-TRACK-10: cutting a text subtitle into its standalone SRT pieces, for every app that stores one (the phone,
 * the TV and the web player have no ffmpeg). Pure: strings in, strings out. Picture subtitles are cut by
 * `@space/ingest-core/subtitlePieces`, which shares `windowsOf`.
 */
import { assToVtt } from "./subtitleVtt";

export type SubtitleCue = { startMs: number; endMs: number; text: string };

export type CutPiece<T> = { index: number; content: T };

export const formatSrtTimestamp = (ms: number): string => {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor(total / 60_000) % 60;
  const s = Math.floor(total / 1000) % 60;
  const milli = total % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(milli).padStart(3, "0")}`;
};

/** One numbered block per cue (from 1), blank line between blocks. */
export const buildSrt = (cues: SubtitleCue[]): string =>
  cues
    .map((cue, i) => `${i + 1}\n${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}\n${cue.text}\n`)
    .join("\n");

/** Indices of the windows the interval [startMs, endMs) is visible in. */
export const windowsOf = (startMs: number, endMs: number, pieceMs: number): number[] => {
  const first = Math.floor(Math.max(0, startMs) / pieceMs);
  const last = Math.max(first, Math.ceil(Math.max(startMs + 1, endMs) / pieceMs) - 1);
  const out: number[] = [];
  for (let i = first; i <= last; i += 1) out.push(i);
  return out;
};

// WebVTT may leave the hours out.
const CUE_TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;
const parseCueTime = (value: string): number | null => {
  const match = CUE_TIME.exec(value);
  if (!match) return null;
  const [, h = "0", m, s, ms] = match;
  return Number(h) * 3_600_000 + Number(m) * 60_000 + Number(s) * 1000 + Number(ms!.padEnd(3, "0"));
};

/** SRT (or WebVTT) cues in file order. Blocks without a valid timing line are skipped. */
export const parseSrtCues = (text: string): SubtitleCue[] => {
  const cues: SubtitleCue[] = [];
  const blocks = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n");
    const timing = lines.findIndex((line) => line.includes("-->"));
    if (timing < 0) continue;
    const [from, to] = lines[timing]!.split("-->");
    const startMs = parseCueTime(from ?? "");
    const endMs = parseCueTime(to ?? "");
    if (startMs === null || endMs === null) continue;
    const body = lines.slice(timing + 1).join("\n").trim();
    if (!body) continue;
    cues.push({ startMs, endMs: Math.max(endMs, startMs), text: body });
  }
  return cues;
};

const VTT_ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&lrm;": "", "&rlm;": "", "&amp;": "&" };

/** WebVTT cue text as SRT text: only `<b> <i> <u>` are kept, the escapes are read. */
const vttCueText = (text: string) =>
  text
    .replace(/<(\/?)([a-z0-9:.]+)[^>]*>/gi, (_tag, slash: string, name: string) => {
      const base = name.split(".")[0]!.toLowerCase();
      return base === "b" || base === "i" || base === "u" ? `<${slash}${base}>` : "";
    })
    .replace(/&(?:lt|gt|nbsp|lrm|rlm|amp);/g, (entity) => VTT_ENTITIES[entity]!);

/** The cues of a text subtitle in a format every app reads without ffmpeg; null for any other format. */
export const textSubtitleCues = (text: string, format: string): SubtitleCue[] | null => {
  const kind = format.toLowerCase();
  if (kind === "srt") return parseSrtCues(text);
  if (kind === "vtt") {
    return parseSrtCues(text)
      .map((cue) => ({ ...cue, text: vttCueText(cue.text).trim() }))
      .filter((cue) => cue.text);
  }
  if (kind === "ass" || kind === "ssa") return parseSrtCues(assToVtt(text));
  return null;
};

/** One SRT document per window that shows at least one cue. */
export const cutCues = (cues: readonly SubtitleCue[], pieceSeconds: number): Array<CutPiece<string>> => {
  const pieceMs = pieceSeconds * 1000;
  const byWindow = new Map<number, SubtitleCue[]>();
  for (const cue of cues) {
    for (const index of windowsOf(cue.startMs, cue.endMs, pieceMs)) {
      const list = byWindow.get(index);
      if (list) list.push(cue);
      else byWindow.set(index, [cue]);
    }
  }
  return [...byWindow.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, shown]) => ({ index, content: buildSrt(shown.sort((a, b) => a.startMs - b.startMs)) }));
};

export const cutSrtPieces = (text: string, pieceSeconds: number): Array<CutPiece<string>> => cutCues(parseSrtCues(text), pieceSeconds);
