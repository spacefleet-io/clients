/**
 * @test-id DODO-CORE-PDF-001
 * @level unit
 * @req DODO-FMT-06[dodo]
 * @why Most PDFs carry a title and an author nobody checked: a file name, a program's words, several people in one
 *   line. Taken as they are, they would fill the library with books called "Microsoft Word - thesis.doc".
 * @covers packages/dodo-core/src/pdf.ts
 */
import { expect, test } from "bun:test";
import { withMissingFrom } from "../src/bookInfo";
import { isAdobeLocked, isPdf, pdfBookInfo } from "../src/pdf";

const ascii = (text: string) => new TextEncoder().encode(text);
const info = (titles: string[], authors: string[] = [], language: string | null = null) => pdfBookInfo({ titles, authors, language });

test("takes the first title that is one", () => {
  expect(info(["  Calculus\n Made\u0000 Easy "]).title).toBe("Calculus Made Easy");
  expect(info(["Untitled", "Emma"]).title).toBe("Emma");
  for (const title of ["", "Microsoft Word - thesis.doc", "book_final.indd", "main.dvi", "Document1", "untitled", "AAL2E_03.book", "http://books.example/blogs/ALGER"]) expect(info([title]).title).toBeNull();
  expect(info(["What is a PDF?"]).title).toBe("What is a PDF?");
});

test("tells several authors from one written last name first", () => {
  expect(info([], ["Verne, Jules"])).toMatchObject({ authors: ["Verne, Jules"], sortAuthor: "Verne, Jules" });
  expect(info([], ["Jules Verne, Mary Shelley"]).authors).toEqual(["Jules Verne", "Mary Shelley"]);
  expect(info([], ["Terry Pratchett and Neil Gaiman"])).toMatchObject({ authors: ["Terry Pratchett", "Neil Gaiman"], sortAuthor: "Pratchett, Terry" });
  expect(info([], ["Verne, Jules; Shelley, Mary", "Verne, Jules"]).authors).toEqual(["Verne, Jules", "Shelley, Mary"]);
  expect(info([], ["José Ortega y Gasset"]).authors).toEqual(["José Ortega y Gasset"]);
  expect(info([], ["Administrator", " ; "])).toMatchObject({ authors: [], sortAuthor: "" });
});

test("takes neither a web address nor the program that made the file for an author", () => {
  expect(info([], ["https://books.example/blogs/ALGER", "Jules Verne"]).authors).toEqual(["Jules Verne"]);
  expect(pdfBookInfo({ titles: [], authors: ["Zamzar", "Jules Verne"], programs: ["Zamzar"], language: null }).authors).toEqual(["Jules Verne"]);
});

test("keeps a language only when it is a language code", () => {
  expect(info([], [], "en-GB").language).toBe("en-GB");
  for (const damaged of ["English (UK)", "sF", "und"]) expect(info([], [], damaged).language).toBeNull();
  // An EPUB keeps what it says; Calibre's file fills in for a code that names none.
  expect(withMissingFrom({ ...info([]), language: "UND" }, info([], [], "fr")).language).toBe("fr");
});

test("knows a PDF by its content, even when it begins late", () => {
  expect(isPdf(ascii("%PDF-1.7\n"))).toBe(true);
  expect(isPdf(ascii(`%%P%PD${" ".repeat(900)}%PDF-1.4`))).toBe(true);
  expect(isPdf(ascii(`${" ".repeat(2000)}%PDF-1.4`))).toBe(false);
  expect(isPdf(ascii("PK\u0003\u0004"))).toBe(false);
});

test("finds Adobe's lock wherever it stands in the file", async () => {
  const lockedAt = (at: number, name = "/EBX_HANDLER") => {
    const bytes = new Uint8Array(3 * 1024 * 1024);
    bytes.set(ascii(name), at);
    return isAdobeLocked({ size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) });
  };
  expect(await lockedAt(10)).toBe(true);
  // Cut in two where the search reads the file part by part.
  expect(await lockedAt(1024 * 1024 - 6)).toBe(true);
  expect(await lockedAt(3 * 1024 * 1024 - 12)).toBe(true);
  expect(await lockedAt(10, "/Standard")).toBe(false);
});
