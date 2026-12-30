/**
 * Opening a book on a device: the reader asks for its parts (DODO-READ-11) while the rest of the file arrives to stay
 * here (DODO-OFFL-01), and the place reached is kept per profile (DODO-READ-05), like the look they chose (DODO-READ-06) and
 * their bookmarks and highlights (DODO-READ-07). The computer and the phone hand in their own session, library, download
 * and storage.
 */
import { isSubscriptionUnpaidError } from "@space/shared/subscriptionUnpaid";
import type { BookFormat, ReadingLook, ReadingMarkRow } from "@space/dodo-library-db-definition";
import { type BookFile, goOn, openFilePieces, type FilePieces, type Wanted } from "./filePieces";
import { createKeptBooks, type BookKeeping, type KeptBooks, type KeptBooksOptions } from "./keptBooks";
import { MARK_TEXT_LENGTH, type ReaderMark, type ReaderMarkChange } from "./marks";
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
/** What an open book still lacks leaves room for the parts being read. */
const PIECES_AT_ONCE = 4;
/** A book saved by hand leaves room for the open one. */
const SAVED_PIECES_AT_ONCE = 2;
/** The share read from which a closed book counts as finished: the last page's share includes the page itself. */
const FINISHED_AT = 0.99;

/** What the reader opens today (DODO-FMT-01); a book in any other format is listed but does not open. */
export const READER_FORMATS = ["epub", "pdf", "mobi", "azw3"] as const satisfies readonly BookFormat[];
export type ReaderFormat = (typeof READER_FORMATS)[number];
/** Its file: the first one added that the reader opens. */
export const READER_FILE_SQL = `f.format IN (${READER_FORMATS.map((format) => `'${format}'`).join(", ")})`;

/** The pieces of every readable file of one book, or of every book without `bookId`. */
export const bookChunksSql = (oneBook: boolean) => `
  SELECT f.id, f.book_id, f.size_bytes, c.object_key, c.plain_offset
  FROM book_files f JOIN book_file_chunks c ON c.book_file_id = f.id
  WHERE ${READER_FILE_SQL}${oneBook ? " AND f.book_id = ?" : ""}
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

/** The size of a book's file, the profile's place in it, their look and their marks, or why it did not open. */
export type OpenBookAnswer =
  | { ok: true; size: number; place: ReadingPlace | null; look: ReadingLook; marks: ReaderMark[] }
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

export type BookReadingOptions = Pick<ReadingPlacesOptions, "storage" | "log" | "fail"> & {
  /** A new random id, for this device and for each mark. */
  newId: () => string;
  /** The signed-in account with its library key, or null. */
  account: () => ReadingAccount | null;
  /** The profile that reads, or null. */
  profileId: () => string | null;
  /** The books kept on this device. */
  kept: Pick<KeptBooksOptions, "list" | "pieces">;
  /** Whether books saved by hand may download now: a phone waits for Wi-Fi (DODO-OFFL-04). Always, without it. */
  maySave?: () => boolean;
  library: ReadingLibrary;
  /** `profileId` is null for a book saved by hand while nobody is picked. */
  download: (token: string, objectKey: string, profileId: string | null) => Promise<Uint8Array>;
  unseal: (sealed: Uint8Array, libraryKeyBase64: string) => Uint8Array | Promise<Uint8Array>;
};

export type BookReading = Pick<ReadingPlaces, "load" | "flush" | "writes" | "move"> & {
  /** The profile opens a book; any book still open or opening is left. Never rejects. */
  open: (bookId: string) => Promise<OpenBookAnswer>;
  /** A part of the open book's file, decrypted. Rejects when it cannot be had now; asking again later may work. */
  read: FilePieces["read"];
  close: () => Promise<void>;
  /** The profile reading the open book chose another look, for all its books. */
  setLook: (look: ReadingLook) => void;
  /** Changes the marks of the open book, and answers with all of them. */
  changeMarks: (change: ReaderMarkChange) => ReaderMark[];
  /** A deleted profile's places, look and marks go with it (ACCT-PROF-02); a promoted one keeps its id, so nothing moves. */
  dropProfile: (profileId: string) => Promise<void>;
  /** The profiles with a place, a look or a mark in the library open here. */
  profileIds: () => Promise<string[]>;
  /** The books that open without the server (DODO-OFFL-03), and those still to download. */
  kept: Pick<KeptBooks, "view" | "watch">;
  /** Saves books on this device by hand (DODO-OFFL-04). They download in turn, after the answer. */
  save: (bookIds: readonly string[]) => Promise<void>;
  removeKept: (bookIds: readonly string[]) => Promise<void>;
  /** Goes on with the saved books still to download. Never rejects; ends when none can go on. */
  fetchSaved: () => Promise<void>;
  /**
   * Removes the kept books that left the library, or were not opened for 30 days, then goes on with the saved ones still
   * to download. For a library that has just loaded.
   */
  tidyKept: () => Promise<void>;
  /** Removes every kept book: the account left this device. */
  forgetKept: () => Promise<void>;
};

export const createBookReading = (options: BookReadingOptions): BookReading => {
  const { account: signedIn, library, download, unseal, log, fail, maySave = () => true } = options;
  /** The book being fetched; stopped when it is closed first, so a slow download never becomes the open book. */
  let opening: Wanted | null = null;
  /** The open book, the profile reading it and their marks in it. */
  let openBook: {
    profileId: string;
    bookId: string;
    fileId: string;
    fraction: number;
    marks: ReadingMarkRow[];
    pieces: FilePieces;
    wanted: Wanted;
  } | null = null;

  /** The book saved by hand that downloads now; stopped when it is removed or the account leaves. */
  let saving: { bookId: string; opening: Wanted; removed: boolean } | null = null;
  /** The waiting books the current round has tried: one that fails is tried again in the next round, not at once. */
  const tried = new Set<string>();
  let round: Promise<void> | null = null;

  const kept = createKeptBooks({ ...options.kept, now: Date.now, log, fail });

  const places = createReadingPlaces({
    storage: options.storage,
    userId: () => signedIn()?.userId ?? null,
    newDeviceId: options.newId,
    now: Date.now,
    edit: library.editRecords,
    publishEveryMs: PUBLISH_EVERY_MS,
    log,
    fail,
  });

  const leave = (why: string) => {
    if (opening) opening.stopped ??= new Error(why);
    opening = null;
    if (openBook) {
      openBook.wanted.stopped ??= new Error(why);
      kept.closed(openBook.bookId, openBook.profileId, openBook.fraction >= FINISHED_AT);
    }
    openBook = null;
  };

  /** The exact spot belongs to one file: a mark made in another file of the same book is only listed, at the share read. */
  const marksShown = (book: { fileId: string; marks: readonly ReadingMarkRow[] }) =>
    book.marks.map(
      ({ id, kind, cfi, fraction, text, chapter, colour, createdAt, fileId }): ReaderMark =>
        ({ id, kind, cfi: fileId === book.fileId ? cfi : "", fraction, text, chapter, colour, createdAt }),
    );

  const changeMarks = (change: ReaderMarkChange): ReaderMark[] => {
    if (!openBook) return [];
    const { profileId, bookId, fileId, marks } = openBook;
    if (change.type === "remove") {
      const gone = marks.find(({ id }) => id === change.id);
      if (gone) {
        openBook.marks = marks.filter((row) => row !== gone);
        places.changeMark(gone, "removed");
      }
      return marksShown(openBook);
    }
    const { mark } = change;
    const same = marks.find((row) => row.fileId === fileId && row.kind === mark.kind && row.cfi === mark.cfi);
    if (same?.colour === mark.colour) return marksShown(openBook);
    const text = mark.text.length > MARK_TEXT_LENGTH ? `${mark.text.slice(0, MARK_TEXT_LENGTH).trimEnd()}…` : mark.text;
    const row: ReadingMarkRow = same ? { ...same, colour: mark.colour } : { ...mark, text, id: options.newId(), profileId, bookId, fileId, createdAt: Date.now() };
    openBook.marks = same ? marks.map((entry) => (entry === same ? row : entry)) : [...marks, row];
    places.changeMark(row, same ? "changed" : "new");
    return marksShown(openBook);
  };

  /** `profileId` is null when nobody is picked. */
  const piecesOf = (file: BookFile, account: ReadingAccount, profileId: string | null, wanted: Wanted, keeping: BookKeeping, mayDownload: () => boolean) =>
    openFilePieces({
      file,
      wanted,
      keeping,
      mayDownload,
      // A book may stay open longer than its first token lasts.
      download: (objectKey) => download(signedIn()?.token ?? account.token, objectKey, profileId),
      unseal: (sealed) => unseal(sealed, account.libraryKeyBase64),
      log,
    });

  const saveBook = async (bookId: string) => {
    const account = signedIn();
    if (!account) return;
    const mine: Wanted = { stopped: null };
    const save = { bookId, opening: mine, removed: false };
    saving = save;
    let keeping: BookKeeping | undefined;
    try {
      const file = await library.file(bookId);
      goOn(mine);
      if (!file) return;
      keeping = kept.begin(file);
      await piecesOf(file, account, options.profileId(), mine, keeping, maySave).fetchAll(SAVED_PIECES_AT_ONCE, false);
      goOn(mine);
      keeping.done(bookId, null);
    } catch (error) {
      mine.stopped ??= error instanceof Error ? error : new Error(String(error));
      log(`[reading] a book is not saved yet: ${error instanceof Error ? error.message : String(error)}`);
      if (save.removed) keeping?.drop();
    } finally {
      keeping?.end();
      saving = null;
    }
  };

  const saveWaiting = async () => {
    while (signedIn() && maySave()) {
      const bookId = kept.view().waiting.find((id) => !tried.has(id));
      if (bookId === undefined) return;
      tried.add(bookId);
      await saveBook(bookId);
      // The list says the book is here before the next one is chosen.
      await kept.writes.idle();
    }
  };

  /** One round at a time: a call during a round makes it try every waiting book again. */
  const fetchSaved = () => {
    tried.clear();
    round ??= saveWaiting().finally(() => {
      round = null;
    });
    return round;
  };

  /** Goes on for as long as the book is open; it counts as kept only once every piece is here. */
  const keepOpenBook = async (keeping: BookKeeping, pieces: FilePieces, mine: Wanted, bookId: string, profileId: string, opened: Promise<boolean>) => {
    try {
      // A book kept whole is not read again: a missing or damaged piece is fetched when it is asked for.
      if (!keeping.whole) await pieces.fetchAll(PIECES_AT_ONCE, true);
      if (!(await opened)) return;
      goOn(mine);
      keeping.done(bookId, profileId);
    } catch (error) {
      log(`[reading] the open book is not kept: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      keeping.end();
    }
  };

  const open = async (bookId: string): Promise<OpenBookAnswer> => {
    leave("another book was opened");
    const mine: Wanted = { stopped: null };
    opening = mine;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settle: (worked: boolean) => void = () => {};
    // Executor form: Hermes does not guarantee `Promise.withResolvers`.
    const opened = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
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
      const keeping = kept.begin(file);
      const pieces = piecesOf(file, account, profileId, mine, keeping, () => signedIn()?.userId === account.userId);
      void keepOpenBook(keeping, pieces, mine, bookId, profileId, opened);
      // The reader needs both ends of the file first, and a book that cannot be had is said here.
      await Promise.all([pieces.read(0, 1), pieces.read(file.sizeBytes - 1, 1), Promise.race([refreshed, waitedEnough])]);
      const { positions, looks, marks } = await library.records();
      goOn(mine);
      if (signedIn()?.userId !== account.userId) throw new Error("the account left");
      const stored = positions.find((row) => row.profileId === profileId && row.bookId === bookId) ?? null;
      const place = places.open({ profileId, bookId, fileId: file.fileId, stored });
      const look = places.look({ profileId, stored: looks.find((row) => row.profileId === profileId) ?? null });
      openBook = { profileId, bookId, fileId: file.fileId, fraction: place?.fraction ?? 0, marks: places.marks({ profileId, bookId, stored: marks }), pieces, wanted: mine };
      settle(true);
      log(`[reading] opened a book of ${file.sizeBytes} bytes in ${file.chunks.length} pieces${place ? " at its place" : ""}`);
      return { ok: true, size: file.sizeBytes, place, look, marks: marksShown(openBook) };
    } catch (error) {
      mine.stopped ??= error instanceof Error ? error : new Error(String(error));
      const line = `[reading] could not open the book: ${error instanceof Error ? error.message : String(error)}`;
      if (opening === mine) fail(line);
      else log(line);
      return { ok: false, reason: isSubscriptionUnpaidError(error) ? "unpaid" : "failed" };
    } finally {
      settle(false);
      clearTimeout(timer);
      if (opening === mine) opening = null;
    }
  };

  return {
    load: async () => {
      await Promise.all([places.load(), kept.load()]);
    },
    flush: places.flush,
    writes: {
      pending: () => places.writes.pending() + kept.writes.pending(),
      idle: async () => {
        await Promise.all([places.writes.idle(), kept.writes.idle()]);
      },
    },
    move: (place) => {
      if (openBook) openBook.fraction = place.fraction;
      places.move(place);
    },
    open,
    read: async (offset, length) => {
      if (!openBook) throw new Error("no book is open");
      return openBook.pieces.read(offset, length);
    },
    close: async () => {
      leave("the book was closed");
      await Promise.all([places.close(), kept.writes.idle()]);
    },
    setLook: (look) => {
      if (openBook) places.setLook(openBook.profileId, look);
    },
    changeMarks,
    dropProfile: async (profileId) => {
      const account = signedIn();
      if (!account) throw new Error("not signed in");
      places.drop(account.userId, profileId);
      if (openBook?.profileId === profileId) {
        openBook.wanted.stopped ??= new Error("the profile was deleted");
        openBook = null;
      }
      kept.dropProfile(profileId);
      await library.editRecords(({ positions, looks, marks }) =>
        [...positions, ...looks, ...marks].some((row) => row.profileId === profileId) ? [{ type: "profile_reading.clear", payload: { profileId } }] : [],
      );
    },
    profileIds: async () => {
      const { positions, looks, marks } = await library.records();
      return [...new Set([...positions, ...looks, ...marks].map((row) => row.profileId))];
    },
    kept,
    save: async (bookIds) => {
      await kept.save(bookIds);
      void fetchSaved();
    },
    removeKept: (bookIds) => {
      if (saving && bookIds.includes(saving.bookId)) {
        saving.removed = true;
        saving.opening.stopped ??= new Error("the book was removed");
      }
      return kept.remove(bookIds);
    },
    fetchSaved,
    tidyKept: async () => {
      await kept.tidy(async (bookId) => (await library.file(bookId))?.fileId ?? null);
      void fetchSaved();
    },
    forgetKept: () => {
      if (saving) saving.opening.stopped ??= new Error("the account left");
      return kept.clear();
    },
  };
};
