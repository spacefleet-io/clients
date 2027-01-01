import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  DODO_LIBRARY_SCHEMA_VERSION,
  DodoLibraryTooNewError,
  dodoLibraryMigrationStatements,
  dodoOpStatements,
  SHOWN_KIND_SQL,
  type BookRow,
  type BookAudio,
  type ComicPageList,
  type DodoLibraryOp,
} from "../src/index";

const library = () => {
  const db = new Database(":memory:");
  for (const sql of dodoLibraryMigrationStatements(0)) db.run(sql);
  const apply = (...ops: DodoLibraryOp[]) => {
    for (const op of ops) for (const { sql, params } of dodoOpStatements(op)) db.query(sql).run(...params);
  };
  const ids = (table: string, column = "id") =>
    db.query<{ v: string }, []>(`SELECT ${column} AS v FROM ${table} ORDER BY 1`).all().map((row) => row.v);
  return { db, apply, ids };
};

const book = (id: string, more: Partial<BookRow> = {}): DodoLibraryOp => ({
  type: "book.upsert",
  payload: {
    id,
    kind: "book",
    title: `Title ${id}`,
    sortTitle: id,
    authors: ["Jules Verne", "Hetzel"],
    sortAuthor: "Verne, Jules",
    seriesId: null,
    seriesPosition: null,
    language: "fr",
    publisher: null,
    publishedYear: 1870,
    isbn: null,
    description: null,
    coverObjectKey: `cover-${id}`,
    coverThumbObjectKey: null,
    createdAt: 1,
    ...more,
  },
});

const file = (id: string, bookId: string, keys: string[], audio: BookAudio | null = null, pageList?: ComicPageList): DodoLibraryOp => ({
  type: "book_file.upsert",
  payload: {
    file: { id, bookId, format: "epub", name: `${id}.epub`, sizeBytes: keys.length * 10, sha256: `sha-${id}`, createdAt: 1, chapters: [] },
    chunks: keys.map((objectKey, idx) => ({ idx, objectKey, plainOffset: idx * 10, plainSize: 10 })),
    audio,
    ...(pageList && { pageList }),
  },
});

const PAGE_LIST: ComicPageList = { rightToLeft: true, files: [[70, 900], [50, 800]], pages: [1, 0] };

const series: DodoLibraryOp = { type: "series.upsert", payload: { id: "s1", title: "Voyages", sortTitle: "Voyages" } };

describe("Dodo library ops", () => {
  it("applies the same change twice with the result of once, the last write of a book winning", () => {
    const { db, apply, ids } = library();
    const ops = [series, book("b1", { seriesId: "s1", seriesPosition: 1.5 }), file("f1", "b1", ["k0", "k1"])];
    apply(...ops, ...ops, book("b1", { title: "Renamed", coverObjectKey: null }));
    expect(db.query("SELECT title, authors, series_id, cover_object_key FROM books").all()).toEqual([
      { title: "Renamed", authors: '["Jules Verne","Hetzel"]', series_id: null, cover_object_key: null },
    ]);
    expect(ids("book_file_chunks", "object_key")).toEqual(["k0", "k1"]);
  });

  // @req DODO-FMT-13[dodo]
  it("keeps where the pages of a comic are until the comic is deleted, whoever sends its file again", () => {
    const { db, apply } = library();
    const lists = () => db.query<{ pages: string }, []>("SELECT pages FROM comic_pages").all().map(({ pages }) => JSON.parse(pages));
    apply(book("b1"), file("f1", "b1", ["k0"], null, PAGE_LIST));
    expect(lists()).toEqual([PAGE_LIST]);
    // An older app sends no list.
    apply(file("f1", "b1", ["k1"]));
    expect(lists()).toEqual([PAGE_LIST]);
    apply({ type: "book.delete", payload: { id: "b1" } });
    expect(lists()).toEqual([]);
  });

  // @req DODO-FMT-14[dodo]
  it("corrects a book's language and nothing else of it", () => {
    const { db, apply } = library();
    const books = () => db.query<Record<string, unknown>, []>("SELECT * FROM books ORDER BY id").all();
    apply(book("b1"), book("b2"));
    const [first, second] = books();
    apply({ type: "book.language", payload: { id: "b1", language: "en" } });
    expect(books()).toEqual([{ ...first, language: "en" }, second!]);
  });

  it("replaces every piece of a file sealed again with fewer pieces", () => {
    const { apply, ids } = library();
    apply(book("b1"), file("f1", "b1", ["k0", "k1", "k2"]), file("f1", "b1", ["n0"]));
    expect(ids("book_file_chunks", "object_key")).toEqual(["n0"]);
  });

  it("deletes a book with its files and pieces, and its series only with the last volume", () => {
    const { apply, ids } = library();
    apply(series, book("b1", { seriesId: "s1" }), book("b2", { seriesId: "s1" }), file("f1", "b1", ["k1"]), file("f2", "b2", ["k2"]));
    apply({ type: "book.delete", payload: { id: "b1" } });
    expect([ids("books"), ids("book_files"), ids("book_file_chunks", "object_key"), ids("series")]).toEqual([["b2"], ["f2"], ["k2"], ["s1"]]);
    apply({ type: "book.delete", payload: { id: "b2" } });
    expect([ids("books"), ids("series")]).toEqual([[], []]);
  });

  it("keeps who reads a recording, its length, files and chapters, gone with its book", () => {
    const { db, apply, ids } = library();
    const audio = (narrator: string): BookAudio => ({
      narrators: [narrator],
      durationMs: 9000,
      parts: [{ name: "1.mp3", sizeBytes: 20, durationMs: 9000 }],
      chapters: [{ title: "", startMs: 0 }],
    });
    apply(book("b1"), file("f1", "b1", ["k1"], audio("Ann")), file("f1", "b1", ["k1"], audio("Ben")), book("b2"), file("f2", "b2", ["k2"], audio("Eve")));
    expect(db.query("SELECT * FROM audiobooks WHERE book_file_id = 'f1'").all()).toEqual([
      { book_file_id: "f1", narrators: '["Ben"]', duration_ms: 9000, parts: '[{"name":"1.mp3","sizeBytes":20,"durationMs":9000}]', chapters: '[{"title":"","startMs":0}]' },
    ]);
    apply({ type: "book.delete", payload: { id: "b1" } });
    expect(ids("audiobooks", "book_file_id")).toEqual(["f2"]);
  });

  it("keeps one place per profile and book, gone with the book or the profile", () => {
    const { db, apply, ids } = library();
    const place = (profileId: string, bookId: string, cfi: string, seq: number): DodoLibraryOp => ({
      type: "reading_position.set",
      payload: { profileId, bookId, fileId: "f1", cfi, fraction: 0.25, seq, device: "d", savedAt: 5 },
    });
    apply(book("b1"), book("b2"), place("ann", "b1", "one", 1), place("ben", "b1", "two", 1), place("ann", "b2", "three", 1), place("ann", "b1", "four", 2));
    expect(db.query("SELECT cfi, fraction, seq FROM reading_positions WHERE profile_id = 'ann' AND book_id = 'b1'").all()).toEqual([
      { cfi: "four", fraction: 0.25, seq: 2 },
    ]);
    apply({ type: "profile_reading.clear", payload: { profileId: "ben" } });
    expect(ids("reading_positions", "cfi")).toEqual(["four", "three"]);
    apply({ type: "book.delete", payload: { id: "b1" } });
    expect(ids("reading_positions", "cfi")).toEqual(["three"]);
  });

  it("keeps one look per profile, the last written, gone with the profile", () => {
    const { db, apply, ids } = library();
    const look = (profileId: string, textSize: number, lineSpacing: number | null): DodoLibraryOp => ({
      type: "reading_look.set",
      payload: { profileId, font: "serif", textSize, lineSpacing, margins: "wide", page: "dark" },
    });
    apply(look("ann", 120, 1.6), look("ben", 90, 1.3), look("ann", 150, null));
    expect(db.query("SELECT * FROM reading_looks WHERE profile_id = 'ann'").all()).toEqual([
      { profile_id: "ann", font: "serif", text_size: 150, line_spacing: null, margins: "wide", page: "dark" },
    ]);
    apply({ type: "profile_reading.clear", payload: { profileId: "ann" } });
    expect(ids("reading_looks", "profile_id")).toEqual(["ben"]);
  });

  it("keeps the bookmarks and highlights of each profile, gone one by one, with the book or with the profile", () => {
    const { db, apply, ids } = library();
    const mark = (id: string, profileId: string, bookId: string, colour: "yellow" | "blue" | null): DodoLibraryOp => ({
      type: "reading_mark.set",
      payload: { id, profileId, bookId, fileId: "f1", kind: colour ? "highlight" : "bookmark", cfi: `at-${id}`, fraction: 0.5, text: "Call me", chapter: null, colour, createdAt: 7 },
    });
    apply(book("b1"), book("b2"), mark("m1", "ann", "b1", "yellow"), mark("m2", "ann", "b1", null), mark("m3", "ann", "b2", null), mark("m4", "ben", "b2", null));
    apply(mark("m1", "ann", "b1", "blue"));
    expect(db.query("SELECT * FROM reading_marks WHERE id = 'm1'").all()).toEqual([
      { id: "m1", profile_id: "ann", book_id: "b1", file_id: "f1", kind: "highlight", cfi: "at-m1", fraction: 0.5, text: "Call me", chapter: null, colour: "blue", created_at: 7 },
    ]);
    apply({ type: "reading_mark.delete", payload: { id: "m2" } });
    expect(ids("reading_marks")).toEqual(["m1", "m3", "m4"]);
    apply({ type: "profile_reading.clear", payload: { profileId: "ben" } });
    expect(ids("reading_marks")).toEqual(["m1", "m3"]);
    apply({ type: "book.delete", payload: { id: "b1" } });
    expect(ids("reading_marks")).toEqual(["m3"]);
  });

  // @req DODO-FMT-09[dodo]
  it("keeps the type the user chose for a book through any later import of it", () => {
    const { db, apply } = library();
    const shown = () => db.query(`SELECT ${SHOWN_KIND_SQL} AS kind FROM books b`).get();
    apply(book("b1", { kind: "comic" }));
    expect(shown()).toEqual({ kind: "comic" });
    apply({ type: "book.move", payload: { id: "b1", kind: "manga" } }, book("b1", { kind: "comic", title: "Renamed" }));
    expect(shown()).toEqual({ kind: "manga" });
  });

  // @req DODO-LIB-12[dodo]
  it("puts a new volume where the user moved the rest of its series, and leaves alone those already there", () => {
    const { db, apply } = library();
    const shown = () => Object.fromEntries(db.query(`SELECT b.id, ${SHOWN_KIND_SQL} FROM books b`).values());
    const volume = (id: string, kind: "book" | "manga" | "comic" = "comic") => [book(id, { kind, seriesId: "s1" }), file(`f-${id}`, id, [`k-${id}`])];
    const move = (id: string, kind: "manga" | "comic"): DodoLibraryOp => ({ type: "book.move", payload: { id, kind } });
    apply(series, ...volume("v1"), ...volume("v2"), move("v1", "manga"), ...volume("v3"));
    // Only one of the two was moved: that says nothing of the series.
    expect(shown()).toEqual({ v1: "manga", v2: "comic", v3: "comic" });
    apply(move("v2", "manga"), move("v3", "manga"), ...volume("v4"), ...volume("novel", "book"));
    expect(shown()).toEqual({ v1: "manga", v2: "manga", v3: "manga", v4: "manga", novel: "book" });
    apply(move("v4", "comic"), ...volume("v4"), ...volume("v1"), ...volume("v5"));
    expect(shown()).toEqual({ v1: "manga", v2: "manga", v3: "manga", v4: "comic", v5: "comic", novel: "book" });
  });

  // @req DODO-LIB-07[dodo]
  it("never leaves a comic joined to an audiobook, whichever change arrives first", () => {
    const { db, apply } = library();
    const rows = () => db.query(`SELECT b.id, ${SHOWN_KIND_SQL}, b.joined_to FROM books b ORDER BY b.id`).values();
    const join: DodoLibraryOp = { type: "book.join", payload: { id: "r1", to: "b1" } };
    const move = (id: string, kind: "comic" | "book"): DodoLibraryOp => ({ type: "book.move", payload: { id, kind } });
    apply(book("b1"), book("r1"), move("b1", "comic"), join);
    expect(rows()).toEqual([["b1", "comic", null], ["r1", "book", null]]);
    apply(move("b1", "book"), join, move("b1", "comic"), move("r1", "comic"));
    expect(rows()).toEqual([["b1", "book", null], ["r1", "book", "b1"]]);
  });

  // @req DODO-FMT-09[dodo]
  it("keeps the direction and the view a profile chose for each type of a series, apart, and gone with the last volume or the profile", () => {
    const { db, apply } = library();
    const views = (profile: string) =>
      db.query("SELECT owner_id, kind, direction, layout FROM comic_views WHERE profile_id = ? ORDER BY owner_id, kind").values(profile);
    const set = (profileId: string, ownerId: string, view: { direction?: "ltr" | "rtl"; layout?: "page" | "scroll" }): DodoLibraryOp => ({
      type: "comic_view.set",
      payload: { profileId, ownerId, kind: "comic", ...view },
    });
    apply(series, book("b1", { kind: "comic", seriesId: "s1" }), book("b2", { kind: "comic", seriesId: "s1" }), book("b3", { kind: "comic" }));
    apply(set("ann", "s1", { direction: "rtl" }), set("ann", "s1", { layout: "scroll" }), set("ann", "b3", { layout: "page" }), set("ben", "s1", { direction: "ltr" }));
    expect(views("ann")).toEqual([["b3", "comic", null, "page"], ["s1", "comic", "rtl", "scroll"]]);

    // Volume 1 is a manga: it is still read the way each profile chose. A choice made for the manga is not undone by moving volume 2.
    apply({ type: "book.move", payload: { id: "b1", kind: "manga" } });
    expect(views("ann")).toEqual([["b3", "comic", null, "page"], ["s1", "comic", "rtl", "scroll"], ["s1", "manga", "rtl", "scroll"]]);
    apply({ type: "comic_view.set", payload: { profileId: "ben", ownerId: "s1", kind: "manga", direction: "rtl" } }, { type: "book.move", payload: { id: "b2", kind: "manga" } });
    expect(views("ben")).toEqual([["s1", "comic", "ltr", null], ["s1", "manga", "rtl", null]]);

    apply({ type: "book.delete", payload: { id: "b1" } }, { type: "book.delete", payload: { id: "b3" } });
    expect(views("ann")).toEqual([["s1", "comic", "rtl", "scroll"], ["s1", "manga", "rtl", "scroll"]]);
    apply({ type: "profile_reading.clear", payload: { profileId: "ann" } });
    expect([views("ann"), views("ben").length]).toEqual([[], 2]);
    apply({ type: "book.delete", payload: { id: "b2" } });
    expect(views("ben")).toEqual([]);
  });

  // @req DODO-SYNC-05[dodo]
  describe("a recording joined to its ebook", () => {
    const AUDIO: BookAudio = { narrators: ["Ann"], durationMs: 9000, parts: [], chapters: [] };
    const join = (id: string, to: string): DodoLibraryOp => ({ type: "book.join", payload: { id, to } });
    const separate = (id: string): DodoLibraryOp => ({ type: "book.separate", payload: { id } });
    const place = (profileId: string, bookId: string, fraction: number, seq: number, savedAt: number): DodoLibraryOp => ({
      type: "reading_position.set",
      payload: { profileId, bookId, fileId: `f-${bookId}`, cfi: `${bookId}@${fraction}`, fraction, seq, device: "d", savedAt },
    });
    const pair = () => {
      const lib = library();
      lib.apply(series, book("text"), file("f-text", "text", ["k0"]), book("sound", { seriesId: "s1" }), file("f-sound", "sound", ["k1"], AUDIO), book("other"));
      const joined = () => Object.fromEntries(lib.db.query<{ id: string; to: string | null }, []>("SELECT id, joined_to AS 'to' FROM books").all().map((row) => [row.id, row.to]));
      const places = () =>
        lib.db.query("SELECT profile_id AS who, book_id AS book, cfi, seq FROM reading_positions ORDER BY 1, 2").all().map((row) => Object.values(row as object).join(" "));
      return { ...lib, joined, places };
    };

    it("shares the last place of each profile, and gives it back to both when separated", () => {
      const { apply, joined, places } = pair();
      apply(place("ann", "text", 0.2, 3, 10), place("ann", "sound", 0.6, 1, 20), place("ben", "text", 0.9, 1, 20), place("ben", "sound", 0.1, 7, 10), place("eve", "sound", 0.3, 2, 5));
      apply(join("sound", "text"), join("sound", "text"));
      expect(joined()).toEqual({ text: null, sound: "text", other: null });
      expect(places()).toEqual(["ann sound sound@0.6 1", "ann text sound@0.6 4", "ben sound sound@0.1 7", "ben text text@0.9 1", "eve sound sound@0.3 2", "eve text sound@0.3 3"]);
      apply(place("ann", "text", 0.7, 5, 30), separate("sound"), separate("sound"));
      expect(joined()).toEqual({ text: null, sound: null, other: null });
      expect(places()).toEqual(["ann sound text@0.7 6", "ann text text@0.7 5", "ben sound text@0.9 8", "ben text text@0.9 1", "eve sound sound@0.3 4", "eve text sound@0.3 3"]);
    });

    it("remembers that two books are not one, until they are joined by hand or one is deleted", () => {
      const { apply, db } = pair();
      const keepApart = (id: string, to: string): DodoLibraryOp => ({ type: "book.keep_apart", payload: { id, to } });
      const apart = () => db.query("SELECT recording_id AS r, ebook_id AS e FROM books_apart ORDER BY 1, 2").all().map((row) => Object.values(row as object).join(" "));
      apply(keepApart("sound", "other"), keepApart("sound", "other"), keepApart("sound", "gone"));
      expect(apart()).toEqual(["sound other"]);
      apply(join("sound", "text"), separate("sound"), separate("sound"));
      expect(apart()).toEqual(["sound other", "sound text"]);
      apply(join("sound", "text"));
      expect(apart()).toEqual(["sound other"]);
      apply({ type: "book.delete", payload: { id: "other" } });
      expect(apart()).toEqual([]);
      apply(separate("sound"), { type: "book.delete", payload: { id: "sound" } });
      expect(apart()).toEqual([]);
    });

    it("stays a pair: neither side is joined to a third book, to itself or to one that is gone", () => {
      const { apply, joined } = pair();
      apply(join("sound", "sound"), join("sound", "gone"), join("sound", "text"), join("other", "text"), join("other", "sound"), join("text", "other"), join("sound", "other"));
      expect(joined()).toEqual({ text: null, sound: "text", other: null });
    });

    it("stays joined when either book is written again", () => {
      const { apply, joined } = pair();
      apply(join("sound", "text"), book("sound", { title: "Renamed" }), book("text"));
      expect(joined()).toMatchObject({ sound: "text" });
    });

    it("is deleted with the ebook, and alone by its own id", () => {
      const whole = pair();
      whole.apply(join("sound", "text"), place("ann", "sound", 0.1, 1, 1), { type: "book.delete", payload: { id: "text" } });
      expect([whole.ids("books"), whole.ids("book_file_chunks", "object_key"), whole.ids("audiobooks", "book_file_id"), whole.ids("series"), whole.places()]).toEqual([["other"], [], [], [], []]);
      const alone = pair();
      alone.apply(join("sound", "text"), { type: "book.delete", payload: { id: "sound" } });
      expect([alone.ids("books"), alone.ids("book_files")]).toEqual([["other", "text"], ["f-text"]]);
    });
  });

  it("refuses a change of a type this build does not know", () => {
    const later = { type: "book.fold", payload: {} } as unknown as DodoLibraryOp;
    expect(() => dodoOpStatements(later)).toThrow("book.fold");
  });
});

describe("Dodo library schema", () => {
  it("brings a file of version 1 to this build's version without touching its books", () => {
    const db = new Database(":memory:");
    const later = dodoLibraryMigrationStatements(1);
    for (const sql of dodoLibraryMigrationStatements(0).slice(0, -later.length)) db.run(sql);
    db.run("INSERT INTO series (id, title, sort_title) VALUES ('s1', 'Voyages', 'Voyages')");
    for (const sql of later) db.run(sql);
    expect(db.query("SELECT id FROM series").all()).toEqual([{ id: "s1" }]);
    expect(db.query("SELECT * FROM reading_positions").all()).toEqual([]);
    expect(db.query("SELECT * FROM reading_looks").all()).toEqual([]);
    expect(db.query("SELECT * FROM reading_marks").all()).toEqual([]);
    expect(db.query("SELECT * FROM audiobooks").all()).toEqual([]);
    expect(db.query("SELECT joined_to FROM books").all()).toEqual([]);
  });

  // @req DODO-FMT-09[dodo]
  it("changes nothing in a library made before comics, and takes what a device had not sent yet", () => {
    const made: DodoLibraryOp[] = [
      series,
      book("b1", { seriesId: "s1", seriesPosition: 1 }),
      file("f1", "b1", ["k1"]),
      book("r1"),
      file("g1", "r1", ["k2"], { narrators: ["Ann"], durationMs: 9, parts: [], chapters: [] }),
      { type: "reading_position.set", payload: { profileId: "ann", bookId: "b1", fileId: "f1", cfi: "one", fraction: 0.2, seq: 1, device: "d", savedAt: 5 } },
    ];
    const unsent: DodoLibraryOp[] = [
      book("b2", { seriesId: "s1", seriesPosition: 2 }),
      file("f2", "b2", ["k3"]),
      { type: "reading_position.set", payload: { profileId: "ann", bookId: "b1", fileId: "f1", cfi: "two", fraction: 0.4, seq: 2, device: "d", savedAt: 6 } },
      { type: "reading_look.set", payload: { profileId: "ann", font: "serif", textSize: 120, lineSpacing: null, margins: "wide", page: "dark" } },
      { type: "reading_mark.set", payload: { id: "m1", profileId: "ann", bookId: "b1", fileId: "f1", kind: "bookmark", cfi: "at", fraction: 0.3, text: "", chapter: null, colour: null, createdAt: 7 } },
    ];
    const db = new Database(":memory:");
    const apply = (ops: DodoLibraryOp[]) => {
      for (const op of ops) for (const { sql, params } of dodoOpStatements(op)) db.query(sql).run(...params);
    };
    const tables = ["series", "books", "book_files", "book_file_chunks", "audiobooks", "reading_positions", "reading_looks", "reading_marks", "books_apart"];
    const contents = () => Object.fromEntries(tables.map((table) => [table, db.query(`SELECT * FROM ${table} ORDER BY 1, 2`).all() as object[]]));
    const comics = dodoLibraryMigrationStatements(8);
    for (const sql of dodoLibraryMigrationStatements(0).slice(0, -comics.length)) db.run(sql);
    apply(made);
    // Joined by the version before, whose words did not know the types.
    db.run("UPDATE books SET joined_to = 'b1' WHERE id = 'r1'");
    const before = contents();
    for (const sql of comics) db.run(sql);
    const books = before.books!.map((row) => ({ ...row, picked_kind: null }));
    expect(contents()).toEqual({ ...before, books });

    apply(unsent);
    const now = library();
    now.apply(...made, { type: "book.join", payload: { id: "r1", to: "b1" } }, ...unsent);
    expect(contents()).toEqual(Object.fromEntries(tables.map((table) => [table, now.db.query(`SELECT * FROM ${table} ORDER BY 1, 2`).all() as object[]])));
  });

  // @req DODO-FMT-13[dodo]
  it("gives a library an older app made a place for the pages of a comic, and that app still opens it", () => {
    const { db, apply } = library();
    apply(book("b1"), file("f1", "b1", ["k0"]));
    db.run("DROP TABLE comic_pages");
    // The second time as at every later opening.
    for (let times = 0; times < 2; times++) for (const sql of dodoLibraryMigrationStatements(DODO_LIBRARY_SCHEMA_VERSION)) db.run(sql);
    apply(file("f1", "b1", ["k0"], null, PAGE_LIST));
    expect(db.query("SELECT book_file_id FROM comic_pages").all()).toEqual([{ book_file_id: "f1" }]);
    // What an older app goes by: it refuses a higher number.
    expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 9 });
  });

  it("leaves an up-to-date file alone and refuses a newer one", () => {
    const { db } = library();
    expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: DODO_LIBRARY_SCHEMA_VERSION });
    const before = db.query("SELECT * FROM sqlite_schema").all();
    for (const sql of dodoLibraryMigrationStatements(DODO_LIBRARY_SCHEMA_VERSION)) db.run(sql);
    expect(db.query("SELECT * FROM sqlite_schema").all()).toEqual(before);
    expect(() => dodoLibraryMigrationStatements(DODO_LIBRARY_SCHEMA_VERSION + 1)).toThrow(DodoLibraryTooNewError);
  });
});
