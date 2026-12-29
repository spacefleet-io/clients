/**
 * @req PLAY-SUBGET-07[badger-desktop,badger-mobile,badger-tv,badger-web-player]
 *
 * "Try another version" (issue #2502, Chris 2026-11-15: a fetched subtitle was out of sync and there was no way to get
 * another one of the same language). The shared steps every client's player runs: look the subtitles up again, take
 * the file after the one the track holds in its entry's ranked list, and put it in place of the track (same name,
 * same language, one track), or say none is left.
 *
 * @req META-SRC-09[badger-desktop,badger-mobile,badger-tv,badger-web-player] A fetched track's source names no metadata
 * source; tracks stored by older apps under the legacy name still read as fetched.
 */
import { describe, expect, it } from "vitest";
import { LEGACY_FETCHED_SUBTITLE_SOURCE } from "../src/legacyFormat";
import {
  buildSubtitleEntries,
  fetchedSubtitleFileId,
  fetchedSubtitleSource,
  isFetchedSubtitleSource,
  nextSubtitleVersion,
  replaceFetchedSubtitle,
  subtitleFetchCopy,
  subtitleFetchLabels,
  type FetchedSubtitleTrack,
  type SubtitleFetchCandidate,
  type SubtitleFetchExistingTrack,
} from "../src/subtitleFetch";
import {
  createSubtitleFetchFlow,
  subtitleEntryNextVersion,
  subtitleFetchEntryAction,
  subtitleFetchEntryLabel,
  subtitleReplaceConfirmCopy,
  subtitleReplaceLine,
  type SubtitleFetchFlowInput,
  type SubtitleFetchFlowState,
} from "../src/subtitleFetchFlow";

const labels = subtitleFetchLabels(subtitleFetchCopy("en"));

const candidate = (fileId: number, over: Partial<SubtitleFetchCandidate> = {}): SubtitleFetchCandidate => ({
  fileId,
  language: "es",
  hearingImpaired: false,
  foreignPartsOnly: false,
  release: "Sandglass (2021) 1080p WEB-DL",
  fileName: "Sandglass.2021.srt",
  downloadCount: 1000 - fileId,
  ready: true,
  ...over,
});

// Ranked by download count: 11, 12, 13 (Spanish); 21 (Spanish, hearing impaired); 31 (French).
const CANDIDATES = [candidate(12), candidate(13), candidate(11), candidate(21, { hearingImpaired: true }), candidate(31, { language: "fr" })];
const entries = () => buildSubtitleEntries({ candidates: CANDIDATES, uiLanguage: "en", labels });
const spanish = (source: string, label = "Spanish"): FetchedSubtitleTrack => ({ id: "track-1", language: "es", label, source });

describe("the source of a fetched track names its file", () => {
  it("writes and reads the file ID", () => {
    expect(fetchedSubtitleSource(42)).toBe("fetched:42");
    expect(fetchedSubtitleFileId("fetched:42")).toBe(42);
    expect(fetchedSubtitleFileId("fetched")).toBeNull();
    expect(fetchedSubtitleFileId("srt")).toBeNull();
    expect(fetchedSubtitleFileId("srt:42")).toBeNull();
    expect(isFetchedSubtitleSource("fetched:42")).toBe(true);
    expect(isFetchedSubtitleSource("fetched")).toBe(true);
    expect(isFetchedSubtitleSource("srt")).toBe(false);
    expect(isFetchedSubtitleSource(null)).toBe(false);
  });

  it("reads a track stored by an older app under the legacy source name, with or without its file ID", () => {
    expect(fetchedSubtitleFileId(`${LEGACY_FETCHED_SUBTITLE_SOURCE}:42`)).toBe(42);
    expect(fetchedSubtitleFileId(LEGACY_FETCHED_SUBTITLE_SOURCE)).toBeNull();
    expect(isFetchedSubtitleSource(`${LEGACY_FETCHED_SUBTITLE_SOURCE}:42`)).toBe(true);
    expect(isFetchedSubtitleSource(LEGACY_FETCHED_SUBTITLE_SOURCE)).toBe(true);
    expect(nextSubtitleVersion(entries(), spanish(`${LEGACY_FETCHED_SUBTITLE_SOURCE}:11`), labels)?.file.fileId).toBe(12);
  });
});

describe("nextSubtitleVersion walks down the track's entry", () => {
  it("takes the file after the one the track holds, then the next, then none", () => {
    const list = entries();
    expect(nextSubtitleVersion(list, spanish("fetched:11"), labels)?.file.fileId).toBe(12);
    expect(nextSubtitleVersion(list, spanish("fetched:12"), labels)?.file.fileId).toBe(13);
    expect(nextSubtitleVersion(list, spanish("fetched:13"), labels)).toBeNull();
  });

  it("stays inside the track's kind: the hearing-impaired entry has no second file", () => {
    expect(nextSubtitleVersion(entries(), spanish("fetched:21", "Spanish (Hearing impaired)"), labels)).toBeNull();
  });

  it("a track fetched before its file was recorded held the best file: the next is the second", () => {
    const next = nextSubtitleVersion(entries(), spanish("fetched", "Spanish 2"), labels);
    expect(next?.entry.name).toBe("Spanish");
    expect(next?.file.fileId).toBe(12);
  });

  it("a file no longer listed starts again from the best one", () => {
    expect(nextSubtitleVersion(entries(), spanish("fetched:99"), labels)?.file.fileId).toBe(11);
  });

  it("no entry for the track's language: nothing to try", () => {
    expect(nextSubtitleVersion(entries(), { id: "t", language: "de", label: "German", source: "fetched:5" }, labels)).toBeNull();
  });
});

describe("replaceFetchedSubtitle", () => {
  // A recording library: `inUse` lists the stored files some other row still names once the old track is gone.
  const recording = (over: { inUse?: string[]; failAdd?: boolean; failRemove?: boolean; failDelete?: boolean } = {}) => {
    const calls: unknown[] = [];
    const deleteFailures: string[] = [];
    const deps = {
      download: async (fileId: number) => (calls.push(["download", fileId]), { format: "srt" as const, content: "1\n" }),
      upload: async (content: string, format: string) => (calls.push(["upload", content, format]), "obj/new"),
      addTrack: async (track: unknown) => {
        calls.push(["addTrack", track]);
        if (over.failAdd) throw new Error("add failed");
      },
      removeTrack: async (id: string) => {
        calls.push(["removeTrack", id]);
        if (over.failRemove) throw new Error("remove failed");
      },
      objectInUse: async (key: string) => (calls.push(["inUse", key]), (over.inUse ?? []).includes(key)),
      deleteObject: async (key: string) => {
        calls.push(["delete", key]);
        if (over.failDelete) throw new Error("vault down");
      },
      onDeleteFailed: (key: string) => void deleteFailures.push(key),
      rememberChoice: async (choice: unknown) => void calls.push(["remember", choice]),
      writeTiming: async (key: string, value: string) => void calls.push(["timing", key, value]),
      video: null,
    };
    return { calls, deleteFailures, deps };
  };
  const stored = (label = "Spanish"): FetchedSubtitleTrack => ({ ...spanish("fetched:11", label), objectKey: "obj/old" });

  it("adds the new file under the same name and language, drops the old track, deletes its unused file, remembers it", async () => {
    const { calls, deps } = recording();
    const stages: string[] = [];
    await replaceFetchedSubtitle(stored("Spanish 2"), candidate(12), (stage) => stages.push(stage), deps);
    console.info("[subtitle-version] replace", JSON.stringify(calls));
    expect(stages).toEqual(["downloading", "saving"]);
    expect(calls).toEqual([
      ["download", 12],
      ["upload", "1\n", "srt"],
      ["timing", "obj/new", "unknown"],
      ["addTrack", { language: "es", label: "Spanish 2", objectKey: "obj/new", format: "srt", source: "fetched:12", pieces: null }],
      ["removeTrack", "track-1"],
      ["inUse", "obj/old"],
      ["delete", "obj/old"],
      ["remember", { language: "es", format: "srt", source: "fetched:12" }],
    ]);
  });

  /** @req PLAY-TRACK-10[badger-desktop,badger-mobile,badger-tv,badger-web-player] */
  it("deletes the old track's 5-minute pieces with its file", async () => {
    const { calls, deps } = recording();
    const pieces = {
      version: 1 as const,
      pieceSeconds: 300,
      sourceKey: "obj/old",
      format: "srt" as const,
      pieces: [0, 2].map((index) => ({ index, objectKey: `obj/old-piece-${index}`, sizeBytes: 9 })),
    };
    await replaceFetchedSubtitle({ ...stored(), pieces }, candidate(12), () => {}, deps);
    console.info("[subtitle-version] replace.pieces", JSON.stringify(calls));
    expect(calls.filter((call) => (call as unknown[])[0] === "delete")).toEqual([
      ["delete", "obj/old"],
      ["delete", "obj/old-piece-0"],
      ["delete", "obj/old-piece-2"],
    ]);
  });

  it("keeps the old file while another row still names it", async () => {
    const { calls, deps } = recording({ inUse: ["obj/old"] });
    await replaceFetchedSubtitle(stored(), candidate(12), () => {}, deps);
    expect(calls).toContainEqual(["inUse", "obj/old"]);
    expect(calls.filter((call) => (call as unknown[])[0] === "delete")).toEqual([]);
  });

  it("a track with no recorded file deletes nothing", async () => {
    const { calls, deps } = recording();
    await replaceFetchedSubtitle(spanish("fetched:11"), candidate(12), () => {}, deps);
    expect(calls.filter((call) => ["inUse", "delete"].includes((call as unknown[])[0] as string))).toEqual([]);
  });

  it("a failed add keeps the old track and its file, and deletes the new file it stored", async () => {
    const { calls, deps } = recording({ failAdd: true });
    await expect(replaceFetchedSubtitle(stored(), candidate(12), () => {}, deps)).rejects.toThrow("add failed");
    console.info("[subtitle-version] failed add", JSON.stringify(calls));
    expect(calls).not.toContainEqual(["removeTrack", "track-1"]);
    expect(calls).not.toContainEqual(["delete", "obj/old"]);
    expect(calls).toContainEqual(["delete", "obj/new"]);
  });

  it("a failed removal of the old track keeps its file", async () => {
    const { calls, deps } = recording({ failRemove: true });
    await expect(replaceFetchedSubtitle(stored(), candidate(12), () => {}, deps)).rejects.toThrow("remove failed");
    expect(calls.filter((call) => (call as unknown[])[0] === "delete")).toEqual([]);
  });

  it("a delete that fails is reported, not thrown: the subtitle is already replaced", async () => {
    const { calls, deleteFailures, deps } = recording({ failDelete: true });
    await replaceFetchedSubtitle(stored(), candidate(12), () => {}, deps);
    expect(deleteFailures).toEqual(["obj/old"]);
    expect(calls).toContainEqual(["remember", { language: "es", format: "srt", source: "fetched:12" }]);
  });

  it("aborted mid-download leaves the old track alone", async () => {
    const controller = new AbortController();
    const { calls, deps } = recording();
    const run = replaceFetchedSubtitle(stored(), candidate(12), () => {}, { ...deps, download: async () => (controller.abort(), calls.push("download"), { format: "srt", content: "1\n" }) }, controller.signal);
    await expect(run).rejects.toThrow();
    expect(calls).toEqual(["download"]);
  });
});

describe("@req PLAY-SUBGET-18 a fetched subtitle is replaced from the list, after a confirmation", () => {
  const french = (source: string): SubtitleFetchExistingTrack => ({ id: "fr-1", language: "fr", label: "French", source, objectKey: "obj-fr" });
  // French files ranked by download count: 41, 42, 43.
  const FRENCH = [candidate(42, { language: "fr" }), candidate(41, { language: "fr" }), candidate(43, { language: "fr" })];

  const flowWith = (over: Partial<SubtitleFetchFlowInput> = {}) => {
    const states: SubtitleFetchFlowState[] = [];
    const replaced: { track: FetchedSubtitleTrack; fileId: number }[] = [];
    let stored = 0;
    const input: SubtitleFetchFlowInput = {
      uiLanguage: "en",
      existingTracks: [french("fetched:41"), { language: "es", label: "Spanish", source: "embedded" }],
      search: async () => ({ reachable: true, subtitles: [...FRENCH, ...CANDIDATES] }),
      store: async () => {
        stored += 1;
      },
      replace: async (track, file, report) => {
        report("downloading");
        report("saving");
        replaced.push({ track, fileId: file.fileId });
      },
      ...over,
    };
    const flow = createSubtitleFetchFlow(() => input, (state) => {
      states.push(state);
      console.info("[PLAY-SUBGET-18] state", JSON.stringify({ step: state.step, ...("stage" in state ? { stage: state.stage } : {}) }));
    });
    const list = async () => {
      await flow.search();
      const last = states.at(-1);
      if (last?.step !== "list") throw new Error(`no list: ${last?.step}`);
      return last.entries;
    };
    return { flow, states, replaced, stored: () => stored, list, steps: () => states.map((s) => ("stage" in s ? `${s.step}:${s.stage}` : s.step)) };
  };
  const en = subtitleFetchCopy("en");

  it("lists a fetched language as '♻ French · Try another version', pickable; a file's own subtitle too", async () => {
    const { list } = flowWith();
    const entries = await list();
    const fr = entries.find((e) => e.languageTag === "fr")!;
    const es = entries.find((e) => e.languageTag === "es" && e.kind === "plain")!;
    console.info("[PLAY-SUBGET-18] rows", JSON.stringify(entries.map((e) => [subtitleFetchEntryLabel(en, e), subtitleFetchEntryAction(e)])));
    expect(subtitleFetchEntryAction(fr)).toBe("replace");
    expect(subtitleFetchEntryLabel(en, fr)).toBe("♻ French · Try another version");
    expect(fr.replaces).toEqual({ id: "fr-1", language: "fr", label: "French", source: "fetched:41", objectKey: "obj-fr", pieces: null });
    expect(subtitleFetchEntryAction(es)).toBe("add");
    expect(subtitleFetchEntryLabel(en, es)).toBe("♻ Spanish · Try another version");
    expect(es.replaces).toBeNull();
    expect(subtitleFetchEntryLabel(subtitleFetchCopy("fr"), fr)).toBe("♻ French · Essayer une autre version");
  });

  it("picking it asks first; confirming replaces the track in place with the next-best file and switches it on", async () => {
    const { flow, list, replaced, stored, steps, states } = flowWith();
    const entries = await list();
    const fr = entries.find((e) => e.languageTag === "fr")!;
    expect(await flow.pick(fr, entries)).toBe(false);
    const confirm = states.at(-1);
    if (confirm?.step !== "confirm-replace") throw new Error("no confirmation");
    expect(subtitleReplaceConfirmCopy(en, confirm.entry)).toEqual({
      title: "Replace your French subtitle?",
      body: "This swaps your current French subtitle for a different version. Only do this if the one you have doesn't match the video.",
      confirm: "Replace it",
      keep: "Keep the current one",
    });
    expect(replaced).toEqual([]);
    expect(await flow.confirmReplace()).toBe(true);
    expect(steps().slice(-4)).toEqual(["confirm-replace", "progress:downloading", "progress:saving", "replaced"]);
    expect(replaced).toEqual([{ track: fr.replaces, fileId: 42 }]);
    expect(stored()).toBe(0);
    const done = states.at(-1);
    if (done?.step !== "replaced") throw new Error("not replaced");
    // The track keeps its name: that is the one a client switches on.
    expect(done.entry.trackName).toBe("French");
    expect(subtitleReplaceLine(en, "replaced", done.entry)).toBe("French replaced with another version");
  });

  it("'Keep the current one' goes back to the list with nothing changed", async () => {
    const { flow, list, replaced, states } = flowWith();
    const entries = await list();
    await flow.pick(entries.find((e) => e.languageTag === "fr")!, entries);
    flow.cancelReplace();
    expect(states.at(-1)).toEqual({ step: "list", entries });
    expect(await flow.confirmReplace()).toBe(false);
    expect(replaced).toEqual([]);
  });

  it("names the replaced track when the original of the same language sits beside it", async () => {
    const { list } = flowWith({ existingTracks: [{ id: "own", language: "fr", label: "French", source: "file" }, { ...french("fetched:41"), label: "French 2" }] });
    const fr = (await list()).find((e) => e.languageTag === "fr")!;
    expect(subtitleFetchEntryAction(fr)).toBe("replace");
    expect(subtitleReplaceConfirmCopy(en, fr).title).toBe("Replace your French 2 subtitle?");
  });

  it("says none is left at the end of the list without asking", async () => {
    const { flow, list, replaced, steps, states } = flowWith({ existingTracks: [french("fetched:43")] });
    const entries = await list();
    const fr = entries.find((e) => e.languageTag === "fr")!;
    expect(subtitleFetchEntryAction(fr)).toBe("replace");
    await flow.pick(fr, entries);
    expect(steps().at(-1)).toBe("none-left");
    const last = states.at(-1);
    if (last?.step !== "none-left") throw new Error("not none-left");
    expect(subtitleReplaceLine(en, "none-left", last.entry)).toBe("No other version of French left");
    expect(replaced).toEqual([]);
  });

  it("a failed replacement keeps the old subtitle and goes back to the list with a message", async () => {
    const { flow, list, states } = flowWith({ replace: async () => Promise.reject(new Error("boom")) });
    const entries = await list();
    await flow.pick(entries.find((e) => e.languageTag === "fr")!, entries);
    expect(await flow.confirmReplace()).toBe(false);
    const last = states.at(-1);
    if (last?.step !== "replace-failed") throw new Error(`not failed: ${last?.step}`);
    expect(last.entries).toBe(entries);
    expect(subtitleReplaceLine(en, "replace-failed", last.entry)).toBe("Couldn't replace French. Try again.");
  });

  it("leaving mid-way (Back) reports nothing more", async () => {
    let release = () => {};
    const { flow, list, states } = flowWith({ replace: (_t, _f, _r, signal) => new Promise((resolve, reject) => {
      release = () => (signal.aborted ? reject(new Error("aborted")) : resolve());
    }) });
    const entries = await list();
    await flow.pick(entries.find((e) => e.languageTag === "fr")!, entries);
    const running = flow.confirmReplace();
    flow.dispose();
    release();
    expect(await running).toBe(false);
    expect(states.at(-1)?.step).toBe("progress");
  });

  it("a fetched track the library has no id for is never replaced: the new version is added beside it", async () => {
    const { flow, list, replaced, stored } = flowWith({ existingTracks: [{ language: "fr", label: "French", source: "fetched:41" }] });
    const entries = await list();
    const fr = entries.find((e) => e.languageTag === "fr")!;
    expect(subtitleFetchEntryAction(fr)).toBe("add");
    expect(fr.trackName).toBe("French 2");
    expect(await flow.pick(fr, entries)).toBe(true);
    expect([replaced, stored()]).toEqual([[], 1]);
  });

  it("the next file is the one after the track's in the entry's ranked list", async () => {
    const entries = buildSubtitleEntries({ candidates: FRENCH, uiLanguage: "en", labels, existingTracks: [french("fetched:42")] });
    expect(subtitleEntryNextVersion(entries[0]!, "en")?.fileId).toBe(43);
  });
});
