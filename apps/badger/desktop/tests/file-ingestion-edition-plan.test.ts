/**
 * @req INGS-EDIT-01
 * @req INGS-EDIT-02
 * @req INGS-EDIT-03
 * @req INGS-EDIT-04
 * @req INGS-EDIT-08
 * @req INGS-EDIT-09
 * @req INGS-QUAL-07
 *
 * What the import does with one film's or episode's dropped files: how they split into editions, which edition each
 * joins, which ones add silently, which questions stay open (none answered for the user, f1), and the hints each file
 * is sent with.
 */
import { describe, expect, it } from "vitest";
import {
  editionFileHints,
  editionQuestionsReasonKey,
  joinGroupAnswer,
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

const ids = { newEditionId: (groupKey: string) => `uuid-${groupKey}`, unnamedName: (seconds: number | null) => `Edition (${seconds})` };

describe("planEditionSlot (INGS-EDIT-03 silent adds)", () => {
  it("adds a new quality to the edition its length matches, with no question", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "720p", 7_050)], storedEditions: [theatrical, extended] });
    expect(plan.groups.map((group) => group.target)).toEqual([{ kind: "existing", editionId: "ed-th", asked: false }]);
    expect(plan.groups[0]?.files.map((entry) => entry.status)).toEqual([{ kind: "add" }]);
    expect(plan.questions).toEqual([]);
    expect(plan.targetQualities).toEqual(["1080p", "480p"]);
  });

  it("starts a new edition named after its cut, with no question and no stored qualities", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [file("a", "1080p", 7_030, "Movie.Directors.Cut.1080p.mkv")],
      storedEditions: [theatrical],
    });
    expect(plan.groups[0]?.target).toEqual({ kind: "new", name: "Director's Cut", durationSeconds: 7_030, asked: false });
    expect(plan.questions).toEqual([]);
    expect(plan.targetQualities).toEqual([]);
  });

  it("a title with no edition yet takes files of one length into its first edition, with no question", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "1080p", 7_000), file("b", "720p", 7_040)], storedEditions: [] });
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]?.target).toEqual({ kind: "first" });
    expect(plan.groups[0]?.lead.candidateId).toBe("a");
    expect(plan.questions).toEqual([]);
  });

  it("names a title's very first edition after its cut when a single named cut is dropped", () => {
    const plan = planEditionSlot({
      slotId: "s",
      mediaTitle: "The Lord of the Rings: The Fellowship of the Ring",
      files: [file("a", "1080p", 13_692, "The Lord of the Rings (2001) Extended 1080p.mkv")],
      storedEditions: [],
    });
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]?.target).toEqual({ kind: "new", name: "Extended", durationSeconds: 13_692, asked: false });
    expect(plan.questions).toEqual([]);
    const { hints } = editionFileHints(plan, ids);
    expect(hints.get("a")).toEqual({ editionId: "uuid-a", newEdition: { name: "Extended", durationSeconds: 13_692 } });
  });

  it("splits closely timed cuts dropped together when containerTitle names one of them", () => {
    const plan = planEditionSlot({
      slotId: "s",
      mediaTitle: "Blade Runner",
      files: [
        { candidateId: "th", fileName: "Blade Runner (1982) {id-78} 1080p.mp4", quality: "1080p", durationSeconds: 7_037 },
        {
          candidateId: "fc",
          fileName: "Blade Runner (1982) {id-78} 720p.mkv",
          containerTitle: "Site - Blade.Runner.1982.FINAL.CUT.720p",
          quality: "720p",
          durationSeconds: 7_057,
        },
      ],
      storedEditions: [],
    });
    expect(plan.groups.map((group) => ({ key: group.key, target: group.target }))).toEqual([
      { key: "th", target: { kind: "new", name: null, durationSeconds: 7_037, asked: false } },
      { key: "fc", target: { kind: "new", name: "Final Cut", durationSeconds: 7_057, asked: false } },
    ]);
    expect(plan.questions).toEqual([]);
  });
});

describe("planEditionSlot (INGS-EDIT-09 several files of one movie)", () => {
  it("a whole collection splits by cut word into new editions, versions under each", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [
        file("th", "1080p", 10_680, "Fellowship Theatrical 1080p.mkv"),
        file("ex4", "2160p", 13_680, "Fellowship Extended 2160p.mkv"),
        file("ex1", "1080p", 13_690, "Fellowship Extended 1080p.mkv"),
      ],
      storedEditions: [],
    });
    expect(plan.groups.map((group) => ({ key: group.key, target: group.target, files: group.files.map((entry) => entry.file.candidateId) }))).toEqual([
      { key: "th", target: { kind: "new", name: "Theatrical", durationSeconds: 10_680, asked: false }, files: ["th"] },
      { key: "ex4", target: { kind: "new", name: "Extended", durationSeconds: 13_680, asked: false }, files: ["ex4", "ex1"] },
    ]);
    expect(plan.questions).toEqual([]);
    const { hints, skipped } = editionFileHints(plan, ids);
    expect(hints.get("th")).toEqual({ editionId: "uuid-th", newEdition: { name: "Theatrical", durationSeconds: 10_680 } });
    expect(hints.get("ex1")).toEqual({ editionId: "uuid-ex4", newEdition: { name: "Extended", durationSeconds: 13_680 } });
    expect(hints.get("ex4")).toEqual(hints.get("ex1"));
    expect(skipped.size).toBe(0);
  });

  it("two unnamed files 50 min apart are two new editions named by their length, with no question", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [file("a", "1080p", 10_680, "two_towers.mkv"), file("b", "1080p", 13_680, "two_towers_long.mkv")],
      storedEditions: [],
    });
    expect(plan.groups.map((group) => group.target)).toEqual([
      { kind: "new", name: null, durationSeconds: 10_680, asked: false },
      { kind: "new", name: null, durationSeconds: 13_680, asked: false },
    ]);
    expect(plan.questions).toEqual([]);
    const { hints } = editionFileHints(plan, ids);
    expect(hints.get("a")).toEqual({ editionId: "uuid-a", newEdition: { name: "Edition (10680)", durationSeconds: 10_680 } });
    expect(hints.get("b")).toEqual({ editionId: "uuid-b", newEdition: { name: "Edition (13680)", durationSeconds: 13_680 } });
  });

  it("a typed name names an unnamed new edition without being a question", () => {
    const plan = planEditionSlot(
      { slotId: "s", files: [file("a", "1080p", 10_680), file("b", "1080p", 13_680)], storedEditions: [] },
      { groups: { b: { newEditionName: " Extended " } } }
    );
    expect(plan.groups[1]?.target).toEqual({ kind: "new", name: "Extended", durationSeconds: 13_680, asked: false });
    expect(plan.questions).toEqual([]);
  });

  it("a length between 60 s and 15 min from another dropped file asks, offering that file's edition, nothing picked", () => {
    const input = { slotId: "s", files: [file("a", "1080p", 7_000), file("b", "720p", 7_300)], storedEditions: [] };
    const plan = planEditionSlot(input);
    expect(plan.groups[0]?.target).toEqual({ kind: "new", name: null, durationSeconds: 7_000, asked: false });
    expect(plan.groups[1]?.target).toEqual({ kind: "ask", suggestion: "new", closestEditionId: null, groupKeys: ["a"] });
    expect(plan.questions).toEqual([{ kind: "edition", groupKey: "b" }]);

    const joined = planEditionSlot(input, { groups: { b: { edition: joinGroupAnswer("a") } } });
    expect(joined.groups[1]?.target).toEqual({ kind: "join", groupKey: "a" });
    expect(joined.questions).toEqual([]);
    const { hints } = editionFileHints(joined, ids);
    expect(hints.get("b")).toEqual(hints.get("a"));

    const apart = planEditionSlot(input, { groups: { b: { edition: "new" } } });
    expect(apart.groups[1]?.target).toEqual({ kind: "new", name: null, durationSeconds: 7_300, asked: true });
  });

  it("an answer joining a group that is not offered asks again", () => {
    const plan = planEditionSlot(
      { slotId: "s", files: [file("a", "1080p", 7_000), file("b", "720p", 7_300)], storedEditions: [] },
      { groups: { b: { edition: joinGroupAnswer("b") } } }
    );
    expect(plan.questions).toEqual([{ kind: "edition", groupKey: "b" }]);
  });

  it("two dropped files of one edition and one quality ask which to keep, nothing picked", () => {
    const input = {
      slotId: "s",
      files: [file("x", "1080p", 7_000, "Movie.x264.mkv"), file("y", "1080p", 7_010, "Movie.x265.mkv")],
      storedEditions: [],
    };
    const plan = planEditionSlot(input);
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]?.files.map((entry) => entry.status)).toEqual([
      { kind: "pick", keepKey: "group:x|1080p" },
      { kind: "pick", keepKey: "group:x|1080p" },
    ]);
    expect(plan.questions).toEqual([
      { kind: "keep", groupKey: "x", keepKey: "group:x|1080p", quality: "1080p", candidateIds: ["x", "y"] },
    ]);
    // Nothing is stored yet: the list must not say "Same quality already stored" (#8163).
    expect(editionQuestionsReasonKey(plan.questions)).toBe("ingestion.editions.sidebarSameQualityDropped");

    const answered = planEditionSlot(input, { keep: { "group:x|1080p": "y" } });
    expect(answered.groups[0]?.files.map((entry) => entry.status)).toEqual([
      { kind: "notKept", keptCandidateId: "y" },
      { kind: "add" },
    ]);
    expect(answered.questions).toEqual([]);
    const { hints, skipped } = editionFileHints(answered, ids);
    expect([...skipped]).toEqual(["x"]);
    expect(hints.has("y")).toBe(true);
  });

  it("the kept file of a quality the stored edition has still asks Keep mine or Replace", () => {
    const input = { slotId: "s", files: [file("x", "1080p", 7_010), file("y", "1080p", 7_030)], storedEditions: [theatrical] };
    const plan = planEditionSlot(input, { keep: { "edition:ed-th|1080p": "x" } });
    expect(plan.groups[0]?.files[0]?.status).toEqual({ kind: "sameQuality", formatId: "fmt-th-1080", answer: null });
    expect(plan.questions).toEqual([{ kind: "version", groupKey: "x", quality: "1080p", formatId: "fmt-th-1080" }]);
    expect(editionQuestionsReasonKey(plan.questions)).toBe("ingestion.editions.sidebarSameQuality");
    expect(editionQuestionsReasonKey([...plan.questions, { kind: "edition", groupKey: "z" }])).toBe("ingestion.editions.sidebarWhichEdition");
  });

  it("files joined into one edition across groups also ask which to keep", () => {
    const plan = planEditionSlot(
      { slotId: "s", files: [file("a", "1080p", 7_000), file("b", "1080p", 7_300)], storedEditions: [] },
      { groups: { b: { edition: joinGroupAnswer("a") } } }
    );
    expect(plan.questions).toEqual([
      { kind: "keep", groupKey: "a", keepKey: "group:a|1080p", quality: "1080p", candidateIds: ["a", "b"] },
    ]);
  });

  it("a file of unknown length among others asks, with nothing suggested", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "1080p", 7_000), file("b", "720p", null)], storedEditions: [] });
    expect(plan.groups[1]?.target).toEqual({ kind: "ask", suggestion: null, closestEditionId: null, groupKeys: ["a"] });
  });

  it("against stored editions, each group is guessed on its own", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [file("a", "720p", 7_030), file("b", "2160p", 10_700), file("c", "1080p", 9_000, "Movie.Unrated.mkv")],
      storedEditions: [theatrical, extended],
    });
    expect(plan.groups.map((group) => group.target)).toEqual([
      { kind: "existing", editionId: "ed-th", asked: false },
      { kind: "existing", editionId: "ed-ext", asked: false },
      { kind: "new", name: "Unrated", durationSeconds: 9_000, asked: false },
    ]);
    expect(plan.targetQualities).toEqual(["1080p", "480p"]);
  });

  it("an unsure group against stored editions also offers the earlier dropped groups", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [file("a", "1080p", 9_000, "Movie.Unrated.mkv"), file("b", "720p", 7_320)],
      storedEditions: [theatrical],
    });
    expect(plan.groups[1]?.target).toEqual({ kind: "ask", suggestion: "new", closestEditionId: "ed-th", groupKeys: ["a"] });
  });
});

describe("planEditionSlot (INGS-EDIT-08 edition question, nothing preselected)", () => {
  const unsure = { slotId: "s", files: [file("a", "720p", 7_020 + 5 * 60)], storedEditions: [theatrical, extended] };

  it("asks which edition, suggesting a new one, and holds back version questions until answered", () => {
    const plan = planEditionSlot(unsure);
    expect(plan.groups[0]?.target).toEqual({ kind: "ask", suggestion: "new", closestEditionId: "ed-th", groupKeys: [] });
    expect(plan.questions).toEqual([{ kind: "edition", groupKey: "a" }]);
    expect(plan.targetQualities).toEqual([]);
  });

  it("answered with an existing edition: joins it, and a same quality there then asks Keep or Replace", () => {
    const plan = planEditionSlot({ ...unsure, files: [file("a", "1080p", 7_020 + 5 * 60)] }, { groups: { a: { edition: "ed-th" } } });
    expect(plan.groups[0]?.target).toEqual({ kind: "existing", editionId: "ed-th", asked: true });
    expect(plan.groups[0]?.files[0]?.status).toEqual({ kind: "sameQuality", formatId: "fmt-th-1080", answer: null });
    expect(plan.questions).toEqual([{ kind: "version", groupKey: "a", quality: "1080p", formatId: "fmt-th-1080" }]);
  });

  it("answered with a new edition: takes the typed name, else none, and the file's length", () => {
    expect(planEditionSlot(unsure, { groups: { a: { edition: "new", newEditionName: "  Workprint " } } }).groups[0]?.target).toEqual({
      kind: "new",
      name: "Workprint",
      durationSeconds: 7_320,
      asked: true,
    });
    const unnamed = planEditionSlot(unsure, { groups: { a: { edition: "new", newEditionName: "  " } } });
    expect(unnamed.groups[0]?.target).toEqual({ kind: "new", name: null, durationSeconds: 7_320, asked: true });
    expect(unnamed.questions).toEqual([]);
  });

  it("an answer naming an edition that is gone asks again", () => {
    expect(planEditionSlot(unsure, { groups: { a: { edition: "ed-gone" } } }).questions).toEqual([{ kind: "edition", groupKey: "a" }]);
  });
});

describe("planEditionSlot (INGS-EDIT-04 same quality: Keep mine or Replace, no default)", () => {
  const same = { slotId: "s", files: [file("a", "1080p", 7_010), file("b", "720p", 7_010)], storedEditions: [theatrical] };

  it("asks once per stored quality, and the new quality still adds silently", () => {
    const plan = planEditionSlot(same);
    expect(plan.groups[0]?.files.map((entry) => entry.status)).toEqual([
      { kind: "sameQuality", formatId: "fmt-th-1080", answer: null },
      { kind: "add" },
    ]);
    expect(plan.questions).toEqual([{ kind: "version", groupKey: "a", quality: "1080p", formatId: "fmt-th-1080" }]);
  });

  it("an answer closes the question", () => {
    const plan = planEditionSlot(same, { groups: { a: { versions: { "1080p": "replace" } } } });
    expect(plan.groups[0]?.files[0]?.status).toEqual({ kind: "sameQuality", formatId: "fmt-th-1080", answer: "replace" });
    expect(plan.questions).toEqual([]);
  });
});

describe("editionFileHints", () => {
  it("sends nothing for a title's first edition", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "1080p", 7_000)], storedEditions: [] });
    const { hints, skipped, edition } = editionFileHints(plan, ids);
    expect(hints.get("a")).toEqual({});
    expect(edition).toEqual({});
    expect([...skipped]).toEqual([]);
  });

  it("sends the existing edition to every file of the group", () => {
    const plan = planEditionSlot({ slotId: "s", files: [file("a", "720p", 7_000), file("b", "2160p", 7_000)], storedEditions: [theatrical] });
    const { hints } = editionFileHints(plan, ids);
    expect(hints.get("a")).toEqual({ editionId: "ed-th" });
    expect(hints.get("b")).toEqual({ editionId: "ed-th" });
  });

  it("sends a new edition with its name, or the length name when it has none", () => {
    const named = planEditionSlot({ slotId: "s", files: [file("a", "1080p", 7_030, "Movie.Extended.mkv")], storedEditions: [theatrical] });
    expect(editionFileHints(named, ids).hints.get("a")).toEqual({
      editionId: "uuid-a",
      newEdition: { name: "Extended", durationSeconds: 7_030 },
    });
    const unnamed = planEditionSlot(
      { slotId: "s", files: [file("a", "1080p", 7_320)], storedEditions: [theatrical] },
      { groups: { a: { edition: "new" } } }
    );
    expect(editionFileHints(unnamed, ids).hints.get("a")).toEqual({
      editionId: "uuid-a",
      newEdition: { name: "Edition (7320)", durationSeconds: 7_320 },
    });
  });

  it("Replace sends the stored version to replace; Keep mine leaves the file out", () => {
    const base = { slotId: "s", files: [file("a", "1080p", 7_010), file("b", "480p", 7_010)], storedEditions: [theatrical] };
    const replaced = editionFileHints(planEditionSlot(base, { groups: { a: { versions: { "1080p": "replace", "480p": "keep" } } } }), ids);
    expect(replaced.hints.get("a")).toEqual({ editionId: "ed-th", replaceFormatId: "fmt-th-1080" });
    expect(replaced.hints.has("b")).toBe(false);
    expect([...replaced.skipped]).toEqual(["b"]);
  });

  it("track-only files join the first group's edition", () => {
    const plan = planEditionSlot({
      slotId: "s",
      files: [file("a", "1080p", 7_030, "Movie.Extended.mkv"), file("b", "1080p", 7_020)],
      storedEditions: [theatrical],
    });
    expect(editionFileHints(plan, ids).edition).toEqual({ editionId: "uuid-a", newEdition: { name: "Extended", durationSeconds: 7_030 } });
  });
});
