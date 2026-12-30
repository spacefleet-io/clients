/**
 * The books kept on a device (DODO-OFFL-01): their pieces exactly as the server stores them, still encrypted, so a book
 * opens again without a connection. A profile that opened a book holds it until it finished it or left it closed for 30
 * days; a book saved by hand stays until it is removed by hand (DODO-OFFL-04); one nobody holds is removed. The computer
 * and the phone hand in their own files.
 */

const HELD_FOR_MS = 30 * 24 * 60 * 60_000;

/** The kept pieces on the device's disk, each found by its storage key. */
export type KeptPieceStore = {
  /** A piece as it was written, or null when it is not here. */
  read: (objectKey: string) => Promise<Uint8Array | null>;
  /** Writes a piece whole or not at all. */
  write: (objectKey: string, sealed: Uint8Array) => Promise<void>;
  /** A piece that is not here is no failure. */
  remove: (objectKeys: readonly string[]) => Promise<void>;
  /** Removes everything but these pieces, half-written files included. */
  sweep: (objectKeys: ReadonlySet<string>) => Promise<void>;
};

/**
 * A downloader the device already has for large files (DODO-OFFL-04): the phone's own goes on while the app is closed and
 * waits for Wi-Fi by itself. It keeps the pieces of a book under the book's id.
 */
export type BookDownloads = {
  /**
   * Has the whole file here and answers with the space it takes. Asked again for the same file, it goes on with the same
   * download, also after a restart; another file of the book takes its place. Rejects when it cannot go on.
   */
  fetch: (bookId: string, file: { fileId: string; sizeBytes: number; chunks: readonly { objectKey: string }[] }) => Promise<number>;
  /** Stops these downloads and removes what they brought. A book it does not know is no failure. */
  remove: (bookIds: readonly string[]) => Promise<void>;
  /** Removes everything but these books. */
  sweep: (bookIds: ReadonlySet<string>) => Promise<void>;
};

export type KeptBooksOptions = {
  /** Where the lists of kept books and of books still to download are stored, as text. */
  list: { read: () => Promise<string | null>; write: (text: string) => Promise<void> };
  pieces: KeptPieceStore;
  downloads?: BookDownloads;
  now: () => number;
  log: (line: string) => void;
  fail: (line: string) => void;
};

type KeptBook = {
  bookId: string;
  fileId: string;
  /** Its pieces in `pieces`; none when `downloads` holds them. */
  objectKeys: string[];
  /** What its sealed pieces take on the disk. */
  bytes: number;
  /** When each profile that holds the book last had it open. */
  readers: Record<string, number>;
  /** Saved by hand on this device. */
  saved: boolean;
};

/** The books of this device, whoever holds them, as the app shows them. */
export type KeptBooksView = {
  books: { bookId: string; bytes: number; saved: boolean }[];
  /** Saved by hand, but not all here yet. */
  waiting: string[];
};

/** How far saving these books by hand is: a book, or a series' books. One here only because it was opened is not saved. */
export type BooksKeep = { state: "off" | "downloading" | "kept"; done: number; total: number; bytes: number };

export const keepOf = (view: KeptBooksView, bookIds: readonly string[]): BooksKeep => {
  const wanted = new Set(bookIds);
  let done = 0;
  let bytes = 0;
  for (const book of view.books) {
    if (!book.saved || !wanted.has(book.bookId)) continue;
    done += 1;
    bytes += book.bytes;
  }
  const total = wanted.size;
  const state = total > 0 && done === total ? "kept" : view.waiting.some((id) => wanted.has(id)) ? "downloading" : "off";
  return { state, done, total, bytes };
};

/** One book being opened or saved: its pieces are read from the disk, or written to it as they arrive. */
export type BookKeeping = {
  /** A kept book already has every piece of this file. */
  whole: boolean;
  read: (objectKey: string) => Promise<Uint8Array | null>;
  /** Never rejects: a book that cannot be kept still opens. */
  write: (objectKey: string, sealed: Uint8Array) => Promise<void>;
  /** Every piece is here: the book counts as kept, held by the profile that opened it or because it is saved by hand. */
  done: (bookId: string, profileId: string | null) => void;
  /** The book is no longer wanted: the pieces written so far go. */
  drop: () => void;
  /** The opening is over, whether it worked or not. */
  end: () => void;
};

export type KeptBooks = {
  /** The same object until something it shows changes. */
  view: () => KeptBooksView;
  /** Calls back each time `view` changed. */
  watch: (listener: () => void) => () => void;
  /** Saves books by hand: one already here stays from now on, the others wait for their download. */
  save: (bookIds: readonly string[]) => Promise<void>;
  /** Takes books off this device, whoever holds them. */
  remove: (bookIds: readonly string[]) => Promise<void>;
  /** Reads the list, and removes the pieces a run cut short left behind. */
  load: () => Promise<void>;
  begin: (file: { fileId: string; chunks: readonly { objectKey: string }[] }) => BookKeeping;
  /** `downloads` has the whole file of a book saved by hand; one no longer waited for is not kept. */
  downloaded: (bookId: string, fileId: string, bytes: number) => Promise<void>;
  /** The profile closed the book; one it finished it no longer holds. */
  closed: (bookId: string, profileId: string, finished: boolean) => void;
  dropProfile: (profileId: string) => void;
  /**
   * Removes the books the library no longer has, or has with another file, and those neither saved nor opened for 30
   * days. A saved book with another file waits for its new download.
   */
  tidy: (fileIdOf: (bookId: string) => Promise<string | null>) => Promise<void>;
  /** Forgets everything kept: the account left this device. */
  clear: () => Promise<void>;
  writes: { pending: () => number; idle: () => Promise<void> };
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const createKeptBooks = ({ list, pieces, downloads, now, log, fail }: KeptBooksOptions): KeptBooks => {
  let books: KeptBook[] = [];
  let waiting: string[] = [];
  let view: KeptBooksView = { books: [], waiting: [] };
  const listeners = new Set<() => void>();
  /** Moved on by `clear`: a book still opening for the account that left is not kept. */
  let generation = 0;
  /** The pieces of the books being opened: read or written right now, so never removed. */
  const opening = new Set<ReadonlySet<string>>();
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;

  const setState = (nextBooks: KeptBook[], nextWaiting: string[]) => {
    books = nextBooks;
    waiting = nextWaiting;
    const same =
      books.length === view.books.length &&
      waiting.length === view.waiting.length &&
      waiting.every((bookId, index) => bookId === view.waiting[index]) &&
      books.every(({ bookId, bytes, saved }, index) => {
        const shown = view.books[index]!;
        return shown.bookId === bookId && shown.bytes === bytes && shown.saved === saved;
      });
    if (same) return;
    view = { books: books.map(({ bookId, bytes, saved }) => ({ bookId, bytes, saved })), waiting };
    for (const listener of listeners) listener();
  };

  /** The list and the pieces change one step at a time, in call order. A failed step is only told. */
  const step = (what: string, change: () => Promise<void>): Promise<void> => {
    pending += 1;
    const next = tail
      .then(change)
      .catch((error: unknown) => fail(`[kept] ${what}: ${errorText(error)}`))
      .finally(() => {
        pending -= 1;
      });
    tail = next;
    return next;
  };

  /** The list first: a piece without a book is swept at the next start, a listed book always has its pieces. */
  const replace = async (next: KeptBook[], nextWaiting = waiting, alsoGone: Iterable<string> = []) => {
    const gone = new Set(alsoGone);
    for (const book of books) if (!next.includes(book)) for (const key of book.objectKeys) gone.add(key);
    for (const { objectKeys } of next) for (const key of objectKeys) gone.delete(key);
    for (const keys of opening) for (const key of keys) gone.delete(key);
    const goneBooks = books.filter(({ bookId, fileId }) => !next.some((book) => book.bookId === bookId && book.fileId === fileId)).map(({ bookId }) => bookId);
    for (const bookId of waiting) if (!nextWaiting.includes(bookId) && !next.some((book) => book.bookId === bookId)) goneBooks.push(bookId);
    setState(next, nextWaiting);
    await list.write(JSON.stringify({ books, waiting }));
    if (gone.size > 0) await pieces.remove([...gone]);
    if (goneBooks.length > 0) await downloads?.remove(goneBooks);
  };

  /** The list with `change` made to one book's readers; a book nobody holds any more leaves it. */
  const readersChanged = (change: (book: KeptBook) => KeptBook["readers"]) =>
    books.flatMap((book) => {
      const readers = change(book);
      if (readers === book.readers) return [book];
      return book.saved || Object.keys(readers).length > 0 ? [{ ...book, readers }] : [];
    });

  const without = (readers: KeptBook["readers"], profileId: string) => {
    if (!(profileId in readers)) return readers;
    const { [profileId]: _gone, ...others } = readers;
    return others;
  };

  return {
    view: () => view,
    watch: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    save: (bookIds) =>
      step("books could not be saved", async () => {
        const chosen = new Set(bookIds);
        const next = books.map((book) => (chosen.has(book.bookId) ? { ...book, saved: true } : book));
        for (const { bookId } of books) chosen.delete(bookId);
        await replace(next, [...new Set([...waiting, ...chosen])]);
      }),

    remove: (bookIds) =>
      step("books could not be removed", async () => {
        const gone = new Set(bookIds);
        await replace(books.filter(({ bookId }) => !gone.has(bookId)), waiting.filter((bookId) => !gone.has(bookId)));
      }),

    load: () =>
      step("the kept books could not be read", async () => {
        const text = await list.read();
        try {
          const stored = (text === null ? { books: [], waiting: [] } : JSON.parse(text)) as { books: KeptBook[]; waiting: string[] };
          if (!Array.isArray(stored.books) || !Array.isArray(stored.waiting)) throw new Error("not the two lists");
          setState(stored.books, stored.waiting);
        } catch (error) {
          fail(`[kept] the list of kept books is damaged, starting a new one: ${errorText(error)}`);
          setState([], []);
        }
        await pieces.sweep(new Set(books.flatMap(({ objectKeys }) => objectKeys)));
        await downloads?.sweep(new Set([...waiting, ...books.filter(({ objectKeys }) => objectKeys.length === 0).map(({ bookId }) => bookId)]));
      }),

    begin: ({ fileId, chunks }) => {
      const mine = generation;
      const objectKeys = [...new Set(chunks.map(({ objectKey }) => objectKey))];
      const keys = new Set(objectKeys);
      const sizes = new Map<string, number>();
      let failed = false;
      opening.add(keys);
      /** Removes the pieces written, but those of a kept book or of another opening. */
      const dropPieces = (nextBooks = books) => {
        opening.delete(keys);
        return replace(nextBooks, waiting, objectKeys);
      };
      return {
        whole: books.some((book) => book.fileId === fileId),
        read: async (objectKey) => {
          const sealed = await pieces.read(objectKey).catch(() => null);
          if (sealed) sizes.set(objectKey, sealed.byteLength);
          return sealed;
        },
        write: (objectKey, sealed) =>
          step("a book could not be kept", async () => {
            if (mine !== generation || failed) return;
            try {
              await pieces.write(objectKey, sealed);
              sizes.set(objectKey, sealed.byteLength);
            } catch (error) {
              failed = true;
              throw error;
            }
          }),
        done: (bookId, profileId) =>
          void step("a book could not be kept", async () => {
            if (mine !== generation) return;
            const kept = books.find((book) => book.bookId === bookId);
            if (failed) return dropPieces(books.filter((book) => book !== kept));
            const saved = kept?.saved === true || waiting.includes(bookId);
            // Removed by hand while it was downloading.
            if (profileId === null && !saved) return dropPieces();
            // A book already whole is not read again from end to end, so its size is the one known.
            const bytes = kept?.fileId === fileId ? kept.bytes : [...sizes.values()].reduce((sum, size) => sum + size, 0);
            const readers = { ...(kept?.fileId === fileId ? kept.readers : null), ...(profileId === null ? null : { [profileId]: now() }) };
            const book: KeptBook = { bookId, fileId, objectKeys, bytes, readers, saved };
            await replace(
              kept ? books.map((other) => (other === kept ? book : other)) : [...books, book],
              waiting.filter((id) => id !== bookId),
            );
            if (kept?.fileId !== fileId) log(`[kept] a book of ${bytes} bytes stays on this device`);
          }),
        drop: () =>
          void step("a half-saved book could not be removed", async () => {
            if (mine === generation) await dropPieces();
          }),
        end: () =>
          void step("an opening could not be ended", async () => {
            opening.delete(keys);
          }),
      };
    },

    downloaded: (bookId, fileId, bytes) =>
      step("a downloaded book could not be kept", async () => {
        if (!waiting.includes(bookId)) return;
        const book: KeptBook = { bookId, fileId, objectKeys: [], bytes, readers: {}, saved: true };
        await replace([...books.filter((other) => other.bookId !== bookId), book], waiting.filter((id) => id !== bookId));
        log(`[kept] a book of ${bytes} bytes stays on this device`);
      }),

    closed: (bookId, profileId, finished) =>
      void step("a closed book could not be noted", async () => {
        const next = readersChanged(({ bookId: id, readers }) => {
          if (id !== bookId || !(profileId in readers)) return readers;
          return finished ? without(readers, profileId) : { ...readers, [profileId]: now() };
        });
        if (next.length !== books.length || next.some((book, index) => book !== books[index])) await replace(next);
      }),

    dropProfile: (profileId) =>
      void step("a deleted profile's books could not be removed", () => replace(readersChanged(({ readers }) => without(readers, profileId)))),

    tidy: (fileIdOf) =>
      step("the kept books could not be tidied", async () => {
        // Read before anything is dropped: a library that cannot answer removes nothing.
        const bookIds = [...books.map(({ bookId }) => bookId), ...waiting];
        const files = new Map(await Promise.all(bookIds.map(async (bookId) => [bookId, await fileIdOf(bookId)] as const)));
        const oldest = now() - HELD_FOR_MS;
        const next = books.filter(
          ({ bookId, fileId, readers, saved }) =>
            files.get(bookId) === fileId && (saved || Object.values(readers).some((openedAt) => openedAt >= oldest)),
        );
        const replaced = books.filter((book) => book.saved && !next.includes(book)).map(({ bookId }) => bookId);
        const nextWaiting = [...waiting, ...replaced].filter((bookId) => files.get(bookId) !== null);
        if (next.length === books.length && nextWaiting.length === waiting.length) return;
        log(`[kept] ${books.length - next.length} book(s) removed from this device`);
        await replace(next, nextWaiting);
      }),

    clear: () => {
      generation += 1;
      setState([], []);
      return step("the kept books could not be removed", async () => {
        setState([], []);
        opening.clear();
        await list.write(JSON.stringify({ books, waiting }));
        await pieces.sweep(new Set());
        await downloads?.sweep(new Set());
      });
    },

    writes: {
      pending: () => pending,
      idle: async () => {
        while (pending > 0) await tail;
      },
    },
  };
};
