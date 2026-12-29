/**
 * @req PLAY-SUBGET-02[badger-mobile]
 * @req PLAY-SUBGET-05[badger-mobile]
 * @req PLAY-SUBGET-12[badger-mobile]
 * @req PLAY-SUBGET-18[badger-mobile]
 *
 * The steps of "Get subtitles" shared by the web UI's `SubtitleFetchFlow` and the phone's sheet and player overlay
 * (`useSubtitleFetchFlow` → `createSubtitleFetchFlow`).
 */
import { describe, expect, it } from "vitest";
import type { SubtitleFetchCandidate } from "../src/subtitleFetch";
import {
  createSubtitleFetchFlow,
  subtitleFetchEntryAction,
  subtitleFetchEntryLabel,
  subtitleFetchProgressLine,
  type SubtitleFetchFlowInput,
  type SubtitleFetchFlowState,
} from "../src/subtitleFetchFlow";
import { subtitleFetchCopy } from "../src/subtitleFetch";

const candidate = (over: Partial<SubtitleFetchCandidate>): SubtitleFetchCandidate => ({
  fileId: 1,
  language: "fr",
  release: "Sintel (2010) 1080p",
  fileName: "Sintel (2010) [1080p].srt",
  hearingImpaired: false,
  foreignPartsOnly: false,
  downloadCount: 10,
  ready: true,
  ...over,
});

const flowWith = (over: Partial<SubtitleFetchFlowInput>) => {
  const states: SubtitleFetchFlowState[] = [];
  const input: SubtitleFetchFlowInput = {
    uiLanguage: "en",
    libraryFileName: "Sintel (2010) [1080p].mkv",
    existingTracks: [],
    search: async () => ({ reachable: true, subtitles: [candidate({}), candidate({ fileId: 2, language: "de" })] }),
    store: async () => {},
    replace: async () => {},
    ...over,
  };
  const flow = createSubtitleFetchFlow(() => input, (state) => {
    states.push(state);
    console.log("[subtitle-fetch-flow] state", JSON.stringify({ step: state.step, ...("stage" in state ? { stage: state.stage } : {}) }));
  });
  return { flow, states, steps: () => states.map((s) => ("stage" in s ? `${s.step}:${s.stage}` : s.step)) };
};

describe("createSubtitleFetchFlow", () => {
  it("@req PLAY-SUBGET-05 looks first, then lists only the languages that exist", async () => {
    console.log("[PLAY-SUBGET-05] phase=search");
    const { flow, states, steps } = flowWith({});
    await flow.search();
    console.log("[PLAY-SUBGET-05] steps", steps());
    expect(steps()).toEqual(["looking", "list"]);
    const list = states[1];
    if (list?.step !== "list") throw new Error("no list");
    console.log("[PLAY-SUBGET-05] entries", list.entries.map((e) => e.languageTag));
    expect(list.entries.map((e) => e.languageTag).sort()).toEqual(["de", "fr"]);
  });

  it("@req PLAY-SUBGET-12 tells no subtitles apart from the service being unreachable", async () => {
    const none = flowWith({ search: async () => ({ reachable: true, subtitles: [] }) });
    await none.flow.search();
    const down = flowWith({ search: async () => ({ reachable: false, subtitles: [] }) });
    await down.flow.search();
    const rejects = flowWith({ search: async () => Promise.reject(new Error("subtitles_unavailable")) });
    await rejects.flow.search();
    console.log("[PLAY-SUBGET-12] steps", none.steps(), down.steps(), rejects.steps());
    expect(none.steps()).toEqual(["looking", "none"]);
    expect(down.steps()).toEqual(["looking", "unavailable"]);
    expect(rejects.steps()).toEqual(["looking", "unavailable"]);
  });

  it("@req PLAY-SUBGET-05 says what is happening while the pick is stored, then that it was added", async () => {
    const { flow, states, steps } = flowWith({
      store: async (_entry, report) => {
        report("downloading");
        report("saving");
      },
    });
    await flow.search();
    const list = states[1];
    if (list?.step !== "list") throw new Error("no list");
    const french = list.entries.find((e) => e.languageTag === "fr")!;
    const added = await flow.pick(french, list.entries);
    console.log("[PLAY-SUBGET-05] pick steps", steps(), "added", added);
    expect(added).toBe(true);
    expect(steps().slice(2)).toEqual(["progress:getting", "progress:downloading", "progress:saving", "added"]);
    const copy = subtitleFetchCopy("en");
    expect(subtitleFetchProgressLine(copy, french, "getting")).toContain(french.name);
    expect(subtitleFetchProgressLine(copy, french, "saving")).toBe(copy.saving);
  });

  it("@req PLAY-SUBGET-05 returns to the list with a message when storing fails", async () => {
    const { flow, states, steps } = flowWith({ store: async () => Promise.reject(new Error("upload failed")) });
    await flow.search();
    const list = states[1];
    if (list?.step !== "list") throw new Error("no list");
    expect(await flow.pick(list.entries[0]!, list.entries)).toBe(false);
    console.log("[PLAY-SUBGET-05] fail steps", steps());
    expect(steps().at(-1)).toBe("failed");
  });

  it("@req PLAY-SUBGET-18 never fetches a subtitle a second time: a fetched one asks to replace it instead", async () => {
    let stored = 0;
    const { flow, states } = flowWith({
      existingTracks: [{ id: "fr-1", language: "fr", label: "French", source: "fetched" }],
      search: async () => ({ reachable: true, subtitles: [candidate({}), candidate({ fileId: 3, downloadCount: 5 }), candidate({ fileId: 2, language: "de" })] }),
      store: async () => {
        stored += 1;
      },
    });
    await flow.search();
    const list = states[1];
    if (list?.step !== "list") throw new Error("no list");
    const french = list.entries.find((e) => e.languageTag === "fr")!;
    console.log("[PLAY-SUBGET-18] french", JSON.stringify({ already: french.already, action: subtitleFetchEntryAction(french) }));
    expect(french.already).toBe("fetched");
    expect(subtitleFetchEntryAction(french)).toBe("replace");
    expect(await flow.pick(french, list.entries)).toBe(false);
    expect(states.at(-1)?.step).toBe("confirm-replace");
    expect(stored).toBe(0);
  });

  it("@req PLAY-SUBGET-18 a subtitle that came with the file can be tried in another version, added beside it", async () => {
    const stored: string[] = [];
    const { flow, states } = flowWith({
      existingTracks: [{ language: "fr", label: "French", source: "upload" }],
      store: async (entry) => {
        stored.push(entry.trackName);
      },
    });
    await flow.search();
    const list = states[1];
    if (list?.step !== "list") throw new Error("no list");
    const french = list.entries.find((e) => e.languageTag === "fr")!;
    const label = subtitleFetchEntryLabel(subtitleFetchCopy("en"), french);
    console.log("[PLAY-SUBGET-18] french", JSON.stringify({ already: french.already, label, action: subtitleFetchEntryAction(french) }));
    expect(french.already).toBe("file");
    expect(label).toBe("♻ French · Try another version");
    expect(subtitleFetchEntryAction(french)).toBe("add");
    expect(await flow.pick(french, list.entries)).toBe(true);
    // The file's own "French" stays: the new one gets a free name.
    expect(stored).toEqual(["French 2"]);
  });

  it("@req PLAY-SUBGET-02 leaving mid-way aborts the store and never says added", async () => {
    let seen: AbortSignal | null = null;
    const gate = Promise.withResolvers<void>();
    const { flow, states, steps } = flowWith({
      store: (_entry, report, signal) => {
        seen = signal;
        report("downloading");
        return gate.promise;
      },
    });
    await flow.search();
    const list = states[1];
    if (list?.step !== "list") throw new Error("no list");
    const picking = flow.pick(list.entries[0]!, list.entries);
    console.log("[PLAY-SUBGET-02] phase=dispose mid-download", steps());
    flow.dispose();
    gate.resolve();
    const added = await picking;
    console.log("[PLAY-SUBGET-02] after dispose", steps(), "aborted", (seen as AbortSignal | null)?.aborted, "added", added);
    expect((seen as AbortSignal | null)?.aborted).toBe(true);
    expect(added).toBe(false);
    expect(steps()).not.toContain("added");
  });
});
