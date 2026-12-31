/**
 * @test-id DODO-CORE-OFFLINE-LIST-001
 * @level unit
 * @req DODO-OFFL-05[dodo]
 * @why Every book kept on the device is listed once with its size, a series holds its kept volumes in order, the total
 *   is what all of them take, and removing a series removes only the volumes that are here.
 * @covers packages/dodo-core/src/offlineList.ts
 */
import { expect, test } from "bun:test";
import { booksOfRow, groupKeptBooks } from "../src/offlineList";
import type { ShelfBook } from "../src/shelf";

const EMMA = { id: "se-emma", title: "Emma", sortTitle: "Emma" };
const book = (title: string, more: Partial<ShelfBook> = {}): ShelfBook => ({
  id: title,
  title,
  kind: "book",
  sortTitle: title,
  authors: ["Jules Verne"],
  sortAuthor: "Verne, Jules",
  series: null,
  seriesPosition: null,
  language: "en",
  publisher: null,
  publishedYear: null,
  coverKey: null,
  thumbKey: null,
  format: "epub",
  recordingId: null,
  apartFrom: [],
  twinFormat: null,
  createdAt: 1,
  ...more,
});
const kept = (bookId: string, bytes: number, saved = false) => ({ bookId, bytes, saved });

test("lists what is kept, opened or saved, a series over its kept volumes, with sizes and the total", () => {
  const books = [
    book("Zoo", { coverKey: "zoo-big", thumbKey: "zoo-small" }),
    book("Vol 10", { series: EMMA, seriesPosition: 10, coverKey: "v10" }),
    book("Vol 2", { series: EMMA, seriesPosition: 2 }),
    book("Vol 3", { series: EMMA, seriesPosition: 3 }),
    book("The Ark", { sortTitle: "Ark, The", authors: ["A", "B"] }),
    book("Not here"),
  ];
  const list = groupKeptBooks(
    books,
    [kept("Zoo", 1), kept("Vol 10", 20, true), kept("Vol 2", 300), kept("The Ark", 4000, true), kept("gone", 50_000)],
    "en",
  );
  expect(list.rows.map(({ title, subtitle, bytes, imagePath, children }) => [title, subtitle, bytes, imagePath, children.map((child) => [child.title, child.subtitle, child.bytes])])).toEqual([
    ["The Ark", "A, B", 4000, null, []],
    ["Emma", null, 320, "v10", [["Vol 2", null, 300], ["Vol 10", null, 20]]],
    ["Zoo", "Jules Verne", 1, "zoo-small", []],
    [null, null, 50_000, null, []],
  ]);
  expect(list.totalBytes).toBe(54_321);
  expect(list.rows.map((row) => booksOfRow(row, books))).toEqual([["The Ark"], ["Vol 2", "Vol 10"], ["Zoo"], ["gone"]]);
});

test("an ebook and its audiobook are one row, with what both take, and are removed together", () => {
  const books = [book("Emma", { recordingId: "emma-read" }), book("Vol 1", { series: EMMA, recordingId: "vol-read" })];
  const { rows, totalBytes } = groupKeptBooks(books, [kept("Emma", 1), kept("emma-read", 20), kept("vol-read", 300)], "en");
  expect(rows.map(({ id, bytes }) => [id, bytes])).toEqual([["Emma", 21], ["se-emma", 300]]);
  expect(totalBytes).toBe(321);
  expect(rows.flatMap((row) => booksOfRow(row, books))).toEqual(["Emma", "emma-read", "Vol 1", "vol-read"]);
});

test("nothing kept is an empty list", () => {
  expect(groupKeptBooks([book("Zoo")], [], "en")).toEqual({ rows: [], totalBytes: 0 });
});
