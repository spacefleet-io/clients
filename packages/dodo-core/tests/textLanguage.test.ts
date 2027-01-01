/**
 * @test-id DODO-CORE-LANGUAGE-001
 * @level unit
 * @req DODO-FMT-14[dodo]
 * @why Many files name the wrong language: a voice then reads English with French sounds, and the book hides under the
 *   wrong filter. Judging it from the words must not spoil a right one that the detector cannot tell from its neighbour.
 * @covers packages/dodo-core/src/textLanguage.ts
 */
import { describe, expect, test } from "bun:test";
import { sampleOf, writtenLanguage } from "../src/textLanguage";
import { passageIn } from "../testing/texts";

type Language = Parameters<typeof passageIn>[0];
const passages = (...languages: Language[]) => languages.map((language, number) => passageIn(language, number));

describe("the language a book is written in", () => {
  test("is the one of its words when the file names another, in any script", async () => {
    expect(await writtenLanguage("fr-FR", passages("en", "en", "en"))).toBe("en");
    expect(await writtenLanguage("en", passages("fr", "fr", "fr", "en"))).toBe("fr");
    expect(await writtenLanguage("ru", passages("en", "en", "en"))).toBe("en");
    expect(await writtenLanguage("zh", passages("en", "en", "en"))).toBe("en");
    expect(await writtenLanguage("en", passages("ru", "ru", "ru"))).toBe("ru");
  });

  test("is found when the file names none, or something that is no language", async () => {
    for (const declared of [null, "UND", "\u00d8z"]) expect(await writtenLanguage(declared, passages("de", "de", "de"))).toBe("de");
  });

  test("stays as the file writes it when its words agree", async () => {
    expect(await writtenLanguage("en-GB", passages("en", "en", "en"))).toBe("en-GB");
    expect(await writtenLanguage("pt-BR", passages("pt", "pt", "pt"))).toBe("pt-BR");
  });

  test("stays the one named between close languages, and for one the detector does not know", async () => {
    const named: Array<[string, Language]> = [["ca", "es"], ["es", "ca"], ["gl", "pt"], ["da", "no"], ["nb", "da"], ["la", "la"]];
    for (const [declared, written] of named) expect(await writtenLanguage(declared, passages(written, written, written))).toBe(declared);
  });

  test("stays the one named in a bilingual book, or one with hardly any prose", async () => {
    expect(await writtenLanguage("de", passages("en", "fr", "en", "fr"))).toBe("de");
    expect(await writtenLanguage(null, passages("en", "fr", "en", "fr"))).toBeNull();
    expect(await writtenLanguage("de", passages("en", "en"))).toBe("de");
    expect(await writtenLanguage("de", ["Chapter One", "Chapter Two", "Chapter Three", "The End"])).toBe("de");
    // The same page again and again is one page.
    expect(await writtenLanguage("de", Array.from({ length: 6 }, () => passageIn("en", 1)))).toBe("de");
  });
});

test("a sample of a page holds its words, not half a tag nor its style", () => {
  const html = `<html><body>${`<p class="wide">Some words.</p>`.repeat(2_000)}</body></html>`;
  const sample = sampleOf(html.length, 0.5, (from, to) => html.slice(from, to));
  expect(sample.replace(/Some words\./g, "").trim()).toBe("");
  expect(sample.length).toBeGreaterThan(1_000);
});
