/**
 * @test-id BADGER-MOBILE-SUBGET-001
 * @level unit
 * @why "Get subtitles" on the phone: the search goes through the metadata service by catalog id only, the picked file is
 *   downloaded there, stored in the vault, added as a fetched track naming its file ("fetched:<fileId>") and
 *   remembered as the title's subtitle; the player then lists the new track after the session's own ones and loads it
 *   like any library subtitle. A fetched language is listed as "♻ … · Try another version" (PLAY-SUBGET-18): after a
 *   confirmation it stores the next file of the same entry under the same name, drops the old track and its file, and
 *   the player puts it in the old row.
 */
import { describe, expect, it } from "vitest";
import type { MediaDetails } from "@space/shared/libraryTypes";
import {
  ADDED_SUBTITLE_FILE_SOURCE,
  fetchedSubtitleSource,
  subtitleFetchCopy,
  UnreadableSubtitleFileError,
  type SubtitleFetchCandidate,
  type SubtitleFetchEntry,
} from "@space/shared/subtitleFetch";
import {
  createSubtitleFetchFlow,
  subtitleFetchEntryAction,
  subtitleFetchEntryLabel,
  subtitleFetchEntryNote,
  type SubtitleFetchFlowState,
} from "@space/shared/subtitleFetchFlow";
import { subtitlePickPatch } from "@space/shared/trackPrefs";
import type { SubtitleTrack } from "@space/mobile-mpv-playback";
import {
  checkSubtitleTimingPhone,
  storeSubtitleFilePhone,
  subtitleFetchPhoneInput,
  type FetchedSubtitleTrack,
} from "../src/lib/subtitleFetchStore";
import { fetchedSubtitleToPlayerTrack, replacePlayerSubtitle, withFetchedSubtitles } from "../src/lib/playback/fetchedSubtitles";

const log = (label: string, value: unknown) => console.info(`BADGER-MOBILE-SUBGET ${label}: ${JSON.stringify(value)}`);

const sintel = {
  id: "media-sintel",
  type: "movie",
  catalogId: 45745,
  episodes: [],
  files: [{ id: "file-sintel", filename: "Sintel (2010) [1080p].mkv", season: null, episode: null }],
  formats: [],
  subtitleTracks: [{ episodeId: null, language: "en", label: "English", source: "srt" }],
} as unknown as MediaDetails;

const setup = () => {
  const calls: unknown[] = [];
  const added: FetchedSubtitleTrack[] = [];
  const input = subtitleFetchPhoneInput({
    media: sintel,
    episodeId: null,
    uiLanguage: "en",
    client: {
      subtitles: async (request) => (calls.push(["search", request]), { results: [] }) as never,
      subtitleFile: async (fileId) => (calls.push(["download", fileId]), { format: "srt", content: "1\n" }) as never,
      search: async (type, query) => (calls.push(["titleSearch", type, query]), { results: [], page: 1, totalPages: 0 }),
    },
    actions: {
      uploadSubtitleContent: async (mediaId, episodeId, content, format) => (calls.push(["upload", mediaId, episodeId, content, format]), "obj/fr.srt"),
      addSubtitleTrack: async (track) => (calls.push(["addTrack", track]), "sub-new"),
      writeSetting: async (key, value) => void calls.push(["setting", key, value]),
      setTrackPrefs: async (mediaId, patch) => void calls.push(["prefs", mediaId, patch]),
      removeSubtitleTrack: async (trackId) => void calls.push(["removeTrack", trackId]),
      subtitleObjectInUse: async () => true,
      deleteStoredObjects: async (keys) => void calls.push(["delete", keys]),
    },
    onTrackAdded: (track) => added.push(track),
  });
  return { input, calls, added };
};
const noActions = {
  uploadSubtitleContent: async () => "",
  addSubtitleTrack: async () => "",
  writeSetting: async () => {},
  setTrackPrefs: async () => {},
  removeSubtitleTrack: async () => {},
  subtitleObjectInUse: async () => true,
  deleteStoredObjects: async () => {},
};

describe("subtitleFetchPhoneInput", () => {
  /** @req PLAY-SUBGET-03[badger-mobile] @req PLAY-SUBGET-14[badger-mobile] */
  it("searches the metadata service by catalog id only, ranking against the film's file", async () => {
    const { input, calls } = setup();
    expect(input?.libraryFileName).toBe("Sintel (2010) [1080p].mkv");
    expect(input?.existingTracks).toEqual([{ language: "en", label: "English", source: "srt" }]);
    await input!.search();
    expect(calls).toEqual([["search", { type: "movie", id: 45745 }]]);
  });

  it("is null for a show without a catalog id when no episode is playing (nothing to search by)", () => {
    const input = subtitleFetchPhoneInput({
      media: { ...sintel, type: "tv", catalogId: null } as MediaDetails,
      episodeId: null,
      uiLanguage: "en",
      client: { subtitles: async () => ({}) as never, subtitleFile: async () => ({}) as never, search: async () => ({}) as never },
      actions: noActions,
    });
    expect(input).toBeNull();
  });

  /** @req PLAY-SUBGET-19[badger-mobile] @req PLAY-SUBGET-07[badger-mobile] */
  it("downloads, stores in the vault, adds a track naming its file, hands it to the player and remembers it", async () => {
    const { input, calls, added } = setup();
    const entry = { language: "fr", trackName: "French", best: { fileId: 9 } } as unknown as SubtitleFetchEntry;
    const stages: string[] = [];
    await input!.store(entry, (stage) => stages.push(stage), new AbortController().signal);
    log("store calls", calls);
    expect(stages).toEqual(["downloading", "saving"]);
    expect(fetchedSubtitleSource(9)).toBe("fetched:9");
    expect(calls.slice(0, 4)).toEqual([
      ["download", 9],
      ["upload", "media-sintel", null, "1\n", "srt"],
      // No frame rate on either side: recorded unknown, so playback never retimes it (PLAY-SUBGET-26).
      ["setting", "subtitle_timing_v1:obj/fr.srt", "unknown"],
      ["addTrack", { mediaId: "media-sintel", episodeId: null, language: "fr", label: "French", objectKey: "obj/fr.srt", format: "srt", source: "fetched:9", pieces: null }],
    ]);
    const patch = subtitlePickPatch({ language: "fr", format: "srt", source: "fetched:9" });
    expect(patch).not.toBeNull();
    expect(calls[4]).toEqual(["prefs", "media-sintel", patch]);
    expect(added).toEqual([{ id: "sub-new", language: "fr", label: "French", objectKey: "obj/fr.srt", format: "srt", source: "fetched:9", pieces: null }]);
  });
});

describe("Get more subtitles for a title without a catalog id (PLAY-SUBGET-24)", () => {
  const untitled = { ...sintel, title: "Sintel", catalogId: null } as unknown as MediaDetails;
  const setupTitle = (results: Array<{ id: number; title: string; year: string | null }>) => {
    const calls: unknown[] = [];
    const input = subtitleFetchPhoneInput({
      media: untitled,
      episodeId: null,
      uiLanguage: "en",
      client: {
        subtitles: async (request) => (calls.push(["search", request]), { reachable: true, subtitles: [] }) as never,
        subtitleFile: async () => ({}) as never,
        search: async (type, query) => (calls.push(["titleSearch", type, query]), { results, page: 1, totalPages: 1 }) as never,
      },
      actions: noActions,
    });
    const states: SubtitleFetchFlowState[] = [];
    const flow = createSubtitleFetchFlow(() => input!, (state) => states.push(state));
    return { input, calls, states, flow };
  };

  /** @req PLAY-SUBGET-24[badger-mobile,badger-tv] @req PLAY-SUBGET-14[badger-mobile,badger-tv] */
  it("starts with the title step, then searches subtitles by the picked match's catalog id only", async () => {
    const { input, calls, states, flow } = setupTitle([
      { id: 45745, title: "Sintel", year: "2010" },
      { id: 1, title: "Sintel Remake", year: null },
    ]);
    expect(input?.findTitle?.query).toBe("Sintel");
    expect(input?.libraryFileName).toBe("Sintel (2010) [1080p].mkv");
    await flow.start();
    log("title step states", states);
    expect(states.at(-1)).toEqual({
      step: "title",
      query: "Sintel",
      matches: [
        { catalogId: 45745, title: "Sintel", year: "2010" },
        { catalogId: 1, title: "Sintel Remake", year: null },
      ],
    });
    await flow.search({ catalogId: 45745, title: "Sintel", year: "2010" });
    log("title search calls", calls);
    expect(calls).toEqual([
      ["titleSearch", "movie", "Sintel"],
      ["search", { type: "movie", id: 45745 }],
    ]);
    // The file name is never sent anywhere (PLAY-SUBGET-14).
    expect(JSON.stringify(calls)).not.toContain("1080p");
    expect(states.at(-1)?.step).toBe("none");
  });

  /** @req PLAY-SUBGET-24[badger-mobile,badger-tv] */
  it("a title the user types is looked up instead; nothing found keeps the title step with no matches", async () => {
    const { calls, states, flow } = setupTitle([]);
    await flow.findTitle("  Big Buck Bunny ");
    log("typed title states", states);
    expect(calls).toEqual([["titleSearch", "movie", "Big Buck Bunny"]]);
    expect(states.at(-1)).toEqual({ step: "title", query: "Big Buck Bunny", matches: [] });
  });
});

describe("Add a subtitle file on the phone (PLAY-SUBGET-23)", () => {
  const srt = "1\n00:00:01,000 --> 00:00:03,000\nBonjour\n";
  const setupFile = () => {
    const calls: unknown[] = [];
    const added: FetchedSubtitleTrack[] = [];
    const params = {
      media: sintel,
      episodeId: null,
      uiLanguage: "en",
      actions: {
        uploadSubtitleContent: async (mediaId: string, episodeId: string | null, content: string, format: string) => (
          calls.push(["upload", mediaId, episodeId, content, format]), "obj/added.srt"
        ),
        addSubtitleTrack: async (track: unknown) => (calls.push(["addTrack", track]), "sub-added"),
        writeSetting: async (key: string, value: string) => void calls.push(["setting", key, value]),
        setTrackPrefs: async (mediaId: string, patch: unknown) => void calls.push(["prefs", mediaId, patch]),
      },
      onTrackAdded: (track: FetchedSubtitleTrack) => added.push(track),
    };
    return { calls, added, params };
  };

  /** @req PLAY-SUBGET-23[badger-mobile] @req PLAY-TRACK-10[badger-mobile,badger-tv] */
  it("stores the file in the vault as an added-file track named after the file, hands it to the player and remembers it", async () => {
    const { calls, added, params } = setupFile();
    const stored = await storeSubtitleFilePhone({ name: "Sintel.fr.srt", content: srt }, params);
    log("added file calls", calls);
    expect(ADDED_SUBTITLE_FILE_SOURCE).toBe("added-file");
    expect(stored).toEqual({ language: "und", label: "Sintel.fr", format: "srt", source: "added-file" });
    expect(calls.slice(0, 3)).toEqual([
      ["upload", "media-sintel", null, srt, "srt"],
      // Its only 5-minute piece, stored in the same go.
      ["upload", "media-sintel", null, srt, "srt"],
      [
        "addTrack",
        {
          mediaId: "media-sintel",
          episodeId: null,
          language: "und",
          label: "Sintel.fr",
          objectKey: "obj/added.srt",
          format: "srt",
          source: "added-file",
          pieces: { version: 1, pieceSeconds: 300, sourceKey: "obj/added.srt", format: "srt", pieces: [{ index: 0, objectKey: "obj/added.srt", sizeBytes: srt.length }] },
        },
      ],
    ]);
    expect(added).toEqual([
      {
        id: "sub-added",
        language: "und",
        label: "Sintel.fr",
        objectKey: "obj/added.srt",
        format: "srt",
        source: "added-file",
        pieces: { version: 1, pieceSeconds: 300, sourceKey: "obj/added.srt", format: "srt", pieces: [{ index: 0, objectKey: "obj/added.srt", sizeBytes: srt.length }] },
      },
    ]);
    // The player switches it on like a fetched one: it joins the menu after the session's own tracks.
    const menu = withFetchedSubtitles([], [fetchedSubtitleToPlayerTrack(added[0]!)]);
    log("menu after add", menu.map((track) => [track.id, track.label]));
    expect(menu.map((track) => track.id)).toEqual(["sub-added"]);
  });

  /** @req PLAY-SUBGET-23[badger-mobile] */
  it("refuses a file that isn't a subtitle it can read, and stores nothing", async () => {
    const { calls, added, params } = setupFile();
    for (const file of [
      { name: "notes.txt", content: srt },
      { name: "broken.srt", content: "just some text" },
      { name: "movie.ass", content: "" },
    ]) {
      await expect(storeSubtitleFilePhone(file, params)).rejects.toBeInstanceOf(UnreadableSubtitleFileError);
    }
    log("unreadable calls", calls);
    expect(calls).toEqual([]);
    expect(added).toEqual([]);
  });
});

describe("fetched subtitles in the player menu", () => {
  /** @req PLAY-SUBGET-02[badger-mobile] */
  it("lists a fetched subtitle after the session's own, once, loaded from its stored file", () => {
    const fetched = fetchedSubtitleToPlayerTrack({
      id: "sub-new",
      language: "fr",
      label: "French",
      objectKey: "obj/fr.srt",
      format: "srt",
      source: "fetched:9",
      pieces: null,
    });
    // Text subtitles are the player's "vtt" kind, as for library rows; the source lets the menu offer another version.
    expect(fetched).toEqual({
      id: "sub-new",
      language: "fr",
      label: "French",
      isDefault: false,
      format: "vtt",
      encrypted: false,
      url: "obj/fr.srt",
      source: "fetched:9",
    });
    const base = [{ id: "sub-en", language: "en", label: "English" }] as unknown as SubtitleTrack[];
    expect(withFetchedSubtitles(base, [fetched]).map((t) => t.id)).toEqual(["sub-en", "sub-new"]);
    expect(withFetchedSubtitles([...base, fetched], [fetched]).map((t) => t.id)).toEqual(["sub-en", "sub-new"]);
    expect(withFetchedSubtitles(base, [])).toBe(base);
  });

  /** @req PLAY-SUBGET-07[badger-mobile] */
  it("puts another version in the old one's row, whether the old one came with the session or was fetched in it", () => {
    const track = (id: string, source: string) => ({ id, language: "es", label: "Spanish", source }) as unknown as SubtitleTrack;
    const base = [track("sub-en", "srt"), track("sub-es", "fetched:11")];

    // A session track replaced, then replaced again: one Spanish row, at the same index, holding the latest file.
    let state = replacePlayerSubtitle({ fetched: [], replaced: {} }, "sub-es", track("sub-es-2", "fetched:12"));
    state = replacePlayerSubtitle(state, "sub-es-2", track("sub-es-3", "fetched:13"));
    const menu = withFetchedSubtitles(base, state.fetched, state.replaced);
    log("menu after two replacements", menu.map((t) => ({ id: t.id, source: t.source })));
    expect(menu.map((t) => t.id)).toEqual(["sub-en", "sub-es-3"]);
    expect(state.replaced).toEqual({ "sub-es": track("sub-es-3", "fetched:13") });

    // A track fetched in this playback replaced: swapped in place in the fetched list.
    const fetchedState = replacePlayerSubtitle({ fetched: [track("sub-fr", "fetched:31")], replaced: {} }, "sub-fr", track("sub-fr-2", "fetched:32"));
    expect(withFetchedSubtitles(base, fetchedState.fetched, fetchedState.replaced).map((t) => t.id)).toEqual(["sub-en", "sub-es", "sub-fr-2"]);
  });
});

describe("Replacing a fetched subtitle from Get more subtitles… on the phone (PLAY-SUBGET-18, -07)", () => {
  const candidate = (fileId: number, over: Partial<SubtitleFetchCandidate> = {}): SubtitleFetchCandidate => ({
    fileId,
    language: "es",
    hearingImpaired: false,
    foreignPartsOnly: false,
    release: "Sintel (2010) 1080p",
    fileName: "Sintel.2010.srt",
    downloadCount: 1000 - fileId,
    ready: true,
    ...over,
  });

  // The library lists the fetched Spanish track with its stored file, next to the English one the copy came with.
  const withSpanish = {
    ...sintel,
    subtitleTracks: [
      { id: "sub-en", episodeId: null, language: "en", label: "English", source: "srt", objectKey: "obj/en.srt" },
      { id: "sub-es", episodeId: null, language: "es", label: "Spanish", source: "fetched:11", objectKey: "obj/es-1.srt" },
    ],
  } as unknown as MediaDetails;

  const setupReplace = (subtitles: SubtitleFetchCandidate[], inUse: string[] = []) => {
    const calls: unknown[] = [];
    const added: Array<[FetchedSubtitleTrack, string | null]> = [];
    const input = subtitleFetchPhoneInput({
      media: withSpanish,
      episodeId: null,
      uiLanguage: "en",
      client: {
        subtitles: async (request) => (calls.push(["search", request]), { reachable: true, subtitles }) as never,
        subtitleFile: async (fileId) => (calls.push(["download", fileId]), { format: "srt", content: `v${fileId}\n` }) as never,
        search: async () => ({ results: [], page: 1, totalPages: 0 }),
      },
      actions: {
        uploadSubtitleContent: async (mediaId, episodeId, content, format) => (calls.push(["upload", mediaId, episodeId, content, format]), "obj/es-2.srt"),
        addSubtitleTrack: async (track) => (calls.push(["addTrack", track]), "sub-es-2"),
        writeSetting: async (key, value) => void calls.push(["setting", key, value]),
        removeSubtitleTrack: async (trackId) => void calls.push(["removeTrack", trackId]),
        subtitleObjectInUse: async (key) => (calls.push(["inUse", key]), inUse.includes(key)),
        deleteStoredObjects: async (keys) => void calls.push(["delete", keys]),
        setTrackPrefs: async (mediaId, patch) => void calls.push(["prefs", mediaId, patch]),
      },
      onTrackAdded: (track, replacesId) => added.push([track, replacesId]),
    });
    expect(input).not.toBeNull();
    const states: SubtitleFetchFlowState[] = [];
    const flow = createSubtitleFetchFlow(() => input!, (state) => states.push(state));
    return { input: input!, calls, added, states, flow };
  };
  const listed = async (subtitles: SubtitleFetchCandidate[], inUse: string[] = []) => {
    const setup = setupReplace(subtitles, inUse);
    await setup.flow.search();
    const list = setup.states.at(-1);
    if (list?.step !== "list") throw new Error(`expected the list, got ${list?.step}`);
    const spanish = list.entries.find((entry) => entry.language === "es")!;
    const english = list.entries.find((entry) => entry.language === "en")!;
    return { ...setup, entries: list.entries, spanish, english };
  };

  /** @req PLAY-SUBGET-18[badger-mobile,badger-tv] */
  it("@req PLAY-SUBGET-18 lists the fetched language as ♻ … · Try another version, and a subtitle the copy came with greyed", async () => {
    const { input, entries, spanish, english, calls } = await listed([candidate(12), candidate(11), candidate(21, { language: "en" })]);
    const copy = subtitleFetchCopy("en");
    log("replace entries", entries.map((e) => ({ label: subtitleFetchEntryLabel(copy, e), note: subtitleFetchEntryNote(copy, e), action: subtitleFetchEntryAction(e) })));
    // The library's id and stored file reach the list, so the fetched one can be replaced from it.
    expect(input.existingTracks).toEqual([
      { id: "sub-en", language: "en", label: "English", source: "srt", objectKey: "obj/en.srt" },
      { id: "sub-es", language: "es", label: "Spanish", source: "fetched:11", objectKey: "obj/es-1.srt" },
    ]);
    expect(subtitleFetchEntryLabel(copy, spanish)).toBe("♻ Spanish · Try another version");
    expect(subtitleFetchEntryAction(spanish)).toBe("replace");
    expect(subtitleFetchEntryNote(copy, spanish)).toBeNull();
    expect(spanish.replaces).toEqual({ id: "sub-es", language: "es", label: "Spanish", source: "fetched:11", objectKey: "obj/es-1.srt", pieces: null });
    expect(subtitleFetchEntryLabel(copy, english)).toBe("English");
    expect(subtitleFetchEntryAction(english)).toBeNull();
    expect(subtitleFetchEntryNote(copy, english)).toBe("Already in your media library");
    expect(calls).toEqual([["search", { type: "movie", id: 45745 }]]);
  });

  /** @req PLAY-SUBGET-18[badger-mobile,badger-tv] @req PLAY-SUBGET-07[badger-mobile,badger-tv] */
  it("@req PLAY-SUBGET-18 Replace it stores the next file under the same name, drops the old track and file, and the player shows it in its row", async () => {
    const { flow, states, spanish, entries, calls, added } = await listed([candidate(12), candidate(11), candidate(31, { language: "fr" })]);
    expect(await flow.pick(spanish, entries)).toBe(false);
    expect(states.at(-1)).toEqual({ step: "confirm-replace", entry: spanish, entries });
    // Nothing is downloaded before the confirmation.
    expect(calls).toHaveLength(1);

    expect(await flow.confirmReplace()).toBe(true);
    log("replace calls", calls);
    expect(states.slice(-3).map((s) => (s.step === "progress" ? `progress:${s.stage}` : s.step))).toEqual(["progress:downloading", "progress:saving", "replaced"]);
    expect(states.at(-1)).toEqual({ step: "replaced", entry: { ...spanish, trackName: "Spanish", best: candidate(12) } });
    expect(calls.slice(1, 7)).toEqual([
      ["download", 12],
      ["upload", "media-sintel", null, "v12\n", "srt"],
      ["setting", "subtitle_timing_v1:obj/es-2.srt", "unknown"],
      ["addTrack", { mediaId: "media-sintel", episodeId: null, language: "es", label: "Spanish", objectKey: "obj/es-2.srt", format: "srt", source: "fetched:12", pieces: null }],
      ["removeTrack", "sub-es"],
      ["inUse", "obj/es-1.srt"],
    ]);
    // The old file is deleted once no track names it (no leak like #2449).
    expect(calls[7]).toEqual(["delete", ["obj/es-1.srt"]]);
    expect(calls[8]).toEqual(["prefs", "media-sintel", subtitlePickPatch({ language: "es", format: "srt", source: "fetched:12" })]);
    // The player is told which track the new one replaces.
    expect(added).toEqual([[{ id: "sub-es-2", language: "es", label: "Spanish", objectKey: "obj/es-2.srt", format: "srt", source: "fetched:12", pieces: null }, "sub-es"]]);

    // What PlayerScreen does with it on close: the old row now holds the new track, nothing else changes.
    const base = [
      { id: "sub-en", language: "en", label: "English", source: "srt" },
      { id: "sub-es", language: "es", label: "Spanish", source: "fetched:11" },
    ] as unknown as SubtitleTrack[];
    const state = replacePlayerSubtitle({ fetched: [], replaced: {} }, added[0]![1]!, fetchedSubtitleToPlayerTrack(added[0]![0]));
    expect(withFetchedSubtitles(base, state.fetched, state.replaced).map((t) => [t.id, t.label, t.source])).toEqual([
      ["sub-en", "English", "srt"],
      ["sub-es-2", "Spanish", "fetched:12"],
    ]);
  });

  /** @req PLAY-SUBGET-18[badger-mobile,badger-tv] */
  it("@req PLAY-SUBGET-18 Keep the current one goes back to the list with nothing downloaded or changed", async () => {
    const { flow, states, spanish, entries, calls, added } = await listed([candidate(12), candidate(11)]);
    await flow.pick(spanish, entries);
    flow.cancelReplace();
    expect(states.at(-1)).toEqual({ step: "list", entries });
    expect(await flow.confirmReplace()).toBe(false);
    expect(calls).toEqual([["search", { type: "movie", id: 45745 }]]);
    expect(added).toEqual([]);
  });

  /** @req PLAY-SUBGET-18[badger-mobile,badger-tv] */
  it("@req PLAY-SUBGET-18 says none is left when the track holds the last file, and changes nothing", async () => {
    const { flow, states, spanish, entries, calls, added } = await listed([candidate(11), candidate(31, { language: "fr" })]);
    expect(await flow.pick(spanish, entries)).toBe(false);
    expect(states.at(-1)).toEqual({ step: "none-left", entry: spanish, entries });
    expect(calls).toEqual([["search", { type: "movie", id: 45745 }]]);
    expect(added).toEqual([]);
  });

  /** @req PLAY-SUBGET-18[badger-mobile,badger-tv] */
  it("@req PLAY-SUBGET-18 a failed download says so above the list and keeps the old track and file", async () => {
    const setup = setupReplace([candidate(12), candidate(11)]);
    const input = { ...setup.input, replace: async () => Promise.reject(new Error("download_failed")) };
    const states: SubtitleFetchFlowState[] = [];
    const flow = createSubtitleFetchFlow(() => input, (state) => states.push(state));
    await flow.search();
    const list = states.at(-1) as Extract<SubtitleFetchFlowState, { step: "list" }>;
    const spanish = list.entries.find((entry) => entry.language === "es")!;
    await flow.pick(spanish, list.entries);
    expect(await flow.confirmReplace()).toBe(false);
    expect(states.at(-1)).toEqual({ step: "replace-failed", entry: spanish, entries: list.entries });
    expect(setup.calls.filter((call) => ["removeTrack", "delete"].includes((call as string[])[0]!))).toEqual([]);
  });

  /** @req PLAY-SUBGET-18[badger-mobile,badger-tv] @req PLAY-SUBGET-07[badger-mobile,badger-tv] */
  it("@req PLAY-SUBGET-18 keeps the old file while another track still names it", async () => {
    const { flow, spanish, entries, calls } = await listed([candidate(12), candidate(11)], ["obj/es-1.srt"]);
    await flow.pick(spanish, entries);
    expect(await flow.confirmReplace()).toBe(true);
    expect(calls).toContainEqual(["removeTrack", "sub-es"]);
    expect(calls).toContainEqual(["inUse", "obj/es-1.srt"]);
    expect(calls.filter((call) => (call as string[])[0] === "delete")).toEqual([]);
  });
});

describe("playing a subtitle fetched earlier on the phone (PLAY-SUBGET-26)", () => {
  // Nadège's case: a 25 fps episode copy, an English subtitle fetched before retiming, its file tagged 23.976.
  // Each test its own stored file: a played file is checked once per session.
  const episode = (objectKey: string) => ({
    ...sintel,
    files: [{ id: "file-sintel", filename: "Sintel (2010) [1080p].mkv", season: null, episode: null, frameRate: 25 }],
    formats: [{ fileId: "file-sintel", isSource: true, durationSeconds: 1206 }],
    subtitleTracks: [
      ...sintel.subtitleTracks,
      { id: "sub-old", episodeId: null, language: "en", label: "English (fetched)", source: "fetched:77", objectKey, format: "srt" },
    ],
  }) as unknown as MediaDetails;

  const play = async (objectKey: string, settings: Record<string, string>, trackId = "sub-old") => {
    const calls: unknown[] = [];
    const replaced = await checkSubtitleTimingPhone({
      media: episode(objectKey),
      episodeId: null,
      trackId,
      readContent: async (key) => (calls.push(["read", key]), "1\n00:20:00,000 --> 00:20:01,000\nNine-Nine!\n"),
      client: {
        subtitles: async () => ({ reachable: true, subtitles: [{ fileId: 77, fps: 23.976 }] }) as never,
        subtitleFile: async () => ({}) as never,
      },
      actions: {
        readSetting: async (key) => settings[key] ?? null,
        writeSetting: async (key, value) => void calls.push(["setting", key, value]),
        uploadSubtitleContent: async (_mediaId, _episodeId, content, format) => (calls.push(["upload", content, format]), "obj/retimed.srt"),
        addSubtitleTrack: async (track) => (calls.push(["addTrack", track]), "sub-retimed"),
        removeSubtitleTrack: async (id) => void calls.push(["removeTrack", id]),
        subtitleObjectInUse: async () => false,
        deleteStoredObjects: async (keys) => void calls.push(["delete", keys]),
        setTrackPrefs: async () => void calls.push(["prefs"]),
      },
    });
    return { replaced, calls };
  };

  /** @req PLAY-SUBGET-26[badger-mobile] */
  it("stores the subtitle retimed to the episode's speed in place of the old one, and the player gets the copy", async () => {
    const { replaced, calls } = await play("obj/old.srt", {});
    expect(calls).toEqual([
      ["read", "obj/old.srt"],
      ["upload", "1\n00:19:10,849 --> 00:19:11,808\nNine-Nine!\n", "srt"],
      // The copy's only 5-minute piece (PLAY-TRACK-10).
      ["upload", "1\n00:19:10,849 --> 00:19:11,808\nNine-Nine!\n", "srt"],
      ["setting", "subtitle_timing_v1:obj/retimed.srt", "25"],
      [
        "addTrack",
        {
          mediaId: "media-sintel",
          episodeId: null,
          language: "en",
          label: "English (fetched)",
          objectKey: "obj/retimed.srt",
          format: "srt",
          source: "fetched:77",
          pieces: { version: 1, pieceSeconds: 300, sourceKey: "obj/retimed.srt", format: "srt", pieces: [{ index: 3, objectKey: "obj/retimed.srt", sizeBytes: 43 }] },
        },
      ],
      ["removeTrack", "sub-old"],
      ["delete", ["obj/old.srt"]],
    ]);
    expect(replaced).toEqual({
      id: "sub-retimed",
      language: "en",
      label: "English (fetched)",
      objectKey: "obj/retimed.srt",
      format: "srt",
      source: "fetched:77",
      pieces: { version: 1, pieceSeconds: 300, sourceKey: "obj/retimed.srt", format: "srt", pieces: [{ index: 3, objectKey: "obj/retimed.srt", sizeBytes: 43 }] },
    });
  });

  /** @req PLAY-SUBGET-26[badger-mobile] */
  it("leaves a subtitle already recorded at the episode's speed, and one not fetched online, as stored", async () => {
    expect(await play("obj/marked.srt", { "subtitle_timing_v1:obj/marked.srt": "25" })).toEqual({ replaced: null, calls: [] });
    expect((await play("obj/other.srt", {}, "missing-track")).replaced).toBeNull();
  });
});
