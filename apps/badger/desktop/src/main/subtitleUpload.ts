/**
 * PLAY-TRACK-10: a subtitle file the user adds is stored whole and in its 5-minute pieces in one go, cut from the file
 * on this computer. ffmpeg cuts here, so every format works, picture subtitles included.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cutSubtitlePieces } from "@space/ingest-core/subtitlePieces";
import { subtitleFormatFromName } from "@space/shared/libraryTypes";
import { SUBTITLE_PIECE_SECONDS, SUBTITLE_PIECES_VERSION, type SubtitlePieces } from "@space/shared/subtitlePieces";

export type UploadedSubtitleFile = { key: string; sizeBytes: number; checksum: string };

/** Pieces uploaded at a time; the user is waiting for the subtitle. */
const PIECE_UPLOADS_AT_ONCE = 6;

/**
 * Uploads the file, then its pieces. A piece failure never fails the add: `pieces` is null, the runtime's worker cuts
 * the stored file, and the pieces already stored wait for the leftover clean-up (STOR-PLACE-06).
 */
export const uploadSubtitleFileWithPieces = async (
  path: string,
  deps: { upload: (path: string) => Promise<UploadedSubtitleFile>; ffmpegPath: string; ffprobePath: string }
): Promise<UploadedSubtitleFile & { pieces: SubtitlePieces | null }> => {
  const uploaded = await deps.upload(path);
  const startedAt = Date.now();
  const dir = await mkdtemp(join(tmpdir(), "sf-subtitle-pieces-"));
  try {
    const cut = await cutSubtitlePieces({
      inputPath: path,
      storedFormat: subtitleFormatFromName(path),
      outDir: dir,
      ffmpegPath: deps.ffmpegPath,
      ffprobePath: deps.ffprobePath,
      pieceSeconds: SUBTITLE_PIECE_SECONDS,
    });
    const pieces: SubtitlePieces["pieces"] = [];
    for (let at = 0; at < cut.pieces.length; at += PIECE_UPLOADS_AT_ONCE) {
      pieces.push(
        ...(await Promise.all(
          cut.pieces.slice(at, at + PIECE_UPLOADS_AT_ONCE).map(async (piece) => {
            const stored = await deps.upload(piece.filePath);
            return { index: piece.index, objectKey: stored.key, sizeBytes: stored.sizeBytes };
          })
        ))
      );
    }
    console.info("[subtitle-pieces] add.stored", { key: uploaded.key, pieces: pieces.length, ms: Date.now() - startedAt });
    return {
      ...uploaded,
      pieces: { version: SUBTITLE_PIECES_VERSION, pieceSeconds: SUBTITLE_PIECE_SECONDS, sourceKey: uploaded.key, format: cut.format, pieces },
    };
  } catch (error) {
    console.warn("[subtitle-pieces] add.failed", { key: uploaded.key, error: error instanceof Error ? error.message : String(error) });
    return { ...uploaded, pieces: null };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
