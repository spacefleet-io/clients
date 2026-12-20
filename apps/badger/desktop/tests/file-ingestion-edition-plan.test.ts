/**
 * @req INGS-EDIT-01
 * @req INGS-EDIT-02
 * @req INGS-EDIT-03
 * @req INGS-EDIT-04
 * @req INGS-EDIT-08
 * @req INGS-QUAL-07
 *
 * What the import does with one film's or episode's dropped files: which edition they join, which ones add silently,
 * which questions stay open (none answered for the user, f1), and the hints each file is sent with.
 */
import { describe, expect, it } from "vitest";
import {
  editionFileHints,
  planEditionSlot,
  type EditionPlanStoredEdition,
} from "../src/renderer/src/components/fileIngestionEditionPlan";

const theatrical: EditionPlanStoredEdition = {
  id: "ed-th",
  name: "",
  durationSeconds: 7_020,
  versions: [
    { id: "fmt-th-1080", quality: "1080p" },
    { id: "fmt-th-480", quality: "480p" },
  ],
};
const extended: EditionPlanStoredEdition = {
  id: "ed-ext",
  name: "Extended",
  durationSeconds: 10_680,
  versions: [{ id: "fmt-ext-1080", quality: "1080p" }],
};

const file = (candidateId: string, quality: string, durationSeconds: number | null, fileName = `Movie.${quality}.mkv`) => ({
  candidateId,
  fileName,
  quality,
  durationSeconds,
});

describe("planEditionSlot (INGS-EDIT-03 silent adds)", () => {
  it("adds a new quality to the edition its length matches, with no question", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "720p", 7_050)], storedEditions: [theatrical, extended] });
    expect(plan.target).toEqual({ kind: "existing", editionId: "ed-th", asked: false });
    expect(plan.files.map((entry) => entry.status)).toEqual([{ kind: "add" }]);
    expect(plan.questions).toEqual([]);
    expect(plan.targetQualities).toEqual(["1080p", "480p"]);
  });

  it("starts a new edition named after its cut, with no question and no stored qualities", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [file("a", "1080p", 7_030, "Movie.Directors.Cut.1080p.mkv")],
      storedEditions: [theatrical],
    });
    expect(plan.target).toEqual({ kind: "new", name: "Director's Cut", durationSeconds: 7_030, asked: false });
    expect(plan.files[0]?.status).toEqual({ kind: "add" });
    expect(plan.questions).toEqual([]);
    expect(plan.targetQualities).toEqual([]);
  });

  it("a title with no edition yet takes everything into its first edition, with no question", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "1080p", 7_000), file("b", "720p", 7_000)], storedEditions: [] });
    expect(plan.target).toEqual({ kind: "first" });
    expect(plan.questions).toEqual([]);
    expect(plan.targetQualities).toEqual([]);
  });

  it("guesses from the highest quality file, and every file of the slot joins that edition", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [file("low", "480p", 9_000, "Movie.480p.mkv"), file("high", "2160p", 10_700, "Movie.2160p.mkv")],
      storedEditions: [theatrical, extended],
    });
    expect(plan.lead?.candidateId).toBe("high");
    expect(plan.target).toEqual({ kind: "existing", editionId: "ed-ext", asked: false });
    expect(plan.files.map((entry) => entry.status)).toEqual([{ kind: "add" }, { kind: "add" }]);
  });
});

describe("planEditionSlot (INGS-EDIT-08 edition question, nothing preselected)", () => {
  const unsure = { slotId: "s", files: [file("a", "720p", 7_020 + 5 * 60)], storedEditions: [theatrical, extended] };

  it("asks which edition, suggesting a new one, and holds back version questions until answered", () => {
    const plan = planEditionSlot(unsure);
    expect(plan.target).toEqual({ kind: "ask", suggestion: "new", closestEditionId: "ed-th" });
    expect(plan.questions).toEqual([{ kind: "edition" }]);
    expect(plan.targetQualities).toEqual([]);
  });

  it("answered with an existing edition: joins it, and a same quality there then asks Keep or Replace", () => {
    const plan = planEditionSlot(
      { ...unsure, files: [file("a", "1080p", 7_020 + 5 * 60)] },
      { edition: "ed-th" }
    );
    expect(plan.target).toEqual({ kind: "existing", editionId: "ed-th", asked: true });
    expect(plan.files[0]?.status).toEqual({ kind: "sameQuality", formatId: "fmt-th-1080", answer: null });
    expect(plan.questions).toEqual([{ kind: "version", quality: "1080p", formatId: "fmt-th-1080" }]);
  });

  it("answered with a new edition: takes the typed name, else none, and the file's length", () => {
    expect(planEditionSlot(unsure, { edition: "new", newEditionName: "  Workprint " }).target).toEqual({
      kind: "new",
      name: "Workprint",
      durationSeconds: 7_320,
      asked: true,
    });
    const unnamed = planEditionSlot(unsure, { edition: "new", newEditionName: "  " });
    expect(unnamed.target).toEqual({ kind: "new", name: null, durationSeconds: 7_320, asked: true });
    expect(unnamed.questions).toEqual([]);
  });

  it("an answer naming an edition that is gone asks again", () => {
    expect(planEditionSlot(unsure, { edition: "ed-gone" }).questions).toEqual([{ kind: "edition" }]);
  });
});

describe("planEditionSlot (INGS-EDIT-04 same quality: Keep mine or Replace, no default)", () => {
  const same = { slotId: "s", files: [file("a", "1080p", 7_010), file("b", "720p", 7_010)], storedEditions: [theatrical] };

  it("asks once per stored quality, and the new quality still adds silently", () => {
    const plan = planEditionSlot(same);
    expect(plan.files.map((entry) => entry.status)).toEqual([
      { kind: "sameQuality", formatId: "fmt-th-1080", answer: null },
      { kind: "add" },
    ]);
    expect(plan.questions).toEqual([{ kind: "version", quality: "1080p", formatId: "fmt-th-1080" }]);
  });

  it("an answer closes the question", () => {
    const plan = planEditionSlot(same, { versions: { "1080p": "replace" } });
    expect(plan.files[0]?.status).toEqual({ kind: "sameQuality", formatId: "fmt-th-1080", answer: "replace" });
    expect(plan.questions).toEqual([]);
  });
});

describe("editionFileHints", () => {
  const ids = { newEditionId: "uuid-1", unnamedName: "Edition (2 h 2 min)" };

  it("sends nothing for a title's first edition", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "1080p", 7_000)], storedEditions: [] });
    const { hints, skipped } = editionFileHints(plan, ids);
    expect(hints.get("a")).toEqual({});
    expect([...skipped]).toEqual([]);
  });

  it("sends the existing edition to every file", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "720p", 7_000), file("b", "2160p", 7_000)], storedEditions: [theatrical] });
    const { hints } = editionFileHints(plan, ids);
    expect(hints.get("a")).toEqual({ editionId: "ed-th" });
    expect(hints.get("b")).toEqual({ editionId: "ed-th" });
  });

  it("sends a new edition with its name, or the length name when it has none", () => {
    const named = planEditionSlot({
      slotId: "s",
      files: [file("a", "1080p", 7_030, "Movie.Extended.mkv")],
      storedEditions: [theatrical],
    });
    expect(editionFileHints(named, ids).hints.get("a")).toEqual({
      editionId: "uuid-1",
      newEdition: { name: "Extended", durationSeconds: 7_030 },
    });
    const unnamed = planEditionSlot({ slotId: "s", files: [file("a", "1080p", 7_320)], storedEditions: [theatrical] }, { edition: "new" });
    expect(editionFileHints(unnamed, ids).hints.get("a")).toEqual({
      editionId: "uuid-1",
      newEdition: { name: "Edition (2 h 2 min)", durationSeconds: 7_320 },
    });
  });

  it("Replace sends the stored version to replace; Keep mine leaves the file out", () => {
    const base = { slotId: "s", files: [file("a", "1080p", 7_010), file("b", "480p", 7_010)], storedEditions: [theatrical] };
    const replaced = editionFileHints(planEditionSlot(base, { versions: { "1080p": "replace", "480p": "keep" } }), ids);
    expect(replaced.hints.get("a")).toEqual({ editionId: "ed-th", replaceFormatId: "fmt-th-1080" });
    expect(replaced.hints.has("b")).toBe(false);
    expect([...replaced.skipped]).toEqual(["b"]);
  });
});
