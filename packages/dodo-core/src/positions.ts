/**
 * How far each profile is in each book (DODO-READ-05). A device keeps every place on its own disk at once, and sends the
 * latest one to the encrypted library now and then. `mergeReadingPosition` decides what a save that arrives late may
 * still change, without comparing the devices' clocks. How a profile wants its books to look goes the same way
 * (DODO-READ-06): the last look sent is the one kept. So do its bookmarks and highlights (DODO-READ-07), one by one: one
 * removed on any device stays removed. And so does how it reads a series of comics (DODO-LIB-07), choice by choice.
 */
import { SHOWN_KIND_SQL, type DodoLibraryOp, type ReadingLook, type ReadingLookRow, type ReadingMarkRow, type ReadingPositionRow } from "@space/dodo-library-db-definition";
import { comicViewOf, type ComicShelf, type ComicView, type ComicViewRow } from "./comicView";
import { DEFAULT_READING_LOOK, readingLookOf, sameLook } from "./look";
import { readingMarkRowOf } from "./marks";

/** A place in a book: the exact spot (an EPUB CFI), and how far through the book it is, from 0 to 1. */
export type ReadingPlace = { cfi: string; fraction: number };

/** How far a profile is in a book, and when it got there. */
export type LatestPlace = { bookId: string; fraction: number; savedAt: number };

/** A place not in the library yet. `base` is the `seq` of the library's place this device had seen when it moved on (0: none). */
export type UnsentPosition = Omit<ReadingPositionRow, "seq"> & { base: number };

/**
 * The place to keep; `stored` itself when the save changes nothing. A device that had seen the stored place may move it
 * anywhere, back too. One that had not only moves it forward, unless the stored place is its own: then it is a save
 * whose answer was lost.
 */
export const mergeReadingPosition = (stored: ReadingPositionRow | null, save: UnsentPosition): ReadingPositionRow => {
  const { base, ...place } = save;
  if (!stored) return { ...place, seq: 1 };
  if (stored.cfi === save.cfi && stored.fileId === save.fileId) return stored;
  const wins = base >= stored.seq || save.fraction > stored.fraction || stored.device === save.device;
  return wins ? { ...place, seq: stored.seq + 1 } : stored;
};

/** Every place, one row each, for `readingPositionOf`. */
export const READING_POSITIONS_SQL = "SELECT profile_id, book_id, file_id, cfi, fraction, seq, device, saved_at FROM reading_positions";

export type ReadingPositionSqlRow = {
  profile_id: string;
  book_id: string;
  file_id: string;
  cfi: string;
  fraction: number;
  seq: number;
  device: string;
  saved_at: number;
};

export const readingPositionOf = (row: ReadingPositionSqlRow): ReadingPositionRow => ({
  profileId: row.profile_id,
  bookId: row.book_id,
  fileId: row.file_id,
  cfi: row.cfi,
  fraction: row.fraction,
  seq: row.seq,
  device: row.device,
  savedAt: row.saved_at,
});

/** Every book row with what its reading is kept under, for `readBooksOf`. */
export const READ_BOOKS_SQL = `SELECT b.id, COALESCE(b.joined_to, b.id) AS lead, COALESCE(b.series_id, b.id) AS ownerId, ${SHOWN_KIND_SQL} AS kind FROM books b`;
export type ReadBookSqlRow = { id: string; lead: string } & ComicShelf;
export const readBooksOf = (rows: readonly ReadBookSqlRow[]): Pick<ReadingRecords, "books" | "shelves"> => ({
  books: new Map(rows.map(({ id, lead }) => [id, lead])),
  shelves: new Map(rows.map(({ id, ownerId, kind }) => [id, { ownerId, kind }])),
});

/** What the library holds about its profiles' reading. */
export type ReadingRecords = {
  /** An audiobook joined to its ebook has its places on the ebook's row (DODO-SYNC-01); any other book on its own. */
  books: ReadonlyMap<string, string>;
  positions: readonly ReadingPositionRow[];
  looks: readonly ReadingLookRow[];
  marks: readonly ReadingMarkRow[];
  /** Where each book stands, for `views`. */
  shelves: ReadonlyMap<string, ComicShelf>;
  views: readonly ComicViewRow[];
};
export const NO_READING_RECORDS: ReadingRecords = { books: new Map(), positions: [], looks: [], marks: [], shelves: new Map(), views: [] };

/** Changes the signed-in account's library. `plan` runs again on the latest library after a conflict; no ops, no save. */
export type EditReadingRecords = (plan: (library: ReadingRecords) => DodoLibraryOp[]) => Promise<void>;

export type ReadingPlacesOptions = {
  /** Where this device keeps the places, looks, marks and views it has not sent. Writes never overlap. */
  storage: { read: () => Promise<string | null>; write: (text: string) => Promise<void> };
  /** The signed-in account, or null. */
  userId: () => string | null;
  newDeviceId: () => string;
  now: () => number;
  /** Called at once by `flush`, so a quit sees the save as pending. */
  edit: EditReadingRecords;
  publishEveryMs: number;
  log: (line: string) => void;
  fail: (line: string) => void;
};

export type ReadingPlaces = {
  /** Reads what an earlier run kept; await it before anything else. */
  load: () => Promise<void>;
  /** Unsent places in an audiobook that was joined to its ebook meanwhile become the ebook's. */
  adopt: (books: ReadingRecords["books"]) => void;
  /** A profile opens a book: where to show it, and the file that place was reached in. `stored` is the library's place for them. */
  open: (book: { profileId: string; bookId: string; fileId: string; stored: ReadingPositionRow | null }) => (ReadingPlace & { fileId: string }) | null;
  /** The reader turned a page of the open book. */
  move: (place: ReadingPlace) => void;
  /** The book was closed: its place is sent. */
  close: () => Promise<void>;
  /** How far the profile is in each of their books, with what this device has not sent. `positions` is every place in the library. */
  latest: (profile: { profileId: string } & Pick<ReadingRecords, "books" | "positions">) => LatestPlace[];
  /** How the profile's books look. `stored` is the library's look for them. */
  look: (profile: { profileId: string; stored: ReadingLook | null }) => ReadingLook;
  setLook: (profileId: string, look: ReadingLook) => void;
  /** The profile's bookmarks and highlights in the book, in no order. `stored` is every mark in the library. */
  marks: (book: { profileId: string; bookId: string; stored: readonly ReadingMarkRow[] }) => ReadingMarkRow[];
  /** A mark was made, got another colour, or was removed. */
  changeMark: (row: ReadingMarkRow, change: MarkChange) => void;
  /** What the profile chose for the comics of a shelf. `stored` is every choice in the library. */
  view: (shelf: ViewOwner & { stored: readonly ComicViewRow[] }) => Partial<ComicView>;
  /** Changes only what `view` holds. */
  setView: (owner: ViewOwner, view: Partial<ComicView>) => void;
  /** Sends what the signed-in account's library does not have yet. Never rejects: what failed goes out next time. */
  flush: (reason: string) => Promise<void>;
  /** The profile is gone: its unsent places, look, marks and views are not sent. */
  drop: (userId: string, profileId: string) => void;
  /** Places being written to the disk or sent, for the quit that waits for them. */
  writes: { pending: () => number; idle: () => Promise<void> };
};

type KeptPosition = UnsentPosition & { userId: string };
type KeptLook = ReadingLookRow & { userId: string };
type MarkChange = "new" | "changed" | "removed";
type KeptMark = ReadingMarkRow & { userId: string; change: MarkChange };
type ViewOwner = { profileId: string } & ComicShelf;
type KeptView = ComicViewRow & { userId: string };
type KeptState = { device: string; unsent: KeptPosition[]; looks: KeptLook[]; marks: KeptMark[]; views: KeptView[] };

const isKept = (value: unknown): value is KeptPosition => {
  const kept = value as Partial<KeptPosition> | null;
  return (
    [kept?.userId, kept?.profileId, kept?.bookId, kept?.fileId, kept?.cfi, kept?.device].every((text) => typeof text === "string") &&
    [kept?.fraction, kept?.base, kept?.savedAt].every(Number.isFinite)
  );
};

const parseKept = (text: string): KeptState => {
  const state = JSON.parse(text) as Partial<KeptState> | null;
  if (typeof state?.device !== "string" || !state.device || !Array.isArray(state.unsent) || !state.unsent.every(isKept)) throw new Error("not a list of places");
  // Files written before looks existed have none.
  const looks = (Array.isArray(state.looks) ? (state.looks as (Partial<KeptLook> | null)[]) : []).flatMap((kept) =>
    typeof kept?.userId === "string" && typeof kept.profileId === "string"
      ? [{ userId: kept.userId, profileId: kept.profileId, ...readingLookOf(kept) }]
      : [],
  );
  const marks = (Array.isArray(state.marks) ? (state.marks as (Partial<KeptMark> | null)[]) : []).flatMap((kept) => {
    const row = readingMarkRowOf(kept);
    const change = (["new", "changed", "removed"] as const).find((known) => known === kept?.change);
    return row && change && typeof kept?.userId === "string" ? [{ userId: kept.userId, change, ...row }] : [];
  });
  const views = (Array.isArray(state.views) ? (state.views as (Partial<KeptView> | null)[]) : []).flatMap((kept) =>
    typeof kept?.userId === "string" && typeof kept.profileId === "string" && typeof kept.ownerId === "string" && kept.kind
      ? [{ userId: kept.userId, profileId: kept.profileId, ownerId: kept.ownerId, kind: kept.kind, ...comicViewOf(kept) }]
      : [],
  );
  return { device: state.device, unsent: state.unsent, looks, marks, views };
};

type BookOfProfile = { userId: string; profileId: string; bookId: string };
const sameBook = (a: BookOfProfile, b: BookOfProfile) => a.userId === b.userId && a.profileId === b.profileId && a.bookId === b.bookId;

const sameOwner = (a: ViewOwner, b: ViewOwner) => a.profileId === b.profileId && a.ownerId === b.ownerId && a.kind === b.kind;

export const createReadingPlaces = (options: ReadingPlacesOptions): ReadingPlaces => {
  const { storage, userId: signedIn, edit, log, fail } = options;
  const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
  let state: KeptState = { device: "", unsent: [], looks: [], marks: [], views: [] };
  let reading: (BookOfProfile & { fileId: string; base: number }) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  let dirty = false;
  let writing: Promise<void> | null = null;
  const keep = () => {
    dirty = true;
    writing ??= (async () => {
      await null;
      while (dirty) {
        dirty = false;
        try {
          await storage.write(JSON.stringify(state));
        } catch (error) {
          fail(`[places] not written to the disk: ${errorText(error)}`);
        }
      }
      writing = null;
    })();
  };

  /** Flushes not settled yet; `waiting` is the one that has not read what to send. */
  const flushes = new Set<Promise<void>>();
  let waiting: { userId: string; done: Promise<void> } | null = null;

  const settle = (sent: ReadonlyMap<KeptPosition, ReadingPositionRow | null>, sentLooks: readonly KeptLook[], sentMarks: ReadonlySet<KeptMark>, sentViews: readonly KeptView[]) => {
    for (const [save, row] of sent) {
      state.unsent = state.unsent.filter((kept) => kept !== save);
      // A place that lost to another device's keeps its base: until the book is opened again this device only moves forward.
      if (row?.cfi !== save.cfi || row.fileId !== save.fileId) continue;
      const newer = state.unsent.find((kept) => sameBook(kept, save));
      if (newer) newer.base = row.seq;
      if (reading && sameBook(reading, save)) reading.base = row.seq;
    }
    state.looks = state.looks.filter((kept) => !sentLooks.includes(kept));
    state.marks = state.marks.filter((kept) => !sentMarks.has(kept));
    state.views = state.views.filter((kept) => !sentViews.includes(kept));
    if (sent.size > 0 || sentLooks.length > 0 || sentMarks.size > 0 || sentViews.length > 0) keep();
  };

  const adopt = (books: ReadingRecords["books"]) => {
    const userId = signedIn();
    const moved = (kept: BookOfProfile) => kept.userId === userId && (books.get(kept.bookId) ?? kept.bookId) !== kept.bookId;
    const orphans = state.unsent.filter(moved);
    for (const kept of orphans) {
      const bookId = books.get(kept.bookId)!;
      const other = state.unsent.find((entry) => sameBook(entry, { ...kept, bookId }));
      if (other) state.unsent = state.unsent.filter((entry) => entry !== (other.savedAt > kept.savedAt ? kept : other));
      kept.bookId = bookId;
      // This device has not seen the ebook's place: it only moves it forward.
      kept.base = 0;
    }
    if (reading && moved(reading)) reading = { ...reading, bookId: books.get(reading.bookId)!, base: 0 };
    if (orphans.length > 0) keep();
  };

  const flush = (reason: string): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    const userId = signedIn();
    if (!userId || ![...state.unsent, ...state.looks, ...state.marks, ...state.views].some((kept) => kept.userId === userId)) return Promise.resolve();
    if (waiting?.userId === userId) return waiting.done;
    const { promise, resolve } = Promise.withResolvers<void>();
    const mine = { userId, done: promise };
    waiting = mine;
    flushes.add(promise);
    let sent = new Map<KeptPosition, ReadingPositionRow | null>();
    let sentLooks: KeptLook[] = [];
    let sentMarks = new Set<KeptMark>();
    let sentViews: KeptView[] = [];
    const started = () => {
      if (waiting === mine) waiting = null;
    };
    void edit(({ books, positions, looks, marks, shelves, views }) => {
      started();
      adopt(books);
      sent = new Map();
      const ops: DodoLibraryOp[] = [];
      for (const kept of state.unsent) {
        if (kept.userId !== userId) continue;
        if (!books.has(kept.bookId)) {
          sent.set(kept, null);
          continue;
        }
        const stored = positions.find(({ profileId, bookId }) => profileId === kept.profileId && bookId === kept.bookId) ?? null;
        const { userId: _, ...save } = kept;
        const row = mergeReadingPosition(stored, save);
        sent.set(kept, row);
        if (row !== stored) ops.push({ type: "reading_position.set", payload: row });
      }
      sentLooks = state.looks.filter((kept) => kept.userId === userId);
      for (const { userId: _, ...row } of sentLooks) {
        const stored = looks.find(({ profileId }) => profileId === row.profileId);
        if (!stored || !sameLook(stored, row)) ops.push({ type: "reading_look.set", payload: row });
      }
      sentMarks = new Set(state.marks.filter((kept) => kept.userId === userId));
      const storedMarks = new Map(marks.map((row) => [row.id, row]));
      for (const { userId: _, change, ...row } of sentMarks) {
        if (!books.has(row.bookId)) continue;
        const stored = storedMarks.get(row.id);
        if (change === "removed") {
          if (stored) ops.push({ type: "reading_mark.delete", payload: { id: row.id } });
          // One that is gone was removed on another device meanwhile.
        } else if (stored ? stored.colour !== row.colour : change === "new") ops.push({ type: "reading_mark.set", payload: row });
      }
      sentViews = state.views.filter((kept) => kept.userId === userId);
      const owners = new Set([...shelves.values()].map(({ ownerId }) => ownerId));
      for (const { userId: _, ...row } of sentViews) {
        if (!owners.has(row.ownerId)) continue;
        const stored = views.find((entry) => sameOwner(entry, row));
        const isNews = (row.direction && row.direction !== stored?.direction) || (row.layout && row.layout !== stored?.layout);
        if (isNews) ops.push({ type: "comic_view.set", payload: row });
      }
      return ops;
    })
      .then(
        () => {
          log(`[places] ${reason}: ${sent.size} places, ${sentLooks.length} looks, ${sentMarks.size} marks and ${sentViews.length} views sent`);
          settle(sent, sentLooks, sentMarks, sentViews);
        },
        (error: unknown) => fail(`[places] ${reason}: not sent, kept for the next time: ${errorText(error)}`)
      )
      .finally(() => {
        started();
        flushes.delete(promise);
        resolve();
      });
    return promise;
  };

  return {
    load: async () => {
      try {
        const text = await storage.read();
        if (text !== null) state = parseKept(text);
      } catch (error) {
        fail(`[places] the kept places could not be read: ${errorText(error)}`);
      }
      if (state.device) return;
      state.device = options.newDeviceId();
      keep();
    },
    adopt,
    open: ({ profileId, bookId, fileId, stored }) => {
      const userId = signedIn();
      if (!userId) return null;
      reading = { userId, profileId, bookId, fileId, base: stored?.seq ?? 0 };
      const book = reading;
      let shown = stored;
      const kept = state.unsent.find((entry) => sameBook(entry, book));
      if (kept) {
        const { userId: _, ...save } = kept;
        shown = mergeReadingPosition(stored, save);
        if (shown === stored) state.unsent = state.unsent.filter((entry) => entry !== kept);
        else kept.base = reading.base;
        keep();
      }
      return shown && { fileId: shown.fileId, cfi: shown.cfi, fraction: shown.fraction };
    },
    move: ({ cfi, fraction }) => {
      if (!reading) return;
      const save: KeptPosition = { ...reading, cfi, fraction, device: state.device, savedAt: options.now() };
      state.unsent = [...state.unsent.filter((kept) => !sameBook(kept, save)), save];
      keep();
      timer ??= setTimeout(() => void flush("reading"), options.publishEveryMs);
    },
    close: () => {
      reading = null;
      return flush("book closed");
    },
    latest: ({ profileId, books, positions }) => {
      const userId = signedIn();
      const rows = new Map(positions.filter((row) => row.profileId === profileId).map((row) => [row.bookId, row]));
      for (const kept of state.unsent) {
        if (kept.userId !== userId || kept.profileId !== profileId) continue;
        const bookId = books.get(kept.bookId);
        if (bookId === undefined) continue;
        const { userId: _, ...save } = kept;
        // As `adopt` does: this device has not seen the ebook's place.
        rows.set(bookId, mergeReadingPosition(rows.get(bookId) ?? null, { ...save, bookId, base: bookId === kept.bookId ? kept.base : 0 }));
      }
      return [...rows.values()].map(({ bookId, fraction, savedAt }) => ({ bookId, fraction, savedAt }));
    },
    look: ({ profileId, stored }) => {
      const userId = signedIn();
      const unsent = state.looks.find((kept) => kept.userId === userId && kept.profileId === profileId);
      return readingLookOf(unsent ?? stored ?? DEFAULT_READING_LOOK);
    },
    setLook: (profileId, look) => {
      const userId = signedIn();
      if (!userId) return;
      state.looks = [...state.looks.filter((kept) => kept.userId !== userId || kept.profileId !== profileId), { userId, profileId, ...look }];
      keep();
      timer ??= setTimeout(() => void flush("reading"), options.publishEveryMs);
    },
    marks: ({ profileId, bookId, stored }) => {
      const userId = signedIn();
      const mine = (row: ReadingMarkRow) => row.profileId === profileId && row.bookId === bookId;
      const rows = new Map(stored.filter(mine).map((row) => [row.id, row]));
      for (const kept of state.marks) {
        if (kept.userId !== userId || !mine(kept)) continue;
        const { userId: _, change, ...row } = kept;
        if (change === "removed") rows.delete(row.id);
        else if (change === "new" || rows.has(row.id)) rows.set(row.id, row);
      }
      return [...rows.values()];
    },
    changeMark: (row, change) => {
      const userId = signedIn();
      if (!userId) return;
      const earlier = state.marks.find((kept) => kept.userId === userId && kept.id === row.id);
      // A new mark that got another colour before it was sent is still a new one.
      const kept: KeptMark = { ...row, userId, change: change === "changed" && earlier ? earlier.change : change };
      state.marks = [...state.marks.filter((entry) => entry !== earlier), kept];
      keep();
      timer ??= setTimeout(() => void flush("reading"), options.publishEveryMs);
    },
    view: ({ stored, ...owner }) => {
      const userId = signedIn();
      const unsent = state.views.find((kept) => kept.userId === userId && sameOwner(kept, owner));
      return { ...comicViewOf(stored.find((row) => sameOwner(row, owner))), ...comicViewOf(unsent) };
    },
    setView: ({ profileId, ownerId, kind }, view) => {
      const userId = signedIn();
      if (!userId) return;
      const owner = { profileId, ownerId, kind };
      const earlier = state.views.find((kept) => kept.userId === userId && sameOwner(kept, owner));
      state.views = [...state.views.filter((kept) => kept !== earlier), { ...earlier, userId, ...owner, ...comicViewOf(view) }];
      keep();
      timer ??= setTimeout(() => void flush("reading"), options.publishEveryMs);
    },
    flush,
    drop: (userId, profileId) => {
      if (reading?.userId === userId && reading.profileId === profileId) reading = null;
      const theirs = (kept: { userId: string; profileId: string }) => kept.userId === userId && kept.profileId === profileId;
      if (![...state.unsent, ...state.looks, ...state.marks, ...state.views].some(theirs)) return;
      state.unsent = state.unsent.filter((kept) => !theirs(kept));
      state.looks = state.looks.filter((kept) => !theirs(kept));
      state.marks = state.marks.filter((kept) => !theirs(kept));
      state.views = state.views.filter((kept) => !theirs(kept));
      keep();
    },
    writes: {
      pending: () => flushes.size + (writing ? 1 : 0),
      idle: async () => {
        while (writing || flushes.size > 0) await Promise.all([writing, ...flushes]);
      },
    },
  };
};
