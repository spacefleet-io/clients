/**
 * PLAY-TRACK-10: cut one stored subtitle track into standalone pieces of `pieceSeconds` each, so a player
 * loads only the piece for the current moment and the next one (PLAY-TRACK-07).
 *
 * Piece `i` covers [i * pieceSeconds, (i + 1) * pieceSeconds) and holds every event visible at any moment of
 * that window, at its original (absolute) time: a cue crossing a boundary is in both pieces, so a player that
 * swaps pieces at the boundary never drops a line on screen. A window with nothing on screen gets no piece.
 *
 * - text: SRT, the overlapping cues renumbered. VTT / ASS / SSA / MicroDVD / TXT are converted to SRT first
 *   (as ingest stores embedded text tracks).
 * - PGS `.sup`: whole display sets, from the acquisition point (epoch start / acquisition point composition)
 *   the first visible picture depends on, through the display set that clears the last one, so each piece
 *   decodes on its own.
 * - VobSub / DVB (stored in Matroska): an ffmpeg stream copy of the packets visible in the window, original
 *   timestamps kept, codec private data (palette) kept.
 */
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PGS_SUBTITLE_FORMATS, PICTURE_SUBTITLE_FORMATS } from "@space/shared/libraryTypes";
import type { SubtitlePieceFormat } from "@space/shared/subtitlePieces";
import { buildSrt, type SubtitleCue } from "./subtitleOcr/srt";

export type SubtitlePieceLog = (message: string, data?: Record<string, unknown>) => void;

export type CutPiece<T> = { index: number; content: T };

/** Indices of the windows the interval [startMs, endMs) is visible in. */
const windowsOf = (startMs: number, endMs: number, pieceMs: number): number[] => {
  const first = Math.floor(Math.max(0, startMs) / pieceMs);
  const last = Math.max(first, Math.ceil(Math.max(startMs + 1, endMs) / pieceMs) - 1);
  const out: number[] = [];
  for (let i = first; i <= last; i += 1) out.push(i);
  return out;
};

// --- SRT ---------------------------------------------------------------------------------------------------------

const SRT_TIME = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;
const parseSrtTime = (value: string): number | null => {
  const match = SRT_TIME.exec(value);
  if (!match) return null;
  const [, h, m, s, ms] = match;
  return Number(h) * 3_600_000 + Number(m) * 60_000 + Number(s) * 1000 + Number(ms.padEnd(3, "0"));
};

/** SRT cues in file order. Blocks without a valid timing line are skipped. */
export const parseSrtCues = (text: string): SubtitleCue[] => {
  const cues: SubtitleCue[] = [];
  const blocks = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n");
    const timing = lines.findIndex((line) => line.includes("-->"));
    if (timing < 0) continue;
    const [from, to] = lines[timing]!.split("-->");
    const startMs = parseSrtTime(from ?? "");
    const endMs = parseSrtTime(to ?? "");
    if (startMs === null || endMs === null) continue;
    const body = lines.slice(timing + 1).join("\n").trim();
    if (!body) continue;
    cues.push({ startMs, endMs: Math.max(endMs, startMs), text: body });
  }
  return cues;
};

/** One SRT document per window that shows at least one cue. */
export const cutSrtPieces = (text: string, pieceSeconds: number): Array<CutPiece<string>> => {
  const pieceMs = pieceSeconds * 1000;
  const byWindow = new Map<number, SubtitleCue[]>();
  for (const cue of parseSrtCues(text)) {
    for (const index of windowsOf(cue.startMs, cue.endMs, pieceMs)) {
      const list = byWindow.get(index) ?? [];
      list.push(cue);
      byWindow.set(index, list);
    }
  }
  return [...byWindow.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, cues]) => ({ index, content: buildSrt([...cues].sort((a, b) => a.startMs - b.startMs)) }));
};

// --- PGS ---------------------------------------------------------------------------------------------------------

const PGS_HEADER = 13; // "PG" + PTS(4) + DTS(4) + type(1) + size(2)
const PCS = 0x16;
const END = 0x80;
const COMPOSITION_NORMAL = 0x00;

type DisplaySet = { start: number; end: number; ptsMs: number; objects: number; acquisition: boolean };

/** Display sets (PCS … END) of a `.sup`, in stream order. Throws when the buffer is not PGS. */
export const readPgsDisplaySets = (buf: Uint8Array): DisplaySet[] => {
  if (buf.length < PGS_HEADER || buf[0] !== 0x50 || buf[1] !== 0x47) throw new Error('not a PGS stream (missing "PG" magic)');
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const sets: DisplaySet[] = [];
  let open: DisplaySet | null = null;
  let pos = 0;
  while (pos + PGS_HEADER <= buf.length) {
    if (buf[pos] !== 0x50 || buf[pos + 1] !== 0x47) throw new Error(`PGS segment without "PG" magic at byte ${pos}`);
    const pts = view.getUint32(pos + 2);
    const type = buf[pos + 10];
    const size = view.getUint16(pos + 11);
    const payload = pos + PGS_HEADER;
    const next = payload + size;
    if (type === PCS) {
      // composition_state at payload offset 7, number_of_composition_objects at 10.
      open = {
        start: pos,
        end: next,
        ptsMs: pts / 90,
        objects: buf[payload + 10] ?? 0,
        acquisition: (buf[payload + 7] ?? COMPOSITION_NORMAL) !== COMPOSITION_NORMAL,
      };
    }
    if (open) open.end = next;
    if (type === END && open) {
      sets.push(open);
      open = null;
    }
    pos = next;
  }
  return sets;
};

/** One `.sup` per window that shows at least one picture; each decodes on its own. */
export const cutPgsPieces = (buf: Uint8Array, pieceSeconds: number): Array<CutPiece<Uint8Array>> => {
  const pieceMs = pieceSeconds * 1000;
  const sets = readPgsDisplaySets(buf);
  // A set with objects shows from its PTS until the next set (the clear, or the next picture).
  const visible = new Map<number, number[]>();
  sets.forEach((set, i) => {
    if (set.objects === 0) return;
    const endMs = sets[i + 1]?.ptsMs ?? set.ptsMs + 10_000;
    for (const index of windowsOf(set.ptsMs, endMs, pieceMs)) {
      const list = visible.get(index) ?? [];
      list.push(i);
      visible.set(index, list);
    }
  });
  return [...visible.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, shown]) => {
      let first = shown[0]!;
      // Objects and palettes a normal composition shows were defined at the last acquisition point.
      while (first > 0 && !sets[first]!.acquisition) first -= 1;
      const last = Math.min(sets.length - 1, shown[shown.length - 1]! + 1);
      return { index, content: buf.slice(sets[first]!.start, sets[last]!.end) };
    });
};

// --- ffmpeg / ffprobe --------------------------------------------------------------------------------------------

const run = (command: string, args: string[], signal?: AbortSignal): Promise<string> => {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  // windowsHide: as ffprobePackets.ts, no console window per child on Windows.
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], signal, windowsHide: true });
  const out: Buffer[] = [];
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  child.on("error", reject);
  child.on("close", (code) => {
    if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
    else reject(new Error(`${command} exited ${code}: ${stderr.trim()}`));
  });
  return promise;
};

type ProbedPacket = { ptsMs: number; durationMs: number | null };

const probePackets = async (ffprobePath: string, inputPath: string, signal?: AbortSignal): Promise<ProbedPacket[]> => {
  const json = JSON.parse(
    await run(ffprobePath, ["-v", "error", "-select_streams", "s:0", "-show_entries", "packet=pts_time,duration_time", "-of", "json", inputPath], signal)
  ) as { packets?: Array<{ pts_time?: string; duration_time?: string }> };
  return (json.packets ?? [])
    .map((p) => ({ ptsMs: Number(p.pts_time) * 1000, durationMs: p.duration_time ? Number(p.duration_time) * 1000 : null }))
    .filter((p) => Number.isFinite(p.ptsMs))
    .map((p) => ({ ...p, durationMs: p.durationMs !== null && Number.isFinite(p.durationMs) && p.durationMs > 0 ? p.durationMs : null }))
    .sort((a, b) => a.ptsMs - b.ptsMs);
};

/**
 * One Matroska file per window that shows at least one packet: a stream copy of the packets from the first one
 * visible in the window through the last one starting in it, original timestamps kept.
 */
export const cutMatroskaPieces = async (options: {
  inputPath: string;
  outDir: string;
  ffmpegPath: string;
  ffprobePath: string;
  pieceSeconds: number;
  signal?: AbortSignal;
}): Promise<Array<CutPiece<string>>> => {
  const pieceMs = options.pieceSeconds * 1000;
  const packets = await probePackets(options.ffprobePath, options.inputPath, options.signal);
  const range = new Map<number, { firstMs: number; lastMs: number }>();
  packets.forEach((packet, i) => {
    const endMs = packet.durationMs !== null ? packet.ptsMs + packet.durationMs : (packets[i + 1]?.ptsMs ?? packet.ptsMs + 10_000);
    for (const index of windowsOf(packet.ptsMs, endMs, pieceMs)) {
      const known = range.get(index);
      range.set(index, { firstMs: Math.min(known?.firstMs ?? Infinity, packet.ptsMs), lastMs: Math.max(known?.lastMs ?? -Infinity, packet.ptsMs) });
    }
  });
  const pieces: Array<CutPiece<string>> = [];
  for (const [index, { firstMs, lastMs }] of [...range.entries()].sort(([a], [b]) => a - b)) {
    const outPath = join(options.outDir, `piece-${index}.mkv`);
    // Output-side -ss/-to on input time, then shift back by the same amount: packets keep their own PTS.
    const from = (Math.max(0, firstMs - 1) / 1000).toFixed(3);
    await run(
      options.ffmpegPath,
      ["-y", "-v", "error", "-i", options.inputPath, "-map", "0:s:0", "-ss", from, "-to", ((lastMs + 1) / 1000).toFixed(3), "-output_ts_offset", from, "-c", "copy", "-f", "matroska", outPath],
      options.signal
    );
    pieces.push({ index, content: outPath });
  }
  return pieces;
};

/** Converts a text subtitle ffmpeg reads (VTT, ASS, SSA, MicroDVD, …) to SRT. */
export const convertTextSubtitleToSrt = async (options: {
  inputPath: string;
  outPath: string;
  ffmpegPath: string;
  signal?: AbortSignal;
}): Promise<string> => {
  await run(options.ffmpegPath, ["-y", "-v", "error", "-i", options.inputPath, "-map", "0:s:0", "-c:s", "srt", "-f", "srt", options.outPath], options.signal);
  return readFile(options.outPath, "utf8");
};

// --- one track ---------------------------------------------------------------------------------------------------

/** Piece container of a stored track, from its bytes (PGS magic, EBML header) and its stored `format`. */
export const subtitlePieceFormat = (bytes: Uint8Array, storedFormat: string | null): SubtitlePieceFormat => {
  if (bytes[0] === 0x50 && bytes[1] === 0x47) return "sup";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "mkv";
  const format = storedFormat?.toLowerCase() ?? null;
  if (format && PGS_SUBTITLE_FORMATS[format]) return "sup";
  if (format && PICTURE_SUBTITLE_FORMATS.includes(format)) return "mkv";
  return "srt";
};

const needsSrtConversion = (text: string, storedFormat: string | null): boolean => {
  const format = storedFormat?.toLowerCase() ?? null;
  if (format && ["vtt", "webvtt", "ass", "ssa", "sub", "txt", "microdvd"].includes(format)) return true;
  const head = text.replace(/^\uFEFF/, "").trimStart().slice(0, 16);
  return head.startsWith("WEBVTT") || head.startsWith("[Script Info]") || head.startsWith("{");
};

export type SubtitlePieceFile = { index: number; filePath: string; sizeBytes: number };

/**
 * Cut the stored track at `inputPath` into piece files under `outDir` (which must exist). Returns the piece
 * container and the files in window order; an empty list when nothing is ever on screen.
 */
export type CutSubtitlePiecesOptions = {
  inputPath: string;
  storedFormat: string | null;
  /** Must exist; the pieces are written here. */
  outDir: string;
  ffmpegPath: string;
  ffprobePath: string;
  pieceSeconds: number;
  signal?: AbortSignal;
  log?: SubtitlePieceLog;
};

export type CutSubtitlePiecesResult = { format: SubtitlePieceFormat; pieces: SubtitlePieceFile[] };

export const cutSubtitlePieces = async (options: CutSubtitlePiecesOptions): Promise<CutSubtitlePiecesResult> => {
  const log = options.log ?? (() => undefined);
  const bytes = await readFile(options.inputPath);
  const format = subtitlePieceFormat(bytes, options.storedFormat);
  const files: SubtitlePieceFile[] = [];
  const write = async (index: number, ext: string, content: string | Uint8Array) => {
    const filePath = join(options.outDir, `piece-${index}.${ext}`);
    await writeFile(filePath, content);
    files.push({ index, filePath, sizeBytes: typeof content === "string" ? Buffer.byteLength(content) : content.byteLength });
  };
  if (format === "sup") {
    for (const piece of cutPgsPieces(bytes, options.pieceSeconds)) await write(piece.index, "sup", piece.content);
  } else if (format === "mkv") {
    for (const piece of await cutMatroskaPieces({ ...options })) {
      files.push({ index: piece.index, filePath: piece.content, sizeBytes: (await readFile(piece.content)).byteLength });
    }
  } else {
    let text = bytes.toString("utf8");
    if (needsSrtConversion(text, options.storedFormat)) {
      const ext = options.storedFormat?.toLowerCase() || "vtt";
      const source = join(options.outDir, `source.${ext}`);
      await writeFile(source, bytes);
      text = await convertTextSubtitleToSrt({ inputPath: source, outPath: join(options.outDir, "source.srt"), ffmpegPath: options.ffmpegPath, signal: options.signal });
      log("[subtitle-pieces] cut.converted", { storedFormat: options.storedFormat, srtBytes: Buffer.byteLength(text) });
    }
    for (const piece of cutSrtPieces(text, options.pieceSeconds)) await write(piece.index, "srt", piece.content);
  }
  log("[subtitle-pieces] cut.done", {
    format,
    storedFormat: options.storedFormat,
    inputBytes: bytes.byteLength,
    pieces: files.length,
    indices: files.map((file) => file.index),
  });
  return { format, pieces: files };
};
