/**
 * @test-id DODO-CORE-DESCRIPTION-001
 * @level unit
 * @req DODO-LIB-03[dodo]
 * @why Shops and programs leave Markdown signs and garbled letters in what a file says of its book, and the page showed
 *   them as they are. Cleaning must not touch a sign or a letter the writer meant.
 * @covers packages/dodo-core/src/descriptionText.ts, packages/dodo-core/src/bookInfo.ts
 */
import { describe, expect, test } from "bun:test";
import { descriptionOf } from "../src/bookInfo";
import { withoutGarbledLetters, withoutMarkdown } from "../src/descriptionText";

/** `text` as a program that reads its UTF-8 as Windows letters writes it. */
const garbled = (text: string) => new TextDecoder("windows-1252").decode(new TextEncoder().encode(text));

describe("the Markdown of a description", () => {
  test("goes, and its words stay", () => {
    const cleaned: Array<[string, string]> = [
      ["**A #1 bestseller** and *a film*", "A #1 bestseller and a film"],
      ["***Both*** and __strong__ and _soft_", "Both and strong and soft"],
      ["**Praise:**\n\n\"Great.\" **\u2014 *The Times***", "Praise:\n\n\"Great.\" \u2014 The Times"],
      ["*a title over\ntwo lines* follows", "a title over\ntwo lines follows"],
      ["A half pair.** And more", "A half pair. And more"],
      ["* one\n* two", "\u2022 one\n\u2022 two"],
      ["5 \\* hotel", "5 * hotel"],
    ];
    for (const [text, words] of cleaned) expect(withoutMarkdown(text)).toBe(words);
  });

  test("is not every star and underscore", () => {
    for (const text of ["snake_case_name", "H*ck", "What the f*** is this", "[Royal Assassin*]", "2 * 3 * 4", "no signs\n\nat all"]) expect(withoutMarkdown(text)).toBe(text);
  });
});

describe("the garbled letters of a description", () => {
  test("are read again as what they were", () => {
    for (const text of ["C\u2019est un \u00c9v\u00e9nement \u00e0 no\u00ebl", "It\u2019s \u201cgood\u201d", "\u65e5\u672c\u8a9e"]) {
      expect(garbled(text)).not.toBe(text);
      expect(withoutGarbledLetters(garbled(text))).toBe(text);
    }
  });

  test("stay when they may be meant, or when a part of them is lost", () => {
    for (const text of ["SUA IRM\u00c3\u00a0E ELA", "Une ann\u00c3e \u00e0 l'\u00c3cole", "d\u00e9j\u00e0 vu, na\u00efve, \u00c9mile"]) expect(withoutGarbledLetters(text)).toBe(text);
  });
});

test("a file's description is cleaned of both, and one of signs alone is none", () => {
  expect(descriptionOf(`<p>**${garbled("C\u2019est l\u2019\u00e9t\u00e9")}**</p>`)).toBe("C\u2019est l\u2019\u00e9t\u00e9");
  expect(descriptionOf("<p>**</p>")).toBeNull();
});
