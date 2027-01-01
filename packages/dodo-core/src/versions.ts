/**
 * Finds the text and the audiobook of one same book (DODO-SYNC-01). Every imported file is a book row of its own; when a
 * new one clearly is the other version of a book already there, the audiobook's row is joined to the ebook's.
 */
import { SHOWN_KIND_SQL, type DodoLibraryOp } from "@space/dodo-library-db-definition";
import { foldSearchText } from "@space/shared/fuzzySearch";
import { languageCode } from "./bookInfo";
import { hasText } from "./reading";
import type { ShelfBook } from "./shelf";

export type VersionBook = {
  id: string;
  title: string;
  authors: readonly string[];
  language: string | null;
  seriesId: string | null;
  seriesPosition: number | null;
  isRecording: boolean;
};

/** The books that have one version only, one row each, for `versionBookOf`. Pictures the user moved to Books are no text of an audiobook. */
export const VERSION_CANDIDATES_SQL = `SELECT b.id, b.title, b.authors, b.language, b.series_id, b.series_position,
  EXISTS (SELECT 1 FROM book_files f JOIN audiobooks a ON a.book_file_id = f.id WHERE f.book_id = b.id) AS is_recording
  FROM books b WHERE ${SHOWN_KIND_SQL} = 'book' AND b.joined_to IS NULL AND NOT EXISTS (SELECT 1 FROM books j WHERE j.joined_to = b.id)
    AND NOT EXISTS (SELECT 1 FROM book_files f WHERE f.book_id = b.id AND f.format IN ('cbz', 'cbr'))`;
export type VersionCandidateRow = {
  id: string;
  title: string;
  authors: string;
  language: string | null;
  series_id: string | null;
  series_position: number | null;
  is_recording: 0 | 1;
};
export const versionBookOf = (row: VersionCandidateRow): VersionBook => ({
  id: row.id,
  title: row.title,
  authors: JSON.parse(row.authors) as string[],
  language: row.language,
  seriesId: row.series_id,
  seriesPosition: row.series_position,
  isRecording: row.is_recording === 1,
});

/** Lower case, without accents or punctuation. Other marks stay: they are vowels in many scripts. */
const wordsOf = (text: string): string[] =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean);

/** What a shop adds to an audiobook's title without making it another book. */
const HARMLESS = /[([]\s*(?:unabridged|ungek(?:ü|ue)rzt(?:e lesung)?|(?:texte |version )?int[ée]grale?|(?:versi[óo]n )?[íi]ntegra|onverkort|audio(?: ?book)?|h(?:ö|oe)rbuch|luisterboek|livre audio|audiolibro)(?: (?:edition|version|audiobook))?\s*[)\]]/giu;
const BRACKETS = /[([][^)\]]*[)\]]/g;
const SUBTITLE = /\s*(?:[:;]|\s[-–—]\s).*$/su;

const titleOf = (written: string) => {
  const title = written.normalize("NFC").replace(HARMLESS, " ");
  const plain = title.replace(BRACKETS, " ");
  return {
    full: wordsOf(title).join(" "),
    withoutBrackets: wordsOf(plain).join(" "),
    main: wordsOf(plain.replace(SUBTITLE, "")).join(" "),
    numbers: (title.match(/\d+/g) ?? []) as string[],
  };
};
type Title = ReturnType<typeof titleOf>;

/** Each names a number the other does not: two volumes, two years, not two versions. */
const numbersDiffer = (a: Title, b: Title) => a.numbers.some((one) => !b.numbers.includes(one)) && b.numbers.some((one) => !a.numbers.includes(one));

const namePartsOf = (name: string): string[] =>
  // "JK Rowling" writes two initials as one word; a name all in capitals says nothing of that.
  wordsOf(name === name.toUpperCase() ? name : name.replace(/(?<![\p{L}\p{N}])\p{Lu}{2,3}(?![\p{L}\p{N}])/gu, (initials) => [...initials].join(" ")));

/** "Verne, Jules", "Jules Verne" and "J. Verne" are one person; at least one whole word must be the same. */
const isSamePerson = (a: readonly string[], b: readonly string[]): boolean => {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const left = [...long];
  const take = (matches: (word: string) => boolean) => {
    const index = left.findIndex(matches);
    if (index >= 0) left.splice(index, 1);
    return index >= 0;
  };
  const rest = short.filter((word) => !take((other) => other === word));
  return (
    short.some((word) => word.length > 1 && !rest.includes(word)) &&
    rest.every((word) => take((other) => (word.length === 1 || other.length === 1) && word[0] === other[0]))
  );
};

/** Programs write "Unknown" where a file names nobody. */
const knownAuthors = (authors: readonly string[]) => authors.map(namePartsOf).filter((parts) => parts.length > 0 && parts[0] !== "unknown");

/** A book as it is compared: its words are cut once, however many books it meets. */
const readyToCompare = (book: VersionBook) => ({ book, title: titleOf(book.title), authors: knownAuthors(book.authors), language: book.language && languageCode(book.language) });
type Compared = ReturnType<typeof readyToCompare>;

/** `same`: surely one book. `unsure`: only the user can tell. Null: two books. */
const compare = (a: Compared, b: Compared): "same" | "unsure" | null => {
  if (!a.title.full || !b.title.full) return null;
  if (a.language && b.language && a.language !== b.language) return null;
  const sharedAuthor = a.authors.some((one) => b.authors.some((other) => isSamePerson(one, other)));
  if (!sharedAuthor && a.authors.length > 0 && b.authors.length > 0) return null;
  const [one, two] = [a.book, b.book];
  const otherVolume = one.seriesPosition !== null && two.seriesPosition !== null && one.seriesPosition !== two.seriesPosition;
  if (otherVolume && one.seriesId === two.seriesId) return null;
  if (a.title.full === b.title.full) return sharedAuthor && !otherVolume ? "same" : "unsure";
  if (!sharedAuthor || !a.title.main || !b.title.main || numbersDiffer(a.title, b.title)) return null;
  const alike = a.title.withoutBrackets === b.title.withoutBrackets || a.title.main === b.title.withoutBrackets || b.title.main === a.title.withoutBrackets;
  return alike ? "unsure" : null;
};

export type VersionMatcher = {
  /** A book that is new in the library: the op that joins it to its other version, or null when that is not certain. */
  add: (book: VersionBook) => Extract<DodoLibraryOp, { type: "book.join" }> | null;
};

/** `books` are those with one version only; a book added earlier in the same import counts too. */
export const createVersionMatcher = (books: readonly VersionBook[]): VersionMatcher => {
  let alone = books.map(readyToCompare);
  return {
    add: (book) => {
      const added = readyToCompare(book);
      const same = alone.filter((other) => other.book.isRecording !== book.isRecording && compare(added, other) === "same");
      if (same.length !== 1) {
        alone.push(added);
        return null;
      }
      const other = same[0]!;
      alone = alone.filter((one) => one !== other);
      const [recording, ebook] = book.isRecording ? [book, other.book] : [other.book, book];
      return { type: "book.join", payload: { id: recording.id, to: ebook.id } };
    },
  };
};

/** What the user says of two versions: they are one book, they are one no longer, or they never were. */
export type VersionOp = Extract<DodoLibraryOp, { type: "book.join" | "book.separate" | "book.keep_apart" }>;
export type VersionPair = { ebook: ShelfBook; recording: ShelfBook };
/** What the user changes of a book in place: its versions, or its type. */
export type BookChange = VersionOp | Extract<DodoLibraryOp, { type: "book.move" }>;

/** Which version a book standing alone is; null when it is joined already, has no text and no recording, or is a comic. */
const versionAlone = (book: ShelfBook): keyof VersionPair | null => {
  if (book.kind !== "book") return null;
  if (book.format !== null) return book.recordingId === null && hasText(book.format) ? "ebook" : null;
  return book.recordingId === book.id ? "recording" : null;
};
const comparedShelfBook = (book: ShelfBook): Compared =>
  readyToCompare({ ...book, seriesId: book.series?.id ?? null, isRecording: book.format === null });

/** The ebooks and audiobooks that may be one book and are not joined, for the user to say (DODO-SYNC-01). A pair the user kept apart is not in it. */
export const versionQuestions = (books: readonly ShelfBook[]): VersionPair[] => {
  const recordings = books.filter((book) => versionAlone(book) === "recording");
  if (recordings.length === 0) return [];
  // Two versions share at least one writing of their title: only those are compared, not every ebook with every audiobook.
  const writings = ({ title }: Compared) => new Set([title.full, title.withoutBrackets, title.main].filter(Boolean));
  const ebooks = new Map<string, { book: ShelfBook; compared: Compared }[]>();
  for (const book of books) {
    if (versionAlone(book) !== "ebook") continue;
    const compared = comparedShelfBook(book);
    for (const title of writings(compared)) ebooks.set(title, [...(ebooks.get(title) ?? []), { book, compared }]);
  }
  return recordings.flatMap((recording) => {
    const compared = comparedShelfBook(recording);
    const close = new Set([...writings(compared)].flatMap((title) => ebooks.get(title) ?? []));
    return [...close].filter((ebook) => !recording.apartFrom.includes(ebook.book.id) && compare(compared, ebook.compared) !== null).map((ebook) => ({ ebook: ebook.book, recording }));
  });
};

/** The books `book` can be joined to by hand: every one standing alone that is its other version, the likely ones first. Empty when it cannot be joined. */
export const versionChoices = (book: ShelfBook, books: readonly ShelfBook[], language: string): ShelfBook[] => {
  const kind = versionAlone(book);
  if (kind === null) return [];
  const compared = comparedShelfBook(book);
  const distance = (other: Compared) => {
    if (compare(compared, other) !== null) return 0;
    return compared.authors.some((one) => other.authors.some((two) => isSamePerson(one, two))) ? 1 : 2;
  };
  const order = new Intl.Collator(language, { sensitivity: "base", numeric: true });
  return books
    .filter((other) => versionAlone(other) === (kind === "ebook" ? "recording" : "ebook"))
    .map((other) => ({ other, distance: distance(comparedShelfBook(other)) }))
    .sort((a, b) => a.distance - b.distance || order.compare(a.other.sortTitle, b.other.sortTitle))
    .map(({ other }) => other);
};

/** Rows a picker shows at most: a library holds thousands of books, the likely ones come first, and the search finds the others. */
const CHOICES_SHOWN = 50;
/** The `versionChoices` whose title or author holds what the user typed. */
export const searchVersionChoices = (choices: readonly ShelfBook[], query: string): ShelfBook[] => {
  const typed = foldSearchText(query.trim());
  const found = typed ? choices.filter(({ title, authors }) => foldSearchText([title, ...authors].join(" ")).includes(typed)) : choices;
  return found.slice(0, CHOICES_SHOWN);
};

/** The op that joins, or keeps apart, `book` and `other`, whichever of them is the audiobook. */
export const versionPairOp = (type: "book.join" | "book.keep_apart", { ebook, recording }: VersionPair): VersionOp => ({ type, payload: { id: recording.id, to: ebook.id } });
/** `book` and one of its `versionChoices`, each in its place. */
export const versionPairOf = (book: ShelfBook, other: ShelfBook): VersionPair => (book.format === null ? { recording: book, ebook: other } : { ebook: book, recording: other });

/** The ops that add a new book, and the one that joins it to its other version. */
export const withVersionJoin = (ops: DodoLibraryOp[], matcher: VersionMatcher): DodoLibraryOp[] => {
  const book = ops.find((op) => op.type === "book.upsert")?.payload;
  const file = ops.find((op) => op.type === "book_file.upsert")?.payload;
  if (book?.kind !== "book" || !file) return ops;
  const join = matcher.add({ ...book, isRecording: file.audio !== null });
  return join ? [...ops, join] : ops;
};
