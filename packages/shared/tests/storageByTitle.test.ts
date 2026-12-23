/**
 * @test-id STORAGE-BY-TITLE-001
 * @level unit
 * @req STOR-USE-01[badger-desktop,badger-mobile,badger-tv,parrot,parrot-tv]
 * Why this exists: Settings lists what each title takes. The figures must add up to the app's total: a piece two titles
 * share is counted once, a piece no title uses still shows, and a server that sends no sizes must not read as zero.
 */
import { describe, expect, it } from "vitest";
import { startStorageByTitle } from "../src/storageByTitle";

const sum = (result: ReturnType<ReturnType<typeof startStorageByTitle>["result"]>) =>
  result.titles.reduce((total, title) => total + title.usedBytes, 0) + result.otherBytes;

describe("storage by title", () => {
  it("lists the biggest title first, and the rest adds up to the total", () => {
    const counter = startStorageByTitle([
      { key: "small", countedBytes: 10 },
      { key: "big-1", countedBytes: 300 },
      { key: "big-2", countedBytes: 200 },
      { key: "photo-of-both", countedBytes: 7 },
      { key: "leftover", countedBytes: 40 },
      { key: "exempt", countedBytes: 0 },
    ]);
    counter.addTitle({ id: "a", title: "Meteora", detail: "Linkin Park" }, ["small", "photo-of-both", "not-stored"]);
    counter.addTitle({ id: "b", title: "Hybrid Theory", detail: "" }, ["big-1", "big-2", "big-2", "photo-of-both"]);
    counter.addTitle({ id: "c", title: "Reanimation" }, ["photo-of-both", "exempt"]);
    const result = counter.result();
    console.info("[STORAGE-BY-TITLE-001] result", JSON.stringify(result));
    expect(result).toEqual({
      totalBytes: 557,
      titles: [
        { id: "b", title: "Hybrid Theory", detail: null, usedBytes: 500 },
        { id: "a", title: "Meteora", detail: "Linkin Park", usedBytes: 10 },
      ],
      otherBytes: 47,
    });
    expect(sum(result)).toBe(result.totalBytes);
  });

  it("refuses a server that sends no sizes rather than showing zero", () => {
    expect(() => startStorageByTitle([{ key: "k" }])).toThrow("did not send the sizes");
  });

  it("reads an empty library as everything outside a title", () => {
    expect(startStorageByTitle([{ key: "k", countedBytes: 5 }]).result()).toEqual({ totalBytes: 5, titles: [], otherBytes: 5 });
  });
});
