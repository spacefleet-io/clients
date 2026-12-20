/**
 * PLAY-TRACK-10: every stored subtitle track is also cut into standalone pieces of SUBTITLE_PIECE_SECONDS each,
 * so a player loads only the piece for the current moment and the next one, never the whole track
 * (PLAY-TRACK-07). Kept in `media_subtitles.pieces` (JSON, additive): the whole file at `object_key` stays,
 * for players that do not read pieces and as the fallback.
 *
 * Piece `index` covers [index * pieceSeconds, (index + 1) * pieceSeconds) and carries every subtitle event
 * visible at any moment of that window, at its original (absolute) time. A window with nothing on screen has
 * no piece. `sourceKey` is the `object_key` the pieces were cut from: an index cut from an older file is stale
 * and read as absent.
 */

export const SUBTITLE_PIECES_VERSION = 1;
export const SUBTITLE_PIECE_SECONDS = 300;

/** Container of the pieces: SRT text, a PGS `.sup`, or Matroska for VobSub / DVB. */
export type SubtitlePieceFormat = "srt" | "sup" | "mkv";
const PIECE_FORMATS: ReadonlyArray<SubtitlePieceFormat> = ["srt", "sup", "mkv"];

export type SubtitlePiece = { index: number; objectKey: string; sizeBytes: number | null };

export type SubtitlePieces = {
  version: number;
  pieceSeconds: number;
  sourceKey: string;
  format: SubtitlePieceFormat;
  pieces: SubtitlePiece[];
};

/**
 * Parse the stored JSON column; anything malformed reads as "no pieces". With `objectKey`, an index cut from
 * another file than the row's current `object_key` reads as "no pieces" too.
 */
export const parseSubtitlePieces = (raw: unknown, objectKey?: string | null): SubtitlePieces | null => {
  if (raw === null || raw === undefined || raw === "") return null;
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const candidate = value as Partial<SubtitlePieces> | null;
  if (!candidate || typeof candidate !== "object" || !Array.isArray(candidate.pieces)) return null;
  const { pieceSeconds, sourceKey, format } = candidate;
  if (typeof pieceSeconds !== "number" || !Number.isFinite(pieceSeconds) || pieceSeconds <= 0) return null;
  if (typeof sourceKey !== "string" || sourceKey.length === 0) return null;
  if (!PIECE_FORMATS.includes(format as SubtitlePieceFormat)) return null;
  if (objectKey !== undefined && objectKey !== sourceKey) return null;
  const pieces = candidate.pieces
    .filter(
      (piece): piece is SubtitlePiece =>
        Boolean(piece) &&
        typeof piece.objectKey === "string" &&
        piece.objectKey.length > 0 &&
        Number.isInteger(piece.index) &&
        piece.index >= 0
    )
    .map((piece) => ({
      index: piece.index,
      objectKey: piece.objectKey,
      sizeBytes: typeof piece.sizeBytes === "number" && Number.isFinite(piece.sizeBytes) ? piece.sizeBytes : null,
    }))
    .sort((a, b) => a.index - b.index);
  return { version: SUBTITLE_PIECES_VERSION, pieceSeconds, sourceKey, format: format as SubtitlePieceFormat, pieces };
};

/** Object keys of every piece (deletion walks, storage checks). */
export const subtitlePieceKeys = (pieces: SubtitlePieces | null | undefined): string[] =>
  pieces ? pieces.pieces.map((piece) => piece.objectKey) : [];

export type SubtitlePieceWindow = {
  /** Index of the window `seconds` falls in. */
  currentIndex: number;
  /** The pieces to hold now: the current window's and the next window's, those that exist, in order. */
  hold: SubtitlePiece[];
};

/** Which pieces a player holds at `seconds` (PLAY-TRACK-07): the current one and the next one ahead, nothing else. */
export const subtitlePieceWindow = (pieces: SubtitlePieces, seconds: number): SubtitlePieceWindow => {
  const t = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const currentIndex = Math.floor(t / pieces.pieceSeconds);
  const hold = pieces.pieces.filter((piece) => piece.index === currentIndex || piece.index === currentIndex + 1);
  return { currentIndex, hold };
};

export type SubtitlePiecePlan = {
  /** Pieces of the window not held yet, in order: the current one first, so it is shown soonest after a seek. */
  add: SubtitlePiece[];
  /**
   * The piece to show: the current window's, else the next one (the current window has nothing on screen, so showing
   * the next piece early shows nothing until its first cue). Null when neither exists.
   */
  show: number | null;
  /** Held pieces outside the window: passed, or left behind by a seek. */
  drop: number[];
};

/**
 * What a player following a pieced subtitle does at `seconds` (PLAY-TRACK-07), given the piece indexes it `held`:
 * load the missing pieces of the window, show the right one, drop the ones outside it. Each player applies the plan
 * to its own mpv (phone and TV, desktop).
 */
export const planSubtitlePieces = (pieces: SubtitlePieces, held: Iterable<number>, seconds: number): SubtitlePiecePlan => {
  const { currentIndex, hold } = subtitlePieceWindow(pieces, seconds);
  const heldSet = new Set(held);
  const keep = new Set(hold.map((piece) => piece.index));
  return {
    add: hold.filter((piece) => !heldSet.has(piece.index)),
    show: hold.find((piece) => piece.index === currentIndex)?.index ?? hold[0]?.index ?? null,
    drop: [...heldSet].filter((index) => !keep.has(index)).sort((a, b) => a - b),
  };
};
