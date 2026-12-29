/**
 * Opening a book on a device: its file is fetched and decrypted in memory only, and the place reached is kept per
 * profile (DODO-READ-05), like the look they chose (DODO-READ-06). The computer and the phone hand in their own
 * session, library, download and storage.
 */
import { retry } from "@space/shared/retry";
import { isSubscriptionUnpaidError } from "@space/shared/subscriptionUnpaid";
import type { ReadingLook } from "@space/dodo-library-db-definition";
import {
  createReadingPlaces,
  type EditReadingRecords,
  type ReadingPlace,
  type ReadingPlaces,
  type ReadingPlacesOptions,
  type ReadingRecords,
} from "./positions";

/** Long enough that reading on does not publish the library at every page. */
const PUBLISH_EVERY_MS = 5 * 60_000;
/** How long opening a book waits for the place another device reached; after that the last one seen here is used. */
const REFRESH_WAIT_MS = 3_000;
const PIECES_AT_ONCE = 6;

/** The file the reader opens for a book, and its sealed pieces in the account's storage. */
export type BookFile = {
  fileId: string;
  sizeBytes: number;
  chunks: { objectKey: string; plainOffset: number }[];
};

/** The pieces of every readable file of one book, or of every book without `bookId`; EPUB for now (DODO-FMT-01). */
export const bookChunksSql = (oneBook: boolean) => `
  SELECT f.id, f.book_id, f.size_bytes, c.object_key, c.plain_offset
  FROM book_files f JOIN book_file_chunks c ON c.book_file_id = f.id
  WHERE f.format = 'epub'${oneBook ? " AND f.book_id = ?" : ""}
  ORDER BY f.created_at, f.id, c.idx`;
export type BookChunkRow = { id: string; book_id: string; size_bytes: number; object_key: string; plain_offset: number };

/** The first readable file of each book. */
export const bookFilesOf = (rows: readonly BookChunkRow[]) => {
  const files = new Map<string, BookFile>();
  for (const row of rows) {
    let file = files.get(row.book_id);
    if (!file) files.set(row.book_id, (file = { fileId: row.id, sizeBytes: row.size_bytes, chunks: [] }));
    if (file.fileId === row.id) file.chunks.push({ objectKey: row.object_key, plainOffset: row.plain_offset });
  }
  return files;
};

/** A book's bytes, the profile's place in it and their look, or why it did not open. */
export type OpenBookAnswer =
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; place: ReadingPlace | null; look: ReadingLook }
  | { ok: false; reason: "unpaid" | "failed" };

export type ReadingAccount = { userId: string; token: string; libraryKeyBase64: string };

/** The account's library as this device last saw it. */
export type ReadingLibrary = {
  /** Makes sure a library is open; rejects when none can be. */
  open: () => Promise<unknown>;
  /** Reads the server's library if it is newer. A failure leaves the one open. */
  refresh: () => Promise<unknown>;
  file: (bookId: string) => BookFile | null | Promise<BookFile | null>;
  records: () => ReadingRecords | Promise<ReadingRecords>;
  editRecords: EditReadingRecords;
};

export type BookReadingOptions = Pick<ReadingPlacesOptions, "storage" | "newDeviceId" | "log" | "fail"> & {
  /** The signed-in account with its library key, or null. */
  account: () => ReadingAccount | null;
  /** The profile that reads, or null. */
  profileId: () => string | null;
  library: ReadingLibrary;
  download: (token: string, objectKey: string, profileId: string) => Promise<Uint8Array>;
  unseal: (sealed: Uint8Array, libraryKeyBase64: string) => Uint8Array | Promise<Uint8Array>;
};

export type BookReading = Pick<ReadingPlaces, "load" | "flush" | "writes" | "move"> & {
  /** The profile opens a book; any book still open or opening is left. Never rejects. */
  open: (bookId: string) => Promise<OpenBookAnswer>;
  close: () => Promise<void>;
  /** The profile reading the open book chose another look, for all its books. */
  setLook: (look: ReadingLook) => void;
  /** A deleted profile's places and look go with it (ACCT-PROF-02); a promoted one keeps its id, so nothing moves. */
  dropProfile: (profileId: string) => Promise<void>;
  /** The profiles with a place or a look in the library open here. */
  profileIds: () => Promise<string[]>;
};

/** A refusal that asking again would only repeat. */
const isFinal = (error: unknown) => {
  const { status, message } = error as { status?: unknown; message?: unknown };
  return (
    (typeof status === "number" && status >= 400 && status < 500 && status !== 429) ||
    (typeof message === "string" && message.startsWith("TUNNEL_DOWNLOAD_ERROR_"))
  );
};

/** Set once the opening is over. Not an AbortSignal: React Native's has neither `reason` nor `throwIfAborted`. */
type Opening = { stopped: Error | null };

const goOn = (opening: Opening) => {
  if (opening.stopped) throw opening.stopped;
};

export const createBookReading = (options: BookReadingOptions): BookReading => {
  const { account: signedIn, library, download, unseal, log, fail } = options;
  /** The book being fetched; stopped when it is closed first, so a slow download never becomes the open book. */
  let opening: Opening | null = null;
  /** The profile reading the open book. */
  let reader: string | null = null;

  const places = createReadingPlaces({
    storage: options.storage,
    userId: () => signedIn()?.userId ?? null,
    newDeviceId: options.newDeviceId,
    now: Date.now,
    edit: library.editRecords,
    publishEveryMs: PUBLISH_EVERY_MS,
    log,
    fail,
  });

  const leave = (why: string) => {
    if (opening) opening.stopped ??= new Error(why);
    opening = null;
    reader = null;
  };

  const fetchFile = async (file: BookFile, account: ReadingAccount, profileId: string, mine: Opening) => {
    const bytes = new Uint8Array(file.sizeBytes);
    const pieces = file.chunks.values();
    const fetchPieces = async () => {
      for (const { objectKey, plainOffset } of pieces) {
        const sealed = await retry(
          () => {
            goOn(mine);
            return download(account.token, objectKey, profileId);
          },
          { attempts: 3, backoffMs: (attempt) => 250 * attempt, retryable: (error) => !mine.stopped && !isFinal(error) },
        );
        goOn(mine);
        bytes.set(await unseal(sealed, account.libraryKeyBase64), plainOffset);
      }
    };
    try {
      await Promise.all(Array.from({ length: PIECES_AT_ONCE }, fetchPieces));
    } catch (error) {
      mine.stopped ??= error instanceof Error ? error : new Error(String(error));
      throw error;
    }
    return bytes;
  };

  const open = async (bookId: string): Promise<OpenBookAnswer> => {
    leave("another book was opened");
    const mine: Opening = { stopped: null };
    opening = mine;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const account = signedIn();
      const profileId = options.profileId();
      if (!account || !profileId) throw new Error(account ? "no profile is reading" : "not signed in");
      await library.open();
      const file = await library.file(bookId);
      if (!file) throw new Error("the book has no file to read");
      const waitedEnough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, REFRESH_WAIT_MS);
      });
      const refreshed = library.refresh().catch((error: unknown) => {
        log(`[reading] the library could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
      });
      const [bytes] = await Promise.all([fetchFile(file, account, profileId, mine), Promise.race([refreshed, waitedEnough])]);
      const { positions, looks } = await library.records();
      goOn(mine);
      if (signedIn()?.userId !== account.userId) throw new Error("the account left");
      const stored = positions.find((row) => row.profileId === profileId && row.bookId === bookId) ?? null;
      const place = places.open({ profileId, bookId, fileId: file.fileId, stored });
      const look = places.look({ profileId, stored: looks.find((row) => row.profileId === profileId) ?? null });
      reader = profileId;
      log(`[reading] opened a book of ${file.sizeBytes} bytes in ${file.chunks.length} pieces${place ? " at its place" : ""}`);
      return { ok: true, bytes, place, look };
    } catch (error) {
      const line = `[reading] could not open the book: ${error instanceof Error ? error.message : String(error)}`;
      if (opening === mine) fail(line);
      else log(line);
      return { ok: false, reason: isSubscriptionUnpaidError(error) ? "unpaid" : "failed" };
    } finally {
      clearTimeout(timer);
      if (opening === mine) opening = null;
    }
  };

  return {
    load: places.load,
    flush: places.flush,
    writes: places.writes,
    move: places.move,
    open,
    close: () => {
      leave("the book was closed");
      return places.close();
    },
    setLook: (look) => {
      if (reader) places.setLook(reader, look);
    },
    dropProfile: async (profileId) => {
      const account = signedIn();
      if (!account) throw new Error("not signed in");
      places.drop(account.userId, profileId);
      if (reader === profileId) reader = null;
      await library.editRecords(({ positions, looks }) =>
        [...positions, ...looks].some((row) => row.profileId === profileId) ? [{ type: "profile_reading.clear", payload: { profileId } }] : [],
      );
    },
    profileIds: async () => {
      const { positions, looks } = await library.records();
      return [...new Set([...positions, ...looks].map((row) => row.profileId))];
    },
  };
};
