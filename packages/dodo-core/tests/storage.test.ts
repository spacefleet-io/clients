/**
 * @test-id DODO-CORE-STORAGE-001
 * @level unit
 * @req DODO-ACCT-01[dodo]
 * @why The plan page lists what each book takes: its file's pieces and its covers, against the server's own sizes; what
 *   belongs to no book is counted apart, so the list always adds up to the app's figure.
 * @covers packages/dodo-core/src/storage.ts
 */
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { expect, test } from "bun:test";
import { dodoLibraryMigrationStatements } from "@space/dodo-library-db-definition";
import { dodoStorageByBook } from "../src/storage";

test("DODO-CORE-STORAGE-001 counts a book's files and covers, an ebook with its audiobook, biggest book first", async () => {
  const db = new Database(":memory:");
  for (const statement of dodoLibraryMigrationStatements(0)) db.run(statement);
  const book = db.prepare(
    "INSERT INTO books (id, kind, title, sort_title, authors, sort_author, cover_object_key, cover_thumb_object_key, created_at) VALUES (?, 'book', ?, ?, ?, '', ?, ?, 1)"
  );
  book.run("small", "Alice", "Alice", '["Lewis Carroll"]', null, null);
  book.run("big", "Emma", "Emma", '["Jane Austen","A. Editor"]', "cover", "thumb");
  const file = db.prepare("INSERT INTO book_files (id, book_id, format, name, size_bytes, sha256, created_at) VALUES (?, ?, 'epub', 'b.epub', 1, ?, 1)");
  const chunk = db.prepare("INSERT INTO book_file_chunks (book_file_id, idx, object_key, plain_offset, plain_size) VALUES (?, ?, ?, 0, 1)");
  db.run("INSERT INTO books (id, kind, title, sort_title, authors, sort_author, cover_object_key, created_at, joined_to) VALUES ('read', 'book', 'Emma, read', 'Emma', '[]', '', 'square', 1, 'big')");
  file.run("f-read", "read", "s3");
  chunk.run("f-read", 0, "r0");
  file.run("f-small", "small", "s1");
  file.run("f-big", "big", "s2");
  chunk.run("f-small", 0, "a0");
  chunk.run("f-big", 0, "e0");
  chunk.run("f-big", 1, "e1");

  const storage = await dodoStorageByBook(
    async <T>(sql: string, params: unknown[] = []) => db.query(sql).all(...(params as SQLQueryBindings[])) as T[],
    [
      { key: "a0", countedBytes: 10 },
      { key: "e0", countedBytes: 20 },
      { key: "e1", countedBytes: 5 },
      { key: "cover", countedBytes: 3 },
      { key: "thumb", countedBytes: 1 },
      { key: "square", countedBytes: 100 },
      { key: "r0", countedBytes: 1000 },
      { key: "left-over", countedBytes: 7 },
    ]
  );
  expect(storage).toEqual({
    totalBytes: 1146,
    otherBytes: 7,
    titles: [
      { id: "big", title: "Emma", detail: "Jane Austen, A. Editor", usedBytes: 1129 },
      { id: "small", title: "Alice", detail: "Lewis Carroll", usedBytes: 10 },
    ],
  });
});
