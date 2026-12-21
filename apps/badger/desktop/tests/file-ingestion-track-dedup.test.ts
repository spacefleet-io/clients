/**
 * @req INGS-DEDUP-01
 * @req INGS-DEDUP-02
 * @req INGS-EDIT-09
 *
 * The import's duplicate-track check as the desktop shows it: which dropped files are checked together, what each
 * track row says while the check runs and once it answers, which ticks are locked, what the folded line counts, and
 * which tracks each file is sent with.
 */
import { describe, expect, it } from "vitest";
import {
  NEW_EDITION_ANSWER,
  editionTrackCheckGroups,
  joinGroupAnswer,
  planEditionSlot,
  type EditionPlanStoredEdition,
} from "../src/renderer/src/components/fileIngestionEditionPlan";
import {
  PENDING_TRACK_CHECK,
  buildTrackCheckPayload,
  candidateTrackIndexes,
  trackFold,
  trackTick,
  trackTickKey,
  trackVerdictOf,
  type TrackCheckFile,
  type TrackCheckResult,
} from "../src/renderer/src/components/fileIngestionTrackDedup";

/** Dumps a result so a failing case shows what the check answered. */
const dump = (value: unknown) => JSON.stringify(value, null, 2);

const extended: EditionPlanStoredEdition = {
  id: "ed-ext",
  name: "Extended",
  durationSeconds: 10_680,
  versions: [{ id: "fmt-ext-1080", quality: "1080p" }],
};
const planFile = (candidateId: string, quality: string, durationSeconds: number | null, fileName: string) => ({
  candidateId,
  fileName,
  quality,
  durationSeconds,
});

const uhd: TrackCheckFile = {
  candidateId: "c4k",
  path: "/drop/Lantern Harbor 4K.mkv",
  height: 2160,
  audioTracks: [
    { index: 0, language: "eng", channels: 6 },
    { index: 1, language: "", channels: 2 },
  ],
  subtitleTracks: [{ index: 0, language: "fre", codec: null }],
};
const hd: TrackCheckFile = {
  candidateId: "c1080",
  path: "/drop/Lantern Harbor 1080p.mkv",
  height: 1080,
  audioTracks: [{ index: 0, language: "en", channels: 6 }],
  subtitleTracks: [],
};

describe("editionTrackCheckGroups: which dropped files are checked together", () => {
  it("@req INGS-EDIT-09 checks the files of a new title as one unsaved edition", () => {
    const slot = planEditionSlot({
      slotId: "s",
      files: [planFile("a", "2160p", 7_000, "Lantern Harbor 4K.mkv"), planFile("b", "1080p", 7_010, "Lantern Harbor 1080p.mkv")],
      storedEditions: [],
    });
    const groups = editionTrackCheckGroups(slot);
    expect(groups, dump(groups)).toEqual([{ editionId: null, candidateIds: ["a", "b"] }]);
  });

  it("@req INGS-DEDUP-01 sends the stored edition's id when the files join one, and leaves out a file the user keeps out", () => {
    const slot = planEditionSlot(
      {
        slotId: "s",
        files: [
          planFile("a", "2160p", 10_690, "Lantern Harbor Extended 4K.mkv"),
          planFile("b", "1080p", 10_680, "Lantern Harbor Extended 1080p.mkv"),
        ],
        storedEditions: [extended],
      },
      { groups: { a: { versions: { "1080p": "keep" } } } }
    );
    const groups = editionTrackCheckGroups(slot);
    expect(groups, dump(groups)).toEqual([{ editionId: "ed-ext", candidateIds: ["a"] }]);
  });

  it("@req INGS-DEDUP-01 checks a file that replaces a stored version", () => {
    const slot = planEditionSlot(
      { slotId: "s", files: [planFile("b", "1080p", 10_680, "Lantern Harbor Extended 1080p.mkv")], storedEditions: [extended] },
      { groups: { b: { versions: { "1080p": "replace" } } } }
    );
    expect(editionTrackCheckGroups(slot)).toEqual([{ editionId: "ed-ext", candidateIds: ["b"] }]);
  });

  it("@req INGS-EDIT-09 waits for the edition answer, then checks a joined group with the group it joins", () => {
    const files = [planFile("a", "2160p", 7_000, "Lantern Harbor 4K.mkv"), planFile("b", "1080p", 7_300, "Lantern Harbor 1080p.mkv")];
    const asking = planEditionSlot({ slotId: "s", files, storedEditions: [] });
    expect(editionTrackCheckGroups(asking), dump(asking.groups.map((group) => group.target))).toEqual([
      { editionId: null, candidateIds: ["a"] },
    ]);
    const joined = planEditionSlot({ slotId: "s", files, storedEditions: [] }, { groups: { b: { edition: joinGroupAnswer("a") } } });
    expect(editionTrackCheckGroups(joined)).toEqual([{ editionId: null, candidateIds: ["a", "b"] }]);
    const apart = planEditionSlot({ slotId: "s", files, storedEditions: [] }, { groups: { b: { edition: NEW_EDITION_ANSWER } } });
    expect(editionTrackCheckGroups(apart)).toEqual([
      { editionId: null, candidateIds: ["a"] },
      { editionId: null, candidateIds: ["b"] },
    ]);
  });

  it("@req INGS-EDIT-09 leaves out two files of one quality until one is picked", () => {
    const files = [planFile("a", "1080p", 7_000, "Lantern Harbor.mkv"), planFile("b", "1080p", 7_005, "Lantern Harbor copy.mkv")];
    expect(editionTrackCheckGroups(planEditionSlot({ slotId: "s", files, storedEditions: [] }))).toEqual([]);
  });
});

describe("buildTrackCheckPayload", () => {
  it("@req INGS-DEDUP-01 sends normalized languages, the picked language of an undefined track, and null for unknowns", () => {
    const payload = buildTrackCheckPayload({
      mediaId: "m1",
      season: null,
      episode: null,
      editionId: "ed-ext",
      files: [uhd, { ...hd, height: null, audioTracks: [{ index: 0, language: "en", channels: 0 }] }],
      decisions: { "c4k:audio:1": { keepUndefined: false, language: "fr" } },
    });
    expect(payload, dump(payload)).toEqual({
      mediaId: "m1",
      season: null,
      episode: null,
      editionId: "ed-ext",
      files: [
        {
          filename: "/drop/Lantern Harbor 4K.mkv",
          height: 2160,
          audio: [
            { index: 0, language: "en", channels: 6 },
            { index: 1, language: "fr", channels: 2 },
          ],
          subtitles: [{ index: 0, language: "fr", codec: "unknown" }],
        },
        { filename: "/drop/Lantern Harbor 1080p.mkv", height: null, audio: [{ index: 0, language: "en", channels: null }], subtitles: [] },
      ],
    });
  });

  it("keeps an undefined track undefined when the user kept it so, and sends nothing when no file has a track", () => {
    const payload = buildTrackCheckPayload({
      mediaId: null,
      season: 1,
      episode: 2,
      editionId: null,
      files: [uhd],
      decisions: { "c4k:audio:1": { keepUndefined: true, language: "fr" } },
    });
    expect(payload?.files[0]?.audio[1]?.language).toBe("und");
    expect(
      buildTrackCheckPayload({
        mediaId: null,
        season: null,
        episode: null,
        editionId: null,
        files: [{ ...hd, audioTracks: [] }],
        decisions: {},
      })
    ).toBeNull();
  });
});

describe("track rows: verdict, tick, fold", () => {
  const done: TrackCheckResult = {
    status: "done",
    files: [
      {
        filename: uhd.path,
        audio: [
          { index: 0, verdict: { kind: "shared", withFilename: hd.path, withIndex: 0 } },
          { index: 1, verdict: { kind: "replaces", storedTrackId: "t-en-2" } },
        ],
        subtitles: [{ index: 0, verdict: { kind: "found", storedTrackId: "t-fr-sub" } }],
      },
    ],
    storedTracks: [],
  };

  it("@req INGS-DEDUP-01 reads the verdict a track was given, checking while unlisted, unchecked when the check failed or never ran", () => {
    expect(trackVerdictOf(done, uhd.path, "audio", 1)).toEqual({ kind: "replaces", storedTrackId: "t-en-2" });
    expect(trackVerdictOf(done, uhd.path, "subtitle", 0)).toEqual({ kind: "found", storedTrackId: "t-fr-sub" });
    expect(trackVerdictOf(PENDING_TRACK_CHECK, uhd.path, "audio", 0)).toEqual({ kind: "checking" });
    expect(trackVerdictOf({ ...done, status: "checking" }, uhd.path, "audio", 5)).toEqual({ kind: "checking" });
    expect(trackVerdictOf({ ...done, status: "failed" }, uhd.path, "audio", 5)).toEqual({ kind: "unchecked" });
    expect(trackVerdictOf(undefined, uhd.path, "audio", 0)).toEqual({ kind: "unchecked" });
  });

  it("@req INGS-DEDUP-01 makes a shared track a ticked new one while the user unticks the track it shares, and shared again once re-ticked", () => {
    const check: TrackCheckResult = {
      status: "done",
      files: [
        {
          filename: uhd.path,
          audio: [
            { index: 0, verdict: { kind: "shared", withFilename: hd.path, withIndex: 1 } },
            { index: 1, verdict: { kind: "shared", withFilename: hd.path, withIndex: 0 } },
          ],
          subtitles: [{ index: 0, verdict: { kind: "shared", withFilename: hd.path, withIndex: 0 } }],
        },
        { filename: hd.path, audio: [{ index: 0, verdict: { kind: "new" } }, { index: 1, verdict: { kind: "new" } }], subtitles: [] },
      ],
      storedTracks: [],
    };
    // The user unticked the 1080p's second sound: the 4K's first sound is stored with the 4K again, ticked and editable.
    let ticks: Record<string, boolean> = { [trackTickKey("c1080", "audio", 1)]: false };
    const idOf = new Map([[hd.path, "c1080"], [uhd.path, "c4k"]]);
    const unticked = (filename: string, kind: "audio" | "subtitle", index: number) => {
      const candidateId = idOf.get(filename);
      return candidateId !== undefined && ticks[trackTickKey(candidateId, kind, index)] === false;
    };
    const reopened = trackVerdictOf(check, uhd.path, "audio", 0, unticked);
    expect(reopened).toEqual({ kind: "new" });
    expect(trackTick(reopened, undefined)).toEqual({ ticked: true, locked: false });
    // The other shared rows follow their own kept track, still ticked on the 1080p.
    expect(trackVerdictOf(check, uhd.path, "audio", 1, unticked)).toEqual({ kind: "shared", withFilename: hd.path, withIndex: 0 });
    expect(trackVerdictOf(check, uhd.path, "subtitle", 0, unticked).kind).toBe("shared");
    // Re-ticked: shared, unticked and locked again.
    ticks = { [trackTickKey("c1080", "audio", 1)]: true };
    const restored = trackVerdictOf(check, uhd.path, "audio", 0, unticked);
    expect(restored).toEqual({ kind: "shared", withFilename: hd.path, withIndex: 1 });
    expect(trackTick(restored, undefined)).toEqual({ ticked: false, locked: true });
  });

  it("@req INGS-DEDUP-01 unticks and locks a track found again or shared; any other track is ticked and editable", () => {
    expect(trackTick({ kind: "found", storedTrackId: "x" }, true)).toEqual({ ticked: false, locked: true });
    expect(trackTick({ kind: "shared", withFilename: "f", withIndex: 0 }, undefined)).toEqual({ ticked: false, locked: true });
    expect(trackTick({ kind: "new" }, undefined)).toEqual({ ticked: true, locked: false });
    expect(trackTick({ kind: "replaces", storedTrackId: "x" }, false)).toEqual({ ticked: false, locked: false });
    expect(trackTick({ kind: "checking" }, undefined)).toEqual({ ticked: true, locked: false });
    expect(trackTick({ kind: "unchecked" }, undefined)).toEqual({ ticked: true, locked: false });
  });

  it("@req INGS-EDIT-09 counts the folded line: totals, found again, replacing, shared, still checking", () => {
    const fold = trackFold({
      audio: [{ kind: "shared", withFilename: hd.path, withIndex: 0 }, { kind: "replaces", storedTrackId: "t" }, { kind: "checking" }],
      subtitles: [{ kind: "found", storedTrackId: "s" }, { kind: "new" }],
    });
    expect(fold, dump(fold)).toEqual({
      audio: 3,
      subtitles: 2,
      found: 1,
      replaces: 1,
      shared: 1,
      sharedWith: hd.path,
      checking: true,
    });
    expect(trackFold({ audio: [{ kind: "new" }], subtitles: [] })).toEqual({
      audio: 1,
      subtitles: 0,
      found: 0,
      replaces: 0,
      shared: 0,
      sharedWith: null,
      checking: false,
    });
  });

  it("@req INGS-DEDUP-01 sends each file only its ticked tracks, an empty list when none is", () => {
    const rows = {
      audio: [
        { index: 0, verdict: { kind: "shared", withFilename: hd.path, withIndex: 0 } as const },
        { index: 1, verdict: { kind: "new" } as const },
        { index: 2, verdict: { kind: "checking" } as const },
      ],
      subtitles: [{ index: 0, verdict: { kind: "found", storedTrackId: "s" } as const }],
    };
    const ticks = { [trackTickKey("c4k", "audio", 2)]: false };
    expect(candidateTrackIndexes("c4k", rows, ticks)).toEqual({ audioTrackIndexes: [1], subtitleTrackIndexes: [] });
    expect(candidateTrackIndexes("c4k", rows, { [trackTickKey("c4k", "subtitle", 0)]: true })).toEqual({
      audioTrackIndexes: [1, 2],
      subtitleTrackIndexes: [],
    });
  });
});
