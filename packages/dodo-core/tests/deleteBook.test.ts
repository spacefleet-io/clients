/**
 * @test-id DODO-CORE-DELETE-BOOK-001
 * @level unit
 * @req DODO-LIB-10[dodo]
 * @req STOR-PLACE-06[dodo]
 * @why Deleting a book frees its files and covers and nothing another book still shows; deleting one version of a joined
 *   book never takes the other along. The leftover clean-up spares every stored file the library names.
 * @covers packages/dodo-core/src/deleteBook.ts packages/dodo-core/src/leftovers.ts
 */
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { expect, test } from "bun:test";
import { dodoLibraryMigrationStatements } from "@space/dodo-library-db-definition";
import { deleteBookOps, deleteBookRowsSql, deleteChoicesOf, deletedBookKeys } from "../src/deleteBook";
import { dodoKeysInUse } from "../src/leftovers";

/** An ebook with its joined audiobook, and another book with the same cover as the ebook. */
const library = () => {
  const db = new Database(":memory:");
  for (const statement of dodoLibraryMigrationStatements(0)) db.run(statement);
  const book = db.prepare(
    "INSERT INTO books (id, kind, title, sort_title, authors, sort_author, cover_object_key, cover_thumb_object_key, created_at, joined_to) VALUES (?, 'book', ?, ?, '[]', '', ?, ?, 1, ?)"
  );
  book.run("read", "Emma", "Emma", "shared-cover", "read-thumb", null);
  book.run("heard", "Emma", "Emma", "heard-cover", null, "read");
  book.run("other", "Persuasion", "Persuasion", "shared-cover", null, null);
  const file = db.prepare("INSERT INTO book_files (id, book_id, format, name, size_bytes, sha256, created_at) VALUES (?, ?, 'epub', 'b', 1, ?, 1)");
  const chunk = db.prepare("INSERT INTO book_file_chunks (book_file_id, idx, object_key, plain_offset, plain_size) VALUES (?, ?, ?, 0, 1)");
  for (const id of ["read", "heard", "other"]) {
    file.run(`f-${id}`, id, id);
    chunk.run(`f-${id}`, 0, `${id}-0`);
    chunk.run(`f-${id}`, 1, `${id}-1`);
  }
  return async <T>(sql: string, params: unknown[] = []) => db.query(sql).all(...(params as SQLQueryBindings[])) as T[];
};

const opsFor = async (ids: string[]) => {
  const { sql, params } = deleteBookRowsSql(ids);
  return deleteBookOps(await library()<{ id: string; joined_to: string | null }>(sql, params), ids);
};

test("DODO-CORE-DELETE-BOOK-001 frees a version's pieces and covers, never one another book shows", async () => {
  const query = library();
  expect((await deletedBookKeys(query, ["read"])).sort()).toEqual(["read-0", "read-1", "read-thumb"]);
  expect((await deletedBookKeys(query, ["read", "heard"])).sort()).toEqual(["heard-0", "heard-1", "heard-cover", "read-0", "read-1", "read-thumb"]);
  expect((await deletedBookKeys(query, ["read", "other"])).sort()).toEqual(["other-0", "other-1", "read-0", "read-1", "read-thumb", "shared-cover"]);
});

test("DODO-CORE-DELETE-BOOK-001 one version goes and the other stays; both go in one change", async () => {
  expect(await opsFor(["read"])).toEqual([
    { type: "book.separate", payload: { id: "heard" } },
    { type: "book.delete", payload: { id: "read" } },
  ]);
  expect(await opsFor(["heard"])).toEqual([{ type: "book.delete", payload: { id: "heard" } }]);
  expect(await opsFor(["read", "heard"])).toEqual([{ type: "book.delete", payload: { id: "read" } }]);
  expect(await opsFor(["gone"])).toEqual([]);
});

test("DODO-CORE-DELETE-BOOK-001 offers the book, or each version of a joined one and both", () => {
  const offered = (id: string, recordingId: string | null) => deleteChoicesOf({ id, recordingId }).map(({ versions }) => versions);
  expect(offered("read", null)).toEqual([["read"]]);
  expect(offered("heard", "heard")).toEqual([["heard"]]);
  expect(offered("read", "heard")).toEqual([["read"], ["heard"], ["read", "heard"]]);
});

test("DODO-CORE-DELETE-BOOK-001 the clean-up spares every piece and cover the library names", async () => {
  expect([...(await dodoKeysInUse(library()))].sort()).toEqual(["heard-0", "heard-1", "heard-cover", "other-0", "other-1", "read-0", "read-1", "read-thumb", "shared-cover"]);
});
