/**
 * @req INGS-EDIT-08
 *
 * The import guesses a dropped file's edition from its name and length: a cut the title lacks, or a length far from
 * every edition, is a new edition; a known cut, or a length within a minute, joins that edition; anything in between
 * asks with nothing preselected, suggesting a new edition when the lengths compare.
 */
import { describe, expect, it } from "vitest";
import { guessEdition, readCutName } from "../src/renderer/src/components/fileIngestionEditionGuess";

const theatrical = { id: "ed-th", name: "", durationSeconds: 7_020 };
const extended = { id: "ed-ext", name: "Extended", durationSeconds: 10_680 };

describe("readCutName (INGS-EDIT-08 cut words)", () => {
  it.each([
    ["The.Lord.of.the.Rings.2001.EXTENDED.2160p.mkv", "Extended"],
    ["Blade_Runner_1982_The_Final_Cut_1080p.mkv", "Final Cut"],
    ["Kingdom-of-Heaven-Directors-Cut-1080p.mkv", "Director's Cut"],
    ["Apocalypse Now Director's Cut (1979).mkv", "Director's Cut"],
    ["Alien.1979.Theatrical.1080p.mkv", "Theatrical"],
    ["Movie.2004.UNRATED.720p.mkv", "Unrated"],
    ["Movie.Uncut.mkv", "Uncut"],
    ["Movie.Special.Edition.1080p.mkv", "Special Edition"],
    ["Batman v Superman Ultimate Edition.mkv", "Ultimate"],
  ])("%s names %s", (fileName, cut) => {
    expect(readCutName(fileName)).toBe(cut);
  });

  it("finds no cut in a plain name, nor inside another word", () => {
    expect(readCutName("Inception (2010) 1080p.mkv")).toBeNull();
    expect(readCutName("Extendedly.Ultimately.Uncutting.mkv")).toBeNull();
    expect(readCutName("/media/Extended/Inception.2010.mkv")).toBeNull();
  });
});

describe("guessEdition (INGS-EDIT-08)", () => {
  const editions = [theatrical, extended];

  it("joins the edition whose length is within 60 seconds when the name names no cut", () => {
    expect(guessEdition({ fileName: "Movie.720p.mkv", durationSeconds: 7_075, editions })).toEqual({
      kind: "existing",
      editionId: "ed-th",
    });
  });

  it("joins the edition the name names, whatever the length", () => {
    expect(guessEdition({ fileName: "Movie.EXTENDED.4K.mkv", durationSeconds: 9_000, editions })).toEqual({
      kind: "existing",
      editionId: "ed-ext",
    });
  });

  it("makes a new edition named after a cut the title lacks", () => {
    expect(guessEdition({ fileName: "Movie.Directors.Cut.mkv", durationSeconds: 7_030, editions })).toEqual({
      kind: "new",
      name: "Director's Cut",
    });
  });

  it("makes a new edition with a generic name when only the length differs by more than 15 minutes", () => {
    expect(guessEdition({ fileName: "Movie.mkv", durationSeconds: 7_020 + 50 * 60, editions: [theatrical] })).toEqual({
      kind: "new",
      name: null,
    });
  });

  it("asks between 60 seconds and 15 minutes, suggesting a new edition and naming the closest one", () => {
    expect(guessEdition({ fileName: "Movie.mkv", durationSeconds: 7_020 + 5 * 60, editions })).toEqual({
      kind: "ask",
      suggestion: "new",
      closestEditionId: "ed-th",
    });
    expect(guessEdition({ fileName: "Movie.mkv", durationSeconds: 10_680 - 10 * 60, editions })).toEqual({
      kind: "ask",
      suggestion: "new",
      closestEditionId: "ed-ext",
    });
  });

  it("the limits: 60 s still matches, 15 min still asks", () => {
    expect(guessEdition({ fileName: "M.mkv", durationSeconds: 7_080, editions: [theatrical] }).kind).toBe("existing");
    expect(guessEdition({ fileName: "M.mkv", durationSeconds: 7_081, editions: [theatrical] }).kind).toBe("ask");
    expect(guessEdition({ fileName: "M.mkv", durationSeconds: 7_920, editions: [theatrical] }).kind).toBe("ask");
    expect(guessEdition({ fileName: "M.mkv", durationSeconds: 7_921, editions: [theatrical] }).kind).toBe("new");
  });

  it("asks with no suggestion when a length is unknown", () => {
    expect(guessEdition({ fileName: "Movie.mkv", durationSeconds: null, editions })).toEqual({
      kind: "ask",
      suggestion: null,
      closestEditionId: null,
    });
    expect(
      guessEdition({ fileName: "Movie.mkv", durationSeconds: 7_020, editions: [{ ...theatrical, durationSeconds: null }] })
    ).toEqual({ kind: "ask", suggestion: null, closestEditionId: null });
  });

  it("a title with no edition yet takes the file into its first edition, named after the cut when there is one", () => {
    expect(guessEdition({ fileName: "Movie.mkv", durationSeconds: 7_020, editions: [] })).toEqual({ kind: "first", name: "" });
    expect(guessEdition({ fileName: "Movie.Extended.mkv", durationSeconds: 7_020, editions: [] })).toEqual({
      kind: "first",
      name: "Extended",
    });
  });
});
