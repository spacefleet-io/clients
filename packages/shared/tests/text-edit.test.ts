/**
 * @req LIB-LANG-04
 * @bugfix edited-description-never-shown
 */
import { describe, expect, it } from "vitest";
import { parseTextEdit, textEditChange, type TitleTexts } from "../src/textEdit";

const AT = "2026-12-29T10:00:00.000Z";
const shown: TitleTexts = {
  overview: "Catalogue text",
  episodes: [
    { seasonNumber: 1, episodeNumber: 1, name: "Pilot", overview: "First" },
    { seasonNumber: 1, episodeNumber: 2, name: "Second", overview: "Then" },
  ],
};

describe("textEditChange", () => {
  it("records only what the user changed, over the earlier edit", () => {
    const first = textEditChange(shown, { ...shown, overview: " Mine " }, AT, null);
    const second = textEditChange(
      { ...shown, overview: "Mine" },
      { overview: "Mine", episodes: [{ ...shown.episodes[0]!, name: "Start" }, { ...shown.episodes[1]!, overview: "" }] },
      AT,
      parseTextEdit(first.record)
    );
    console.log("[text-edit]", JSON.stringify({ first, second }));
    expect(second.overview).toBeUndefined();
    expect(parseTextEdit(second.record)).toEqual({
      overview: "Mine",
      episodes: { "1:1": { name: "Start" }, "1:2": { overview: "" } },
    });
  });

  it("stores nothing when no text changed, a blank episode name included", () => {
    const blankName = { ...shown, episodes: [{ ...shown.episodes[0]!, name: "  " }, shown.episodes[1]!] };
    expect(textEditChange(shown, blankName, AT, null).record).toBeNull();
  });

  it("keeps a cleared description as an edit", () => {
    expect(parseTextEdit(textEditChange(shown, { ...shown, overview: "" }, AT, null).record)?.overview).toBe("");
  });
});

describe("parseTextEdit", () => {
  it.each([null, "", "{broken", "[]", '{"v":2,"overview":"x"}', '{"v":1,"episodes":{"1:1":{"name":""}}}'])("reads %s as no edit", (value) => {
    expect(parseTextEdit(value)).toBeNull();
  });
});
