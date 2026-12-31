/**
 * @test-id DODO-CORE-VERSIONS-001
 * @level unit
 * @req DODO-SYNC-01[dodo]
 * @req DODO-SYNC-06[dodo]
 * @why A wrong join hides a book behind another one, so only a certain match joins by itself; the ways files write one
 *   same title, author and language must still be seen as the same.
 * @covers packages/dodo-core/src/versions.ts
 */
import { expect, test } from "bun:test";
import type { ShelfBook } from "../src/shelf";
import { createVersionMatcher, searchVersionChoices, type VersionBook, versionChoices, versionQuestions } from "../src/versions";

const book = (id: string, title: string, authors: string[], more: Partial<VersionBook> = {}): VersionBook => ({
  id,
  title,
  authors,
  language: null,
  seriesId: null,
  seriesPosition: null,
  isRecording: false,
  ...more,
});
const joins = (ebook: Partial<VersionBook>, recording: Partial<VersionBook>) =>
  createVersionMatcher([book("text", "The Time Machine", ["H. G. Wells"], ebook)]).add(book("sound", "The Time Machine", ["H. G. Wells"], { ...recording, isRecording: true })) !== null;

test("the recording is joined to the ebook, whichever came first", () => {
  const ebook = book("text", "Dune", ["Frank Herbert"]);
  const recording = book("sound", "Dune", ["Frank Herbert"], { isRecording: true });
  const join = { type: "book.join" as const, payload: { id: "sound", to: "text" } };
  expect(createVersionMatcher([ebook]).add(recording)).toEqual(join);
  expect(createVersionMatcher([recording]).add(ebook)).toEqual(join);
  const batch = createVersionMatcher([]);
  expect([batch.add(recording), batch.add(ebook), batch.add({ ...ebook, id: "again" })]).toEqual([null, join, null]);
});

test("one same book is known in the ways files write it", () => {
  for (const [ebook, recording] of [
    [{}, { title: "THE TIME MACHINE [Unabridged]" }],
    [{ title: "L’Île mystérieuse", authors: ["Verne, Jules"] }, { title: "L'Ile Mysterieuse (Version intégrale)", authors: ["Jules Verne"] }],
    [{ authors: ["Herbert George Wells"] }, { authors: ["Orson Welles", "H.G. Wells"] }],
    [{ authors: ["J. K. Rowling"] }, { authors: ["JK Rowling"] }],
    [{ language: "eng" }, { language: "en-GB" }],
    [{ language: "en" }, {}],
    [{ title: "Тёмная башня", authors: ["Стивен Кинг"] }, { title: "Темная Башня", authors: ["Кинг, Стивен"] }],
    [{ seriesId: "se-1", seriesPosition: 2 }, { seriesId: "se-1" }],
  ] satisfies [Partial<VersionBook>, Partial<VersionBook>][]) {
    expect([ebook, recording, joins(ebook, recording)]).toEqual([ebook, recording, true]);
  }
});

test("anything less than certain is left apart", () => {
  for (const [ebook, recording] of [
    [{}, { title: "The Time Machine (dramatic reading)" }],
    [{}, { title: "The Time Machine: An Invention" }],
    [{}, { title: "The Invisible Man" }],
    [{}, { authors: ["Stephen Baxter"] }],
    [{ authors: ["Michel Verne"] }, { authors: ["Jules Verne"] }],
    [{ authors: ["H. G. Wells"] }, { authors: ["H. G. Holmes"] }],
    [{}, { authors: [] }],
    [{ authors: ["Unknown"] }, { authors: ["Unknown"] }],
    [{ language: "en" }, { language: "fr" }],
    [{ seriesId: "se-1", seriesPosition: 1 }, { seriesId: "se-1", seriesPosition: 2 }],
    [{ title: "???" }, { title: "!!!" }],
    [{ title: "कमल" }, { title: "कमला" }],
  ] satisfies [Partial<VersionBook>, Partial<VersionBook>][]) {
    expect([ebook, recording, joins(ebook, recording)]).toEqual([ebook, recording, false]);
  }
});

test("of two ebooks that both fit, none is taken", () => {
  const matcher = createVersionMatcher([book("one", "Emma", ["Jane Austen"]), book("two", "Emma", ["Jane Austen"])]);
  expect(matcher.add(book("sound", "Emma", ["Jane Austen"], { isRecording: true }))).toBeNull();
});

const onShelf = (id: string, title: string, author: string | null, more: Partial<ShelfBook> = {}): ShelfBook => ({
  id,
  title,
  kind: "book",
  sortTitle: title,
  authors: author === null ? [] : [author],
  sortAuthor: author ?? "",
  series: null,
  seriesPosition: null,
  language: null,
  publisher: null,
  publishedYear: null,
  coverKey: null,
  thumbKey: null,
  twinFormat: null,
  format: "epub",
  recordingId: null,
  apartFrom: [],
  createdAt: 1,
  ...more,
});
const heard = (id: string, title: string, author: string | null, more: Partial<ShelfBook> = {}) => onShelf(id, title, author, { format: null, recordingId: id, ...more });
const asked = (...books: ShelfBook[]) => versionQuestions(books).map(({ recording, ebook }) => `${recording.id}+${ebook.id}`);

test("the user is asked about two books that may be one, and no more once they said no", () => {
  const ebook = onShelf("text", "The Time Machine", "H. G. Wells");
  expect(asked(ebook, heard("sound", "The Time Machine: An Invention", "H. G. Wells"))).toEqual(["sound+text"]);
  expect(asked(ebook, heard("sound", "The Time Machine (dramatic reading)", "Wells, H. G."))).toEqual(["sound+text"]);
  expect(asked(ebook, heard("sound", "The Time Machine", null))).toEqual(["sound+text"]);
  expect(asked(ebook, onShelf("text-2", "The Time Machine", "H. G. Wells"), heard("sound", "The Time Machine", "H. G. Wells"))).toEqual(["sound+text", "sound+text-2"]);
  expect(asked(ebook, heard("sound", "The Time Machine", null, { apartFrom: ["other", "text"] }))).toEqual([]);
});

test("nothing is asked about two other books, or a book that has both versions", () => {
  const ebook = onShelf("text", "The Time Machine", "H. G. Wells");
  expect(asked(ebook, heard("sound", "The Invisible Man", "H. G. Wells"), heard("fr", "The Time Machine", "H. G. Wells", { language: "fr" }))).toEqual(["fr+text"]);
  expect(asked({ ...ebook, language: "en" }, heard("fr", "The Time Machine", "H. G. Wells", { language: "fr" }))).toEqual([]);
  expect(asked({ ...ebook, recordingId: "mine" }, heard("sound", "The Time Machine", null))).toEqual([]);
  expect(asked(ebook, onShelf("text-2", "The Time Machine", null))).toEqual([]);
  expect(asked({ ...ebook, kind: "comic" }, heard("sound", "The Time Machine", "H. G. Wells"))).toEqual([]);
});

test("by hand, a book can be joined to any other version standing alone, the likely ones first", () => {
  const books = [
    onShelf("text", "The Time Machine", "H. G. Wells"),
    onShelf("text-2", "Emma", "Jane Austen"),
    onShelf("both", "Dune", "Frank Herbert", { recordingId: "dune" }),
    heard("emma", "Emma", "Jane Austen"),
    heard("man", "The Invisible Man", "H. G. Wells"),
    heard("sound", "The Time Machine (dramatic reading)", "H. G. Wells", { apartFrom: ["text"] }),
  ];
  const choices = (id: string) => versionChoices(books.find((one) => one.id === id)!, books, "en").map((one) => one.id);
  expect(choices("text")).toEqual(["sound", "man", "emma"]);
  expect(choices("emma")).toEqual(["text-2", "text"]);
  expect(choices("both")).toEqual([]);
  const search = (query: string) => searchVersionChoices([onShelf("a", "Les Misérables", "Victor Hugo"), onShelf("b", "Emma", "Jane Austen")], query).map(({ id }) => id);
  expect([search(""), search(" miserables"), search("austen"), search("dune")]).toEqual([["a", "b"], ["a"], ["b"], []]);
});
