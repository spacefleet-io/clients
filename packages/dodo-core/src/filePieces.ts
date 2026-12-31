/**
 * One book file read while it is still arriving: any part of it, decrypted in memory only, from the pieces kept on this
 * device or the server's, which are then kept here (DODO-OFFL-02).
 */
import { withRequestTimeout } from "@space/shared/api";
import { retry } from "@space/shared/retry";
import type { BookKeeping } from "./keptBooks";

/** The file the reader opens for a book, and its sealed pieces in the account's storage. */
export type BookFile = {
  /** The library row it belongs to: of an ebook with its audiobook, each version has its own. */
  bookId: string;
  fileId: string;
  sizeBytes: number;
  chunks: { objectKey: string; plainOffset: number }[];
};

/** Set once nobody wants the file any more. Not an AbortSignal: React Native's has neither `reason` nor `throwIfAborted`. */
export type Wanted = { stopped: Error | null };

/** The pieces last read stay decrypted: a page is read in many small parts. */
const PIECES_IN_MEMORY = 8;
/** How long a lost connection is left alone before an open book asks for its missing pieces again. */
const PATIENT_WAIT_MS = 5_000;
/**
 * A connection can die without a word, and React Native waits for its answer for ever. Long enough for four pieces of
 * 1 MB side by side on a slow link.
 */
const PIECE_LIMIT_MS = 120_000;
/** What a page learns from one part makes it ask for the next: the rest of the file waits this long after the last one. */
const PAGE_FIRST_MS = 300;
const LOOK_AGAIN_MS = 100;

export const goOn = (wanted: Wanted) => {
  if (wanted.stopped) throw wanted.stopped;
};

/** A refusal that asking again would only repeat. */
const isFinal = (error: unknown) => {
  const { status, message } = error as { status?: unknown; message?: unknown };
  return (
    (typeof status === "number" && status >= 400 && status < 500 && status !== 429) ||
    (typeof message === "string" && message.startsWith("TUNNEL_DOWNLOAD_ERROR_"))
  );
};

export type FilePiecesOptions = {
  file: BookFile;
  wanted: Wanted;
  keeping: Pick<BookKeeping, "read" | "write">;
  /** Asked before each download; a no ends everything. */
  mayDownload: () => boolean;
  download: (objectKey: string) => Promise<Uint8Array>;
  unseal: (sealed: Uint8Array) => Uint8Array | Promise<Uint8Array>;
  log: (line: string) => void;
};

export type FilePieces = {
  /** The part asked for, shorter at the end of the file. */
  read: (offset: number, length: number) => Promise<Uint8Array<ArrayBuffer>>;
  /** Has every piece on this device. `patient` waits for a lost connection to return instead of giving up. */
  fetchAll: (atOnce: number, patient: boolean) => Promise<void>;
};

type Piece = { plain: Uint8Array; written: Promise<void> };

export const openFilePieces = ({ file, wanted, keeping, mayDownload, download, unseal, log }: FilePiecesOptions): FilePieces => {
  const chunks = [...file.chunks].sort((a, b) => a.plainOffset - b.plainOffset);
  const onTheirWay = new Map<string, Promise<Piece>>();
  /** The one read last is at the end. */
  const inMemory = new Map<string, Uint8Array>();
  /** Each counts until a moment after its answer. */
  let partsAsked = 0;

  const pageIsServed = async () => {
    while (!wanted.stopped && partsAsked > 0) {
      await new Promise<void>((resolve) => { setTimeout(resolve, LOOK_AGAIN_MS); });
    }
    goOn(wanted);
  };

  /** Null when it is missing or damaged, so it is fetched again. */
  const readKept = async (objectKey: string) => {
    const sealed = await keeping.read(objectKey);
    if (!sealed) return null;
    try {
      return await unseal(sealed);
    } catch (error) {
      log(`[reading] a kept piece is damaged: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };

  const load = async (objectKey: string): Promise<Piece> => {
    const here = await readKept(objectKey);
    goOn(wanted);
    if (here) return { plain: here, written: Promise.resolve() };
    const sealed = await retry(
      () => {
        if (!mayDownload()) wanted.stopped ??= new Error("no connection this download may use");
        goOn(wanted);
        return withRequestTimeout(() => download(objectKey), PIECE_LIMIT_MS);
      },
      { attempts: 3, backoffMs: (attempt) => 250 * attempt, retryable: (error) => !wanted.stopped && !isFinal(error) },
    );
    goOn(wanted);
    const plain = await unseal(sealed);
    goOn(wanted);
    return { plain, written: keeping.write(objectKey, sealed) };
  };

  /** Asked for twice before it is kept here, a piece is loaded once: until then it can be read from nowhere else. */
  const piece = (objectKey: string) => {
    const known = onTheirWay.get(objectKey);
    if (known) return known;
    const loading = load(objectKey);
    onTheirWay.set(objectKey, loading);
    const forget = () => void onTheirWay.delete(objectKey);
    loading.then(({ written }) => written).then(forget, forget);
    return loading;
  };

  const plainOf = async (objectKey: string) => {
    const plain = inMemory.get(objectKey) ?? (await piece(objectKey)).plain;
    inMemory.delete(objectKey);
    inMemory.set(objectKey, plain);
    if (inMemory.size > PIECES_IN_MEMORY) inMemory.delete(inMemory.keys().next().value!);
    return plain;
  };

  return {
    read: async (offset, length) => {
      goOn(wanted);
      const start = Math.max(0, Math.min(offset, file.sizeBytes));
      const end = Math.max(start, Math.min(start + length, file.sizeBytes));
      const part = new Uint8Array(end - start);
      partsAsked += 1;
      try {
        await Promise.all(
          chunks.map(async ({ objectKey, plainOffset }, index) => {
            if (plainOffset >= end || (chunks[index + 1]?.plainOffset ?? file.sizeBytes) <= start) return;
            const plain = await plainOf(objectKey);
            part.set(plain.subarray(Math.max(0, start - plainOffset), end - plainOffset), Math.max(0, plainOffset - start));
          }),
        );
      } finally {
        setTimeout(() => { partsAsked -= 1; }, PAGE_FIRST_MS);
      }
      goOn(wanted);
      return part;
    },
    fetchAll: async (atOnce, patient) => {
      const waiting = chunks.values();
      let failed = false;
      const fetchPieces = async () => {
        for (const { objectKey } of waiting) {
          try {
            await pageIsServed();
            const { written } = await retry(() => piece(objectKey), {
              attempts: patient ? Infinity : 1,
              backoffMs: () => PATIENT_WAIT_MS,
              retryable: (error) => !wanted.stopped && !isFinal(error),
            });
            await written;
            goOn(wanted);
          } catch (error) {
            failed = true;
            throw error;
          }
          if (failed) return;
        }
      };
      await Promise.all(Array.from({ length: atOnce }, fetchPieces));
    },
  };
};
