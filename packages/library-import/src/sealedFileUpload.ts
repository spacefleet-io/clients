import { sealMediaObjectWithPadding } from "@space/media-crypto";
import type { openStorageUploadSession, uploadStorageObjectViaTunnel } from "@space/library-db-runtime/api";
import type { SpaceAppId } from "@space/shared/appScope";
import type { ChunkSlots } from "./chunkSlots";
import type { ConnectionHold } from "./connection";

/** The storage calls an upload makes; tests swap them for in-memory fakes. */
export type SealedUploadTransport = {
  upload: typeof uploadStorageObjectViaTunnel;
  /** One reused session per upload lane; without it every chunk goes through `upload` (its own session). */
  openUploadSession?: typeof openStorageUploadSession;
};

/** One stored chunk of a file: its object and the part of the file it holds. */
export type SealedFileChunk = { idx: number; objectKey: string; plainOffset: number; plainSize: number };

/** A piece read when its turn comes, for a file too large to hold. `length` is known from the start. */
export type LaterPiece = { length: number; read: () => Promise<Uint8Array> };

export type SealedFileUpload = SealedUploadTransport & {
  token: string;
  appId: SpaceAppId;
  /** All chunks of one file go to one placement. */
  placementId: string;
  libraryKey: Buffer;
  /** The file, cut in the order its bytes come. */
  pieces: ReadonlyArray<Uint8Array | LaterPiece>;
  /** What each piece declares it counts for (STOR-USE-02); its own size without them. */
  declaredBytes?: readonly number[];
  chunkKey: (idx: number) => string;
  clientType: string;
  /** Each stored chunk's declared bytes. */
  onChunk?: (declaredBytes: number) => void;
  signal?: AbortSignal;
  /** The import's chunk slots; each chunk holds one while it uploads. */
  slots?: ChunkSlots;
  /** The import's wait for a lost connection; without it a chunk the connection drops fails the file. */
  hold?: ConnectionHold;
};

/** Chunks of one file in flight at once, each lane on its own reused upload session (PAR-UP-02). */
const UPLOAD_LANES = 4;

/** The file cut into pieces of `size` bytes, the last one with the rest; views on `bytes`, nothing is copied. */
export const cutIntoPieces = (bytes: Uint8Array, size: number): Uint8Array[] =>
  Array.from({ length: Math.ceil(bytes.length / size) }, (_, idx) => bytes.subarray(idx * size, (idx + 1) * size));

/**
 * Seals and uploads one file as SFV1 chunks on its own placement; returns the chunks in order. UPLOAD_LANES lanes take
 * the next chunk in turn; each lane keeps one upload session (and its websocket) for all its chunks instead of opening
 * one per chunk.
 */
export const uploadSealedFile = async (input: SealedFileUpload): Promise<SealedFileChunk[]> => {
  const { pieces, placementId, clientType, appId } = input;
  const offsets: number[] = [];
  pieces.reduce((offset, piece) => (offsets.push(offset), offset + piece.length), 0);
  const count = pieces.length;
  const chunks: SealedFileChunk[] = new Array(count);
  let next = 0;
  let failed = false;
  const lane = async () => {
    const session = input.openUploadSession?.(input.token, { placementId, clientType }, appId);
    try {
      while (!failed && next < count) {
        input.signal?.throwIfAborted();
        const release = await input.slots?.take(input.signal);
        try {
          // A cancel or a failed lane while this one waited for its slot: it takes no new chunk.
          input.signal?.throwIfAborted();
          if (failed || next >= count) break;
          const idx = next++;
          const piece = pieces[idx]!;
          const plain = "read" in piece ? await piece.read() : piece;
          if (plain.length !== piece.length) throw new Error(`piece ${idx} holds ${plain.length} of its ${piece.length} bytes`);
          const sealed = new Uint8Array(sealMediaObjectWithPadding(plain, input.libraryKey));
          const key = input.chunkKey(idx);
          // STOR-USE-02: the file counts at the size of the file the user picked, one piece's share at a time.
          const declaredBytes = input.declaredBytes?.[idx] ?? plain.length;
          const options = { objectNamespace: "media", contentType: "application/octet-stream", counting: { role: "source" as const, declaredBytes } };
          const send = () =>
            session ? session.upload(key, sealed, options) : input.upload(input.token, key, sealed, { ...options, placementId, clientType }, appId);
          const objectKey = await (input.hold ? input.hold.run(send, input.signal) : send());
          chunks[idx] = { idx, objectKey, plainOffset: offsets[idx]!, plainSize: plain.length };
          input.onChunk?.(declaredBytes);
        } finally {
          await release?.();
        }
      }
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      await session?.close().catch(() => undefined);
    }
  };
  // Every lane has stopped (and closed its session) before the file counts as failed: no upload outlives it.
  const lanes = await Promise.allSettled(Array.from({ length: Math.min(UPLOAD_LANES, count) }, lane));
  const failure = lanes.find((settled) => settled.status === "rejected");
  if (failure) throw failure.reason;
  // A cancel that came while the last chunks were in flight still stops the import before this file is recorded.
  input.signal?.throwIfAborted();
  return chunks;
};
