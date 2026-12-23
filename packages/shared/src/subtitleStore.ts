/**
 * PLAY-TRACK-10: a text subtitle is stored whole and in its 5-minute pieces in one go, the moment it is first
 * uploaded, whichever app adds it. The runtime's background worker only cuts what this could not.
 */
import { cutCues, textSubtitleCues } from "./subtitleCut";
import { SUBTITLE_PIECE_SECONDS, SUBTITLE_PIECES_VERSION, type SubtitlePieces } from "./subtitlePieces";

/** Pieces uploaded at a time: a film has about 24 small ones and the user may be waiting for the subtitle. */
const PIECE_UPLOADS_AT_ONCE = 6;

export type UploadSubtitleDeps = {
  /** Encrypts and uploads one text to the vault, next to the media's other objects; returns its key. */
  upload: (content: string, format: string) => Promise<string>;
  /** Deletes a stored file nothing names; must not throw. Without it, one left behind waits for the leftover clean-up. */
  release?: (objectKey: string) => Promise<void>;
};

const log = (outcome: string, details: Record<string, unknown>) => console.info(`[subtitle-pieces] ${outcome}`, JSON.stringify(details));

/**
 * Cuts `content` and uploads its pieces, for the whole file already stored at `sourceKey`. Never throws: null when the
 * format cannot be cut here, a piece failed, or `signal` aborted (the pieces already stored are released), and the
 * subtitle is then stored whole.
 */
export const uploadSubtitlePieces = async (
  content: string,
  format: string,
  sourceKey: string,
  deps: UploadSubtitleDeps,
  signal?: AbortSignal
): Promise<SubtitlePieces | null> => {
  const startedAt = Date.now();
  const stored: SubtitlePieces["pieces"] = [];
  try {
    const cues = textSubtitleCues(content, format);
    // No cue read from a file someone added: leave it to the runtime's ffmpeg rather than record "nothing to show".
    if (!cues?.length) {
      log("add.not_cut", { format, cues: cues?.length ?? null });
      return null;
    }
    const cut = cutCues(cues, SUBTITLE_PIECE_SECONDS);
    let next = 0;
    let failure: { error: unknown } | null = null;
    const lane = async () => {
      while (next < cut.length && !failure && !signal?.aborted) {
        const piece = cut[next++]!;
        try {
          const objectKey = await deps.upload(piece.content, "srt");
          stored.push({ index: piece.index, objectKey, sizeBytes: new TextEncoder().encode(piece.content).length });
        } catch (error) {
          failure ??= { error };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PIECE_UPLOADS_AT_ONCE, cut.length) }, lane));
    // Every lane has ended, so no upload can land after the release below.
    if (failure) throw (failure as { error: unknown }).error;
    signal?.throwIfAborted();
    stored.sort((a, b) => a.index - b.index);
    log("add.stored", { format, pieces: stored.length, ms: Date.now() - startedAt });
    return { version: SUBTITLE_PIECES_VERSION, pieceSeconds: SUBTITLE_PIECE_SECONDS, sourceKey, format: "srt", pieces: stored };
  } catch (error) {
    log("add.failed", { format, uploaded: stored.length, aborted: signal?.aborted ?? false, error: String(error), ms: Date.now() - startedAt });
    if (deps.release) await Promise.all(stored.map((piece) => deps.release!(piece.objectKey)));
    return null;
  }
};

/** Stores a text subtitle whole, then in pieces. A host whose `upload` stores nothing (it returns "") gets no pieces. */
export const uploadSubtitleWithPieces = async (
  content: string,
  format: string,
  deps: UploadSubtitleDeps,
  signal?: AbortSignal
): Promise<{ objectKey: string; pieces: SubtitlePieces | null }> => {
  const objectKey = await deps.upload(content, format);
  const pieces = objectKey && !signal?.aborted ? await uploadSubtitlePieces(content, format, objectKey, deps, signal) : null;
  return { objectKey, pieces };
};
