/**
 * @test-id DODO-CORE-DETAILS-001
 * @level unit
 * @req DODO-LIB-03[dodo]
 * @req DODO-META-02[dodo]
 * @req DODO-SYNC-01[dodo]
 * @why A book's page shows its description and its recording's narrators, length and chapters; a book without a
 *   recording, one with two, or one that is gone still answers once.
 * @covers packages/dodo-core/src/bookDetails.ts, packages/dodo-core/src/shelf.ts
 */
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { dodoLibraryMigrationStatements } from "@space/dodo-library-db-definition";
import { type BookDetailsRow, bookDetailsOf, bookDetailsSql, NO_BOOK_DETAILS } from "../src/bookDetails";
import { findBook, canListen, isReadable, SHELF_BOOKS_SQL, shelfBooksOf, type ShelfBookRow, versionsOf } from "../src/shelf";

test("DODO-CORE-DETAILS-001 answers a description and the first recording of a book", () => {
  const db = new Database(":memory:");
  for (const statement of dodoLibraryMigrationStatements(0)) db.run(statement);
  const book = db.prepare("INSERT INTO books (id, kind, title, sort_title, authors, sort_author, description, created_at) VALUES (?, 'book', ?, ?, '[]', '', ?, 1)");
  const file = db.prepare("INSERT INTO book_files (id, book_id, format, name, size_bytes, sha256, created_at) VALUES (?, ?, ?, 'f', 1, ?, ?)");
  const recording = db.prepare("INSERT INTO audiobooks (book_file_id, narrators, duration_ms, parts, chapters) VALUES (?, ?, ?, ?, ?)");
  book.run("text", "Text", "Text", "Read me.");
  file.run("text-1", "text", "epub", "h1", 1);
  book.run("both", "Both", "Both", null);
  file.run("both-late", "both", "mp3", "h2", 3);
  file.run("both-text", "both", "epub", "h3", 1);
  file.run("both-first", "both", "m4b", "h4", 2);
  recording.run("both-late", '["Late"]', 5, "[]", "[]");
  recording.run("both-first", '["Ann","Bo"]', 4000, '[{"name":"a.mp3","sizeBytes":1,"durationMs":4000}]', '[{"title":"One","startMs":0}]');
  book.run("sound", "Sound", "Sound", null);
  file.run("sound-1", "sound", "m4b", "h5", 1);
  recording.run("sound-1", "[]", 9, "[]", "[]");

  const details = (id: string) => bookDetailsOf(db.query(bookDetailsSql(true)).get(id) as BookDetailsRow | undefined);
  expect(details("text")).toEqual({ description: "Read me.", audiobook: null });
  expect(details("both")).toEqual({ description: null, audiobook: { narrators: ["Ann", "Bo"], durationMs: 4000, parts: [{ name: "a.mp3", sizeBytes: 1, durationMs: 4000 }], chapters: [{ title: "One", startMs: 0 }] } });
  // Added by an app that kept the signs of Markdown.
  book.run("marked", "Marked", "Marked", "**Read** me, c\u00c3\u00b4t\u00c3\u00a9.");
  expect(details("marked")).toEqual({ description: "Read me, c\u00f4t\u00e9.", audiobook: null });
  db.run("DELETE FROM books WHERE id = 'marked'");
  expect(details("gone")).toEqual(NO_BOOK_DETAILS);
  expect(db.query(bookDetailsSql(false)).all()).toHaveLength(3);

  book.run("drawn", "Drawn", "Drawn", null);
  file.run("drawn-1", "drawn", "cbz", "h6", 1);

  const shelf = shelfBooksOf(db.query(SHELF_BOOKS_SQL).all() as ShelfBookRow[]);
  expect(Object.fromEntries(shelf.map((one) => [one.id, isReadable(one)]))).toEqual({ text: true, both: true, sound: false, drawn: true });
  // A comic is read and never heard: its pages are pictures.
  expect(Object.fromEntries(shelf.map((one) => [one.id, canListen(one)]))).toEqual({ text: true, both: true, sound: true, drawn: false });
  expect(Object.fromEntries(shelf.map((one) => [one.id, one.recordingId]))).toEqual({ text: null, both: "both", sound: "sound", drawn: null });

  db.run("INSERT INTO books_apart (recording_id, ebook_id) VALUES ('sound', 'both'), ('sound', 'text')");
  const apart = shelfBooksOf(db.query(SHELF_BOOKS_SQL).all() as ShelfBookRow[]).map((one) => [one.id, one.apartFrom]);
  expect(Object.fromEntries(apart)).toEqual({ text: [], both: [], sound: ["both", "text"], drawn: [] });
});

test("an ebook and its audiobook are one book: the ebook speaks, the audiobook adds what it does not say", () => {
  const db = new Database(":memory:");
  for (const statement of dodoLibraryMigrationStatements(0)) db.run(statement);
  db.run("INSERT INTO series (id, title, sort_title) VALUES ('se', 'Moon', 'Moon')");
  const book = db.prepare(`INSERT INTO books (id, kind, title, sort_title, authors, sort_author, description, series_id, series_position, publisher, cover_object_key, cover_thumb_object_key, created_at, joined_to)
    VALUES (?, 'book', ?, ?, '["Jules Verne"]', '', ?, ?, ?, ?, ?, ?, ?, ?)`);
  const file = db.prepare("INSERT INTO book_files (id, book_id, format, name, size_bytes, sha256, created_at) VALUES (?, ?, ?, 'f', 1, ?, ?)");
  book.run("text", "Around the Moon", "Around the Moon", null, null, null, "Hetzel", null, null, 1, null);
  file.run("text-1", "text", "epub", "h1", 1);
  book.run("sound", "Around the Moon (Unabridged)", "Around the Moon", "Read by Ann.", "se", 2, "LibriVox", "big", "small", 7, "text");
  file.run("sound-1", "sound", "m4b", "h2", 7);
  db.run("INSERT INTO audiobooks (book_file_id, narrators, duration_ms, parts, chapters) VALUES ('sound-1', '[\"Ann\"]', 9, '[]', '[]')");

  const shelf = shelfBooksOf(db.query(SHELF_BOOKS_SQL).all() as ShelfBookRow[]);
  expect(shelf).toHaveLength(1);
  expect(shelf[0]).toMatchObject({
    id: "text", title: "Around the Moon", series: { id: "se" }, seriesPosition: 2, publisher: "Hetzel", coverKey: "big", thumbKey: "small", format: "epub", recordingId: "sound", createdAt: 7,
  });
  expect(versionsOf(shelf[0]!)).toEqual(["text", "sound"]);
  expect(findBook(shelf, "sound")).toBe(shelf[0]);
  for (const id of ["text", "sound"]) {
    expect(db.query(bookDetailsSql(true)).all(id)).toEqual([expect.objectContaining({ id: "text", description: "Read by Ann.", narrators: '["Ann"]' })]);
  }
  expect(db.query(bookDetailsSql(false)).all()).toHaveLength(1);
  // A comic has the shape of a page too, though nothing reads it yet in place of an ebook.
  db.run("INSERT INTO books (id, kind, title, sort_title, authors, sort_author, cover_object_key, created_at) VALUES ('comic', 'comic', 'Strand', 'Strand', '[]', '', 'front', 1)");
  file.run("comic-1", "comic", "cbz", "h3", 1);
  expect(findBook(shelfBooksOf(db.query(SHELF_BOOKS_SQL).all() as ShelfBookRow[]), "comic")).toMatchObject({ kind: "comic", recordingId: null });
  db.run("DELETE FROM books WHERE id = 'comic'");
  // A cover of the ebook's own is a page's, not a square.
  db.run("UPDATE books SET cover_object_key = 'page' WHERE id = 'text'");
  expect(shelfBooksOf(db.query(SHELF_BOOKS_SQL).all() as ShelfBookRow[])[0]).toMatchObject({ coverKey: "page", thumbKey: null });
});
