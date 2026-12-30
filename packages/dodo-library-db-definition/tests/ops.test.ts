import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  DODO_LIBRARY_SCHEMA_VERSION,
  DodoLibraryTooNewError,
  dodoLibraryMigrationStatements,
  dodoOpStatements,
  type BookRow,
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

const file = (id: string, bookId: string, keys: string[]): DodoLibraryOp => ({
  type: "book_file.upsert",
  payload: {
    file: { id, bookId, format: "epub", name: `${id}.epub`, sizeBytes: keys.length * 10, sha256: `sha-${id}`, createdAt: 1 },
    chunks: keys.map((objectKey, idx) => ({ idx, objectKey, plainOffset: idx * 10, plainSize: 10 })),
  },
});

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
  });

  it("leaves an up-to-date file alone and refuses a newer one", () => {
    const { db } = library();
    expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: DODO_LIBRARY_SCHEMA_VERSION });
    expect(dodoLibraryMigrationStatements(DODO_LIBRARY_SCHEMA_VERSION)).toEqual([]);
    expect(() => dodoLibraryMigrationStatements(DODO_LIBRARY_SCHEMA_VERSION + 1)).toThrow(DodoLibraryTooNewError);
  });
});
