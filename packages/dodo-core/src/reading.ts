/**
 * Opening a book on a device: the reader asks for its parts (DODO-READ-11) while the rest of the file arrives to stay
 * here (DODO-OFFL-01), and the place reached is kept per profile (DODO-READ-05), like the look they chose (DODO-READ-06) and
 * their bookmarks and highlights (DODO-READ-07) and how they read a series of comics (DODO-LIB-07). The computer and the phone hand in their own session, library, download
 * and storage.
 */
import { isSubscriptionUnpaidError } from "@space/shared/subscriptionUnpaid";
import type { BookChapter, BookAudio, BookFormat, ComicPageList, ReadingLook, ReadingMarkRow } from "@space/dodo-library-db-definition";
import { matchChapters, msOfShare, shareOfMs } from "./chapterMatch";
import type { ComicShelf, ComicView } from "./comicView";
import { type BookFile, goOn, openFilePieces, type FilePieces, type Wanted } from "./filePieces";
import { type BookDownloads, createKeptBooks, type BookKeeping, type KeptBooks, type KeptBooksOptions } from "./keptBooks";
import { MARK_TEXT_LENGTH, type ReaderMark, type ReaderMarkChange } from "./marks";
import { pageListOf } from "./pageList";
import {
  createReadingPlaces,
  type EditReadingRecords,
  type LatestPlace,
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
const isFinished = (fraction: number): boolean => fraction >= FINISHED_AT;
/** The ids of the books a profile has read (DODO-LIB-02): their place is at the end. Starting one again makes it unread. */
export const finishedBooks = (places: readonly LatestPlace[]): ReadonlySet<string> => new Set(places.filter(({ fraction }) => isFinished(fraction)).map(({ bookId }) => bookId));

/** What the reader opens today (DODO-FMT-01); a book in any other format is listed but does not open. */
export const READER_FORMATS = ["epub", "pdf", "mobi", "azw3", "cbz", "cbr"] as const satisfies readonly BookFormat[];
export type ReaderFormat = (typeof READER_FORMATS)[number];
/** Whether a book in it can have text to search and to speak: a comic archive holds pictures only. By format, not by type, since a text can be moved to Manga. */
export const hasText = (format: ReaderFormat): boolean => format !== "cbz" && format !== "cbr";
/** Its file: the first one added that the reader opens. */
export const READER_FILE_SQL = `f.format IN (${READER_FORMATS.map((format) => `'${format}'`).join(", ")})`;

/** The pieces of every file Dodo reads or plays, of every book or of one, by the id of any of its versions; the first piece of a joined one says its chapters. */
export const bookChunksSql = (oneBook: boolean) => `
  SELECT f.id, f.book_id, COALESCE(b.joined_to, b.id) AS lead_id, f.size_bytes, c.object_key, c.plain_offset, a.book_file_id IS NOT NULL AS is_recording, a.duration_ms,
    CASE WHEN c.idx = 0 AND (b.joined_to IS NOT NULL OR EXISTS (SELECT 1 FROM books j WHERE j.joined_to = b.id)) THEN COALESCE(a.chapters, f.chapters) END AS chapters,
    p.pages AS page_list
  FROM book_files f JOIN books b ON b.id = f.book_id JOIN book_file_chunks c ON c.book_file_id = f.id LEFT JOIN audiobooks a ON a.book_file_id = f.id
    LEFT JOIN comic_pages p ON p.book_file_id = f.id AND c.idx = 0
  WHERE (${READER_FILE_SQL} OR a.book_file_id IS NOT NULL)${oneBook ? " AND COALESCE(b.joined_to, b.id) = (SELECT COALESCE(joined_to, id) FROM books WHERE id = ?)" : ""}
  ORDER BY f.created_at, f.id, c.idx`;
export type BookChunkRow = { id: string; book_id: string; lead_id: string; size_bytes: number; object_key: string; plain_offset: number; is_recording: 0 | 1; duration_ms: number | null; chapters: string | null; page_list: string | null };

/** The first file of a book the reader opens, and its first recording. An ebook and its audiobook answer alike to both ids (DODO-SYNC-01). */
export type BookFiles = { text: VersionFile | null; recording: VersionFile | null };
/** `chapters` is JSON, for a book in two versions alone; `pageList` too, for a comic that has one (DODO-READ-14). */
type VersionFile = BookFile & { chapters: string | null; pageList: string | null; durationMs: number | null };
export const bookFilesOf = (rows: readonly BookChunkRow[]) => {
  const books = new Map<string, BookFiles>();
  for (const row of rows) {
    let files = books.get(row.lead_id);
    if (!files) books.set(row.lead_id, (files = { text: null, recording: null }));
    books.set(row.book_id, files);
    const file = (files[row.is_recording ? "recording" : "text"] ??= { bookId: row.book_id, fileId: row.id, sizeBytes: row.size_bytes, chunks: [], chapters: row.chapters, pageList: row.page_list, durationMs: row.duration_ms });
    if (file.fileId === row.id) file.chunks.push({ objectKey: row.object_key, plainOffset: row.plain_offset });
  }
  return books;
};
/** What a device saves by hand under this id: each version of a book is saved on its own. */
const savedFileOf = (files: BookFiles | null, bookId: string): BookFile | null => [files?.text, files?.recording].find((file) => file?.bookId === bookId) ?? null;

/** The same place in the other version of the book (DODO-SYNC-03); null when their chapters do not match. */
const inOtherVersion = ({ text, recording }: BookFiles, opened: keyof BookFiles, fraction: number): number | null => {
  if (!text?.chapters || !recording?.chapters || !recording.durationMs) return null;
  const { durationMs } = recording;
  const match = matchChapters(JSON.parse(text.chapters) as BookChapter[], { chapters: JSON.parse(recording.chapters) as BookAudio["chapters"], durationMs });
  if (!match) return null;
  return opened === "recording" ? msOfShare(match, fraction) / durationMs : shareOfMs(match, fraction * durationMs);
};

/** The size of a book's file, the profile's place in it, their look, their marks and the list of a comic's pages, or why it did not open. */
export type OpenBookAnswer =
  | { ok: true; size: number; place: ReadingPlace | null; look: ReadingLook; marks: ReaderMark[]; view: Partial<ComicView>; pageList: string | null; other: OtherVersion | null }
  | NotOpened;
export type NotOpened = { ok: false; reason: "unpaid" | "failed" };
/**
 * The version of the book the profile left, when another one is opened: the spot is matched between the two (DODO-SYNC-02).
 * `place` is in this version, `durationMs` is the recording's, and `kept` says that this version is whole on this device.
 */
export type OtherVersion = { file: BookFile; durationMs: number; place: ReadingPlace; kept: boolean };
/** The recording of a book with the profile's place in it, or why it did not open. */
/** `kept`: all of it is on this device, so it plays without the server and takes none of the account's streams (ACCT-STREAM-03). */
export type OpenRecordingAnswer = { ok: true; file: BookFile; place: ReadingPlace | null; kept: boolean; other: OtherVersion | null } | NotOpened;

export type ReadingAccount = { userId: string; token: string; libraryKeyBase64: string };

/** The account's library as this device last saw it. */
export type ReadingLibrary = {
  /** Makes sure a library is open; rejects when none can be. */
  open: () => Promise<unknown>;
  /** Reads the server's library if it is newer. A failure leaves the one open. */
  refresh: () => Promise<unknown>;
  files: (bookId: string) => BookFiles | null | Promise<BookFiles | null>;
  records: () => ReadingRecords | Promise<ReadingRecords>;
  editRecords: EditReadingRecords;
  /** Adds the list of a comic's pages to its file, unless it left the library or has one. */
  keepPageList: (fileId: string, pageList: ComicPageList) => Promise<void>;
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
  /** Saves recordings by hand on a device that has its own downloader for them; without it they are saved like any book. */
  downloads?: BookDownloads;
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
  /**
   * The same for the book's recording. Its pieces are read as it plays, and none stays on the device: only saving it by
   * hand keeps it (DODO-OFFL-01).
   */
  openRecording: (bookId: string) => Promise<OpenRecordingAnswer>;
  /** A part of the open book's file, decrypted. Rejects when it cannot be had now; asking again later may work. */
  read: FilePieces["read"];
  /** The same for the `other` version the open book came with. None of it stays on the device. */
  readOther: FilePieces["read"];
  close: () => Promise<void>;
  /** The profile reading the open book chose another look, for all its books. */
  setLook: (look: ReadingLook) => void;
  /** They chose how to read this comic, and with it all of its series. */
  setView: (view: Partial<ComicView>) => void;
  /** The page found where the pages of the open comic are, which the library did not say: every device then opens it at once (DODO-FMT-13). */
  keepPageList: (pageList: unknown) => Promise<void>;
  /** Changes the marks of the open book, and answers with all of them. */
  changeMarks: (change: ReaderMarkChange) => ReaderMark[];
  /** A deleted profile's places, look and marks go with it (ACCT-PROF-02); a promoted one keeps its id, so nothing moves. */
  dropProfile: (profileId: string) => Promise<void>;
  /** The profiles with a place, a look or a mark in the library open here. */
  profileIds: () => Promise<string[]>;
  /** How far the profile that reads is in each of their books; none while nobody is picked. */
  places: () => Promise<LatestPlace[]>;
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
  const { account: signedIn, library, download, downloads, unseal, log, fail, maySave = () => true } = options;
  /** The book being fetched; stopped when it is closed first, so a slow download never becomes the open book. */
  let opening: Wanted | null = null;
  /** The open book, the profile reading it and their marks in it. */
  let openBook: {
    profileId: string;
    bookId: string;
    file: VersionFile;
    fraction: number;
    marks: ReadingMarkRow[];
    shelf: ComicShelf;
    pieces: FilePieces;
    otherPieces: FilePieces | null;
    wanted: Wanted;
  } | null = null;

  /** The book saved by hand that downloads now; stopped when it is removed or the account leaves. */
  let saving: { bookId: string; opening: Wanted; removed: boolean } | null = null;
  /** The waiting books the current round has tried: one that fails is tried again in the next round, not at once. */
  const tried = new Set<string>();
  let round: Promise<void> | null = null;

  const kept = createKeptBooks({ ...options.kept, downloads: options.downloads, now: Date.now, log, fail });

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
      kept.closed(openBook.file.bookId, openBook.profileId, isFinished(openBook.fraction));
    }
    openBook = null;
  };

  /** The exact spot belongs to one file: a mark made in another file of the same book is only listed, at the share read. */
  const marksShown = (book: { file: BookFile; marks: readonly ReadingMarkRow[] }) =>
    book.marks.map(
      ({ id, kind, cfi, fraction, text, chapter, colour, createdAt, fileId }): ReaderMark =>
        ({ id, kind, cfi: fileId === book.file.fileId ? cfi : "", fraction, text, chapter, colour, createdAt }),
    );

  const changeMarks = (change: ReaderMarkChange): ReaderMark[] => {
    if (!openBook) return [];
    const { profileId, bookId, file: { fileId }, marks } = openBook;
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

  const notSaved = (error: unknown) => log(`[reading] a book is not saved yet: ${error instanceof Error ? error.message : String(error)}`);

  const saveBook = async (bookId: string) => {
    const account = signedIn();
    if (!account) return;
    const mine: Wanted = { stopped: null };
    const save = { bookId, opening: mine, removed: false };
    saving = save;
    let keeping: BookKeeping | undefined;
    try {
      const files = await library.files(bookId);
      const file = savedFileOf(files, bookId);
      goOn(mine);
      if (!file) return;
      if (downloads && file === files?.recording) {
        // Not waited for: a recording is large, and the texts go on beside it.
        downloads.fetch(bookId, file).then((bytes) => kept.downloaded(bookId, file.fileId, bytes), notSaved);
        return;
      }
      if (!maySave()) return;
      keeping = kept.begin(file);
      await piecesOf(file, account, options.profileId(), mine, keeping, maySave).fetchAll(SAVED_PIECES_AT_ONCE, false);
      goOn(mine);
      keeping.done(bookId, null);
    } catch (error) {
      mine.stopped ??= error instanceof Error ? error : new Error(String(error));
      notSaved(error);
      if (save.removed) keeping?.drop();
    } finally {
      keeping?.end();
      saving = null;
    }
  };

  const saveWaiting = async () => {
    while (signedIn()) {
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
  const keepOpenBook = async (keeping: BookKeeping, pieces: FilePieces, mine: Wanted, file: BookFile, profileId: string, opened: Promise<boolean>) => {
    try {
      // A book kept whole is not read again: a missing or damaged piece is fetched when it is asked for.
      if (!keeping.whole) await pieces.fetchAll(PIECES_AT_ONCE, true);
      if (!(await opened)) return;
      goOn(mine);
      keeping.done(file.bookId, profileId);
    } catch (error) {
      log(`[reading] the open book is not kept: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      keeping.end();
    }
  };

  const openAs = async (kind: keyof BookFiles, id: string): Promise<{ ok: true; file: VersionFile; place: ReadingPlace | null; look: ReadingLook; marks: ReaderMark[]; view: Partial<ComicView>; kept: boolean; other: OtherVersion | null } | NotOpened> => {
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
      const file = (await library.files(id))?.[kind];
      if (!file) throw new Error(`the book has no ${kind}`);
      const waitedEnough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, REFRESH_WAIT_MS);
      });
      const refreshed = library.refresh().catch((error: unknown) => {
        log(`[reading] the library could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
      });
      const keeping = kept.begin(file);
      const isText = kind === "text";
      const mayDownload = () => signedIn()?.userId === account.userId;
      /** Reads what is asked for, and keeps none of it. */
      const passing = (of: BookFile, kept: BookKeeping) => {
        kept.end();
        return piecesOf(of, account, profileId, mine, { ...kept, write: async () => {} }, mayDownload);
      };
      const pieces = isText ? piecesOf(file, account, profileId, mine, keeping, mayDownload) : passing(file, keeping);
      if (isText) void keepOpenBook(keeping, pieces, mine, file, profileId, opened);
      await Promise.all([
        // The reader needs both ends of the file first, and a book that cannot be had is said here.
        ...(isText ? [pieces.read(0, 1), pieces.read(file.sizeBytes - 1, 1)] : []),
        Promise.race([refreshed, waitedEnough]),
      ]);
      const { books, positions, looks, marks, shelves, views } = await library.records();
      goOn(mine);
      if (signedIn()?.userId !== account.userId) throw new Error("the account left");
      places.adopt(books);
      const bookId = books.get(file.bookId) ?? file.bookId;
      const stored = positions.find((row) => row.profileId === profileId && row.bookId === bookId) ?? null;
      const reached = places.open({ profileId, bookId, fileId: file.fileId, stored });
      let other: OtherVersion | null = null;
      let otherPieces: FilePieces | null = null;
      let place: ReadingPlace | null = reached && { cfi: reached.cfi, fraction: reached.fraction };
      if (place && reached!.fileId !== file.fileId) {
        const leftAt = place;
        // The exact spot belongs to one file: in another file of the same book only the share read holds.
        place = { cfi: "", fraction: leftAt.fraction };
        // The two may have been joined since the book was opened.
        const files = await library.files(id);
        goOn(mine);
        const left = files?.[isText ? "recording" : "text"];
        const durationMs = files?.recording?.durationMs;
        let fraction: number | null = null;
        if (left && left.fileId === reached!.fileId && durationMs) {
          fraction = inOtherVersion(files, kind, leftAt.fraction);
          const leftKept = kept.begin(left);
          other = { file: left, durationMs, place: leftAt, kept: leftKept.whole };
          otherPieces = passing(left, leftKept);
        }
        if (fraction !== null) place = { cfi: "", fraction };
        log(`[reading] the place comes from the other version, ${fraction === null ? "by its share of the whole book" : "by its chapter"}`);
      }
      const look = places.look({ profileId, stored: looks.find((row) => row.profileId === profileId) ?? null });
      const shelf = shelves.get(bookId) ?? { ownerId: bookId, kind: "book" };
      const view = places.view({ profileId, ...shelf, stored: views });
      openBook = { profileId, bookId, file, fraction: place?.fraction ?? 0, shelf, marks: places.marks({ profileId, bookId, stored: marks }), pieces, otherPieces, wanted: mine };
      settle(true);
      log(`[reading] opened a ${kind} of ${file.sizeBytes} bytes in ${file.chunks.length} pieces${place ? " at its place" : ""}`);
      return { ok: true, file, place, look, view, marks: marksShown(openBook), kept: keeping.whole, other };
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
    open: async (bookId) => {
      const opened = await openAs("text", bookId);
      if (!opened.ok) return opened;
      const { file, place, look, view, marks, other } = opened;
      return { ok: true, size: file.sizeBytes, place, look, view, marks, pageList: file.pageList, other };
    },
    openRecording: async (bookId) => {
      const opened = await openAs("recording", bookId);
      return opened.ok ? { ok: true, file: opened.file, place: opened.place, kept: opened.kept, other: opened.other } : opened;
    },
    read: async (offset, length, later) => {
      if (!openBook) throw new Error("no book is open");
      return openBook.pieces.read(offset, length, later);
    },
    readOther: async (offset, length) => {
      if (!openBook?.otherPieces) throw new Error("no other version is open");
      return openBook.otherPieces.read(offset, length);
    },
    close: async () => {
      leave("the book was closed");
      await Promise.all([places.close(), kept.writes.idle()]);
    },
    setLook: (look) => {
      if (openBook) places.setLook(openBook.profileId, look);
    },
    setView: (view) => {
      if (openBook) places.setView({ profileId: openBook.profileId, ...openBook.shelf }, view);
    },
    keepPageList: async (value) => {
      if (!openBook || openBook.file.pageList !== null) return;
      const { fileId, sizeBytes } = openBook.file;
      const pageList = pageListOf(value, sizeBytes);
      if (!pageList) return log("[reading] the list of a comic's pages cannot be right: not kept");
      try {
        await library.keepPageList(fileId, pageList);
        log(`[reading] the library keeps where the ${pageList.pages.length} pages of this comic are`);
      } catch (error) {
        // The next opening finds it again.
        log(`[reading] the list of a comic's pages was not kept: ${error instanceof Error ? error.message : String(error)}`);
      }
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
      await library.editRecords(({ positions, looks, marks, views }) =>
        [...positions, ...looks, ...marks, ...views].some((row) => row.profileId === profileId) ? [{ type: "profile_reading.clear", payload: { profileId } }] : [],
      );
    },
    places: async () => {
      const { books, positions } = await library.records();
      const profileId = options.profileId();
      return profileId === null ? [] : places.latest({ profileId, books, positions });
    },
    profileIds: async () => {
      const { positions, looks, marks, views } = await library.records();
      return [...new Set([...positions, ...looks, ...marks, ...views].map((row) => row.profileId))];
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
      await kept.tidy(async (bookId) => savedFileOf(await library.files(bookId), bookId)?.fileId ?? null);
      void fetchSaved();
    },
    forgetKept: () => {
      if (saving) saving.opening.stopped ??= new Error("the account left");
      return kept.clear();
    },
  };
};
