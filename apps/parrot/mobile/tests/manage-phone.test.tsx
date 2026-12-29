/**
 * @test-id PARROT-MOBILE-MANAGE-001
 * @level unit
 * @req PAR-META-16[parrot]
 * @req PAR-META-18[parrot]
 * @req PAR-LYR-05[parrot]
 * @req PAR-META-20[parrot]
 * @req PAR-LIB-03[parrot]
 * @req PAR-META-31[parrot]
 * @req PAR-FIELD-01[parrot]
 * @req PAR-FIELD-02[parrot]
 * @why The phone's Edit and Delete do what the desktop's do. Edit opens the form filled with the library's details and
 *   saves the typed ones as one library change. Chris 2026-11-16: the form looks things up on its own, like Badger's
 *   intro lookup, and there is no separate "fetch" action any more. Chris 2026-11-20 (PAR-META-18): "Look it up again"
 *   is gone; the fields that name something autocomplete together. With "Pinkin Park" (typo) and "Numb" standing,
 *   typing "mete" in Album lists Meteora by Linkin Park first under "Fits this song", tagged "in your library", the
 *   lookup's answers after the library's and "Only “mete”" below; while our music library is still being asked a
 *   shimmer row says "Still asking…" (PAR-META-20: never "nothing found"), and a failed ask says why in one line while
 *   the library's results stay. Picking fills every field it knows, each changed one marked with its old value struck
 *   through and a ↺ to put it back, under "Filled in from Meteora" with Undo; nothing is saved before Save. The Lyrics
 *   section (PAR-LYR-05) reads the song's words as the form opens, asks at once for a song never looked up, shimmers
 *   while it waits, then shows the first lines, or "No lyrics found" / the failure with "Search again"; an album counts
 *   its songs with words and offers "Look for the missing ones". Delete asks first, naming how many songs go, deletes
 *   only on yes, and says why when it could not. The real ManageProvider and its lookups hook are mounted against a
 *   mocked React Native; the ranking (@space/parrot-core editSuggest) is the real one, the library and the lookup
 *   service are canned.
 * @covers apps/parrot/mobile/src/state/manage.tsx
 * @covers apps/parrot/mobile/src/state/editLookups.ts
 */
import React from "react";
import { act, create, type ReactTestRenderer, type ReactTestInstance } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import { encodeParrotSongFieldValue, parrotDayOf, type ParrotSongFieldLibrary } from "@space/parrot-core";
import { COVER_MAX_BYTES } from "@space/shared/coverPicture";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-MANAGE-001] phase=${phase}`, JSON.stringify(detail));

type AlertButton = { text: string; style?: string; onPress?: () => void };

type FakeLyrics = { synced: null; plain: string | null; fetched: boolean; notFound?: boolean } | null;

const fake = vi.hoisted(() => ({
  calls: [] as string[],
  alerts: [] as { title: string; body: string; buttons: AlertButton[] }[],
  editValues: null as unknown,
  /** The library the autocomplete ranks against. */
  suggestLibrary: null as unknown,
  /** The lookup's `musicSuggest` answer: a value, a promise of one, or an Error that fails it. */
  suggestAnswer: null as unknown,
  /** Every `musicSuggest` question, in order. */
  suggestAsked: [] as unknown[],
  /** Covers asked for a pick, by lookup id. */
  coversAsked: [] as string[],
  deleteError: null as Error | null,
  saveError: null as Error | null,
  trackCount: 0,
  /** Each song's lyrics row as the library reads it (absent: never looked up). */
  lyrics: {} as Record<string, FakeLyrics>,
  /** What a lyrics lookup finds per song (absent: none); an Error fails it. */
  lyricsFound: {} as Record<string, string | Error>,
  /** Songs asked for lyrics, in order. */
  lyricsAsked: [] as string[],
  /** While set, lyrics lookups wait for it. */
  lyricsGate: null as Promise<void> | null,
  /** The artist form's values (PAR-META-31); null: the artist is gone. */
  artistValues: null as unknown,
  /** What the gallery hands back on the next pick, and every option set it was opened with. */
  picked: { assets: [] } as unknown,
  pickerOptions: [] as unknown[],
  albumTracks: [] as string[],
  /** The user's own fields and each song's tempo and values (PAR-FIELD-01, PAR-FIELD-02). */
  songFields: { defs: [], songs: new Map() } as ParrotSongFieldLibrary,
  /** Every target the form saved, as sent. */
  saved: [] as unknown[],
}));

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    Alert: { alert: (title: string, body: string, buttons: AlertButton[]) => void fake.alerts.push({ title, body, buttons }) },
    Image: host("Image"),
    // The form keeps above the keyboard through the shared KeyboardAvoidingForm (an Android 16 phone here).
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: "android", Version: 36 },
    // A closed Modal draws nothing, as on the phone.
    Modal: (props: { visible: boolean; children?: React.ReactNode }) => (props.visible ? react.createElement("Modal", props, props.children) : null),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
    Text: host("Text"),
    TextInput: host("TextInput"),
    View: host("View"),
  };
});
vi.mock("lucide-react-native", () => ({ ChevronDown: () => null, ImagePlus: () => null, Plus: () => null, RotateCcw: () => null, RotateCw: () => null }));
vi.mock("react-native-image-picker", () => ({
  launchImageLibrary: async (options: unknown) => {
    fake.pickerOptions.push(options);
    return fake.picked;
  },
}));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, values: Record<string, unknown> = {}) => {
      const text = key.startsWith("shell.") ? ((SHELL_EN as Record<string, string>)[key.slice("shell.".length)] ?? key) : key;
      return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
    },
  }),
}));
vi.mock("@space/mobile-shell/components", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    MobileNoticeBanner: ({ message, tone }: { message: string; tone: string }) => `${tone}:${message}`,
    MobileSkeletonPulse: (props: Record<string, unknown>) => react.createElement("Shimmer", props),
  };
});
vi.mock("@space/mobile-shell/render-boundary", () => ({ MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("../src/screens/art", () => ({ ParrotArt: () => null }));
vi.mock("../src/theme", () => ({ colors: { textMuted: "#888", accent: "#0f0" }, spacing: { xs: 2, sm: 4, md: 8, lg: 16 } }));
vi.mock("../src/lib/lookup", () => ({
  lookupClient: async () => ({
    musicSuggest: async (question: unknown) => {
      fake.suggestAsked.push(question);
      const answer = await fake.suggestAnswer;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  }),
}));
vi.mock("../src/lib/library", async () => {
  const { createParrotLyricsPending } = await vi.importActual<typeof import("@space/parrot-core")>("@space/parrot-core");
  return {
  getEditValues: async (target: { kind: string; id: string }) => {
    fake.calls.push(`values:${target.kind}:${target.id}`);
    return fake.editValues;
  },
  getArtistEditValues: async (artistId: string) => {
    fake.calls.push(`artist-values:${artistId}`);
    return fake.artistValues;
  },
  editDetails: async (target: unknown, cover: unknown) => {
    fake.calls.push(`save:${JSON.stringify(target)}:cover=${cover ? "yes" : "no"}`);
    fake.saved.push(target);
    if (fake.saveError) throw fake.saveError;
    return 9;
  },
  readSuggestLibrary: async () => {
    fake.calls.push("suggest-library");
    return fake.suggestLibrary;
  },
  fetchSuggestionCover: async (coverId: string) => {
    fake.coversAsked.push(coverId);
    return { kind: "file", bytes: new Uint8Array([7, 7, 7]), mime: "image/jpeg" };
  },
  previewDelete: async (target: { kind: string; id: string }) => {
    fake.calls.push(`preview:${target.kind}:${target.id}`);
    return { trackCount: fake.trackCount, albumCount: 1 };
  },
  deleteFromLibrary: async (target: { kind: string; id: string }) => {
    fake.calls.push(`delete:${target.kind}:${target.id}`);
    if (fake.deleteError) throw fake.deleteError;
    return 10;
  },
  readTrackLyrics: async (trackId: string) => fake.lyrics[trackId] ?? null,
  fetchTrackLyrics: async (trackId: string) => {
    fake.lyricsAsked.push(trackId);
    if (fake.lyricsGate) await fake.lyricsGate;
    const found = fake.lyricsFound[trackId];
    if (found instanceof Error) throw found;
    fake.lyrics[trackId] = found ? { synced: null, plain: found, fetched: true } : { synced: null, plain: null, fetched: true, notFound: true };
    return { outcome: found ? "found" : "none", lyrics: fake.lyrics[trackId] };
  },
  lyricsPending: createParrotLyricsPending(),
  listAlbumTracks: async () => fake.albumTracks.map((id) => ({ id })),
  listSongFields: async () => fake.songFields,
  };
});
vi.mock("../src/state/session", () => ({
  useSession: () => ({
    library: { version: 1 },
    changeLibrary: async (what: string, change: () => Promise<number>) => {
      fake.calls.push(`change:${what}`);
      return change();
    },
  }),
}));

import { ManageProvider, useManage, type Manage } from "../src/state/manage";
import { SUGGEST_ASK_DELAY_MS } from "../src/state/editLookups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MELTWAY = { kind: "album" as const, id: "al-meltway", title: "meltway", coverKey: null };
const NOOK = { kind: "track" as const, id: "tr-nook", title: "Nook" };
const meltwayAsTagged = { kind: "album", edit: { title: "meltway", albumArtist: "linnet park", year: null, genre: "Rock" } };

// Chris's example (PAR-META-18): the song as tagged, artist with a typo, on a live album.
const NUMB = { kind: "track" as const, id: "tr-numb-live", title: "Numb" };
const numbAsTagged = { kind: "track", edit: { title: "Numb", artist: "Pinkin Park", album: "Live in Texas", number: 5, disc: 1, year: null, genre: "Nu metal" } };
const suggestLibrary = {
  artists: [
    { id: "ar-lp", name: "Linkin Park" },
    { id: "ar-pinkin", name: "Pinkin Park" },
    { id: "ar-bonobo", name: "Bonobo" },
  ],
  albums: [
    { id: "al-meteora", title: "Meteora", artist: "Linkin Park", year: 2003, kind: "studio", musicId: "rg-meteora" },
    { id: "al-live", title: "Live in Texas", artist: "Pinkin Park", year: null, kind: "live", musicId: null },
    { id: "al-shower", title: "Meteor Shower", artist: "Bonobo", year: 2019, kind: "studio", musicId: null },
  ],
  tracks: [
    { id: "tr-numb", title: "Numb", artist: "Linkin Park", albumId: "al-meteora", album: "Meteora", number: 13, disc: 1, year: 2003 },
    { id: "tr-numb-live", title: "Numb", artist: "Pinkin Park", albumId: "al-live", album: "Live in Texas", number: 5, disc: 1, year: null },
    { id: "tr-kiara", title: "Kiara", artist: "Bonobo", albumId: "al-shower", album: "Meteor Shower", number: 2, disc: 1, year: 2019 },
  ],
};
// What our music library answers for "mete" (canned `music_suggest` results).
const meteAnswer = {
  results: [
    {
      kind: "song",
      artist: { id: "mb-lp", name: "Linkin Park" },
      album: { id: "rg-meteora-20", title: "Meteora 20th Anniversary Edition", year: 2023, kind: "studio", trackNumber: 13, disc: 1 },
      song: { id: "rec-numb", title: "Numb", durationMs: 185000 },
      fits: { title: true, artist: true, album: true },
    },
    {
      kind: "album",
      artist: { id: "mb-yy", name: "Years & Years" },
      album: { id: "rg-meteorite", title: "Meteorite", year: 2015, kind: "studio", trackNumber: null, disc: null },
      song: null,
      fits: { title: false, artist: false, album: true },
    },
  ],
};

let manage: Manage | null = null;
const Grab = () => {
  manage = useManage();
  return null;
};

let tree: ReactTestRenderer;
const flush = async () => {
  for (let tick = 0; tick < 5; tick += 1) await act(async () => undefined);
};
const byTestId = (id: string): ReactTestInstance[] => tree.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const one = (id: string) => {
  const found = byTestId(id);
  expect(found, id).toHaveLength(1);
  return found[0];
};
const texts = () =>
  tree.root
    // The mocked react-native renders `Text` as a host element named "Text", which React's ElementType does not list.
    .findAll((node) => (node.type as string) === "Text")
    .map((node) => node.props.children)
    .flat()
    .filter((child): child is string => typeof child === "string");
const type = async (field: string, value: string) => act(async () => one(`manage-field-${field}`).props.onChangeText(value));
const press = async (id: string) => {
  await act(async () => one(id).props.onPress());
  await flush();
};
/** The suggestion rows of one section as "name | tag | about". */
const rows = (section: string) =>
  byTestId(section).flatMap((view) =>
    view
      .findAll((node) => node.props.testID === "manage-suggest-row" && typeof node.type === "string")
      .map((row) =>
        row
          .findAll((node) => (node.type as string) === "Text")
          .map((node) => node.props.children)
          .join(" | ")
      )
  );
/** Taps the suggestion named `name`. */
const pick = async (name: string) => {
  const row = byTestId("manage-suggest-row").find((node) => String(node.props.accessibilityLabel).startsWith(`${name},`));
  expect(row, name).toBeDefined();
  await act(async () => row!.props.onPress());
  await flush();
};
/** Waits out the typing pause after which our music library is asked. */
const pause = () =>
  act(async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, SUGGEST_ASK_DELAY_MS + 50);
    await promise;
  });

beforeEach(async () => {
  Object.assign(fake, {
    calls: [],
    alerts: [],
    editValues: meltwayAsTagged,
    suggestLibrary,
    suggestAnswer: meteAnswer,
    suggestAsked: [],
    coversAsked: [],
    deleteError: null,
    saveError: null,
    trackCount: 13,
    lyrics: { "tr-nook": { synced: null, plain: "I left the porch light on for you", fetched: true } },
    lyricsFound: {},
    lyricsAsked: [],
    lyricsGate: null,
    albumTracks: [],
    songFields: { defs: [], songs: new Map() },
    saved: [],
    artistValues: { name: "Adele", pictureObjectKey: "pictures/adele-thumb" },
    picked: { assets: [] },
    pickerOptions: [],
  });
  await act(async () => {
    tree = create(
      <ManageProvider>
        <Grab />
      </ManageProvider>
    );
  });
});
afterEach(() => {
  vi.useRealTimers();
  return act(() => tree.unmount());
});

describe("PARROT-MOBILE-MANAGE-001 edit, look up, lyrics and delete on the phone", () => {
  it("PAR-META-16: Edit opens the form with the library's details and saves the typed ones", async () => {
    log("start", { case: "edit" });
    expect(byTestId("manage-edit-dialog")).toHaveLength(0);
    await act(async () => manage!.edit(MELTWAY));
    await flush();
    one("manage-edit-dialog");
    expect(texts()).toContain(SHELL_EN["manage.editTitle.album"]);
    expect(one("manage-field-title").props.value).toBe("meltway");
    expect(one("manage-field-artist").props.value).toBe("linnet park");
    expect(one("manage-field-year").props.value).toBe("");
    expect(byTestId("manage-field-number")).toHaveLength(0); // an album has no track number
    one("manage-cover-pick");
    await type("title", "Meltway");
    await type("artist", "Linnet Park");
    await type("year", "2003");
    expect(texts()).toContain(SHELL_EN["manage.save"]);
    await press("manage-edit-submit");
    log("saved", { calls: fake.calls });
    expect(fake.calls).toEqual([
      "values:album:al-meltway",
      "suggest-library", // typing in Title reads the library for its suggestions, once
      "change:edit",
      `save:${JSON.stringify({ kind: "album", id: "al-meltway", edit: { title: "Meltway", albumArtist: "Linnet Park", year: 2003, genre: "Rock" } })}:cover=no`,
    ]);
    expect(byTestId("manage-edit-dialog")).toHaveLength(0);
    log("done", { case: "edit" });
  });

  it("PAR-META-16: a song's form has its album, track and disc number, and an empty title cannot be saved", async () => {
    log("start", { case: "edit-track" });
    fake.editValues = { kind: "track", edit: { title: "Nook", artist: "linnet park", album: "meltway", number: 13, disc: 1, year: null, genre: null } };
    await act(async () => manage!.edit(NOOK));
    await flush();
    expect(texts()).toContain(SHELL_EN["manage.editTitle.track"]);
    expect(one("manage-field-album").props.value).toBe("meltway");
    expect(one("manage-field-number").props.value).toBe("13");
    expect(one("manage-field-disc").props.value).toBe("1");
    expect(byTestId("manage-cover-pick")).toHaveLength(0);
    await type("title", "  ");
    expect(one("manage-edit-submit").props.disabled).toBe(true);
    await press("manage-edit-cancel");
    expect(byTestId("manage-edit-dialog")).toHaveLength(0);
    expect(fake.calls.filter((call) => call.startsWith("save"))).toEqual([]);
    log("done", { case: "edit-track", calls: fake.calls });
  });

  it("PAR-META-16: a failed save keeps the form open and says why", async () => {
    log("start", { case: "edit-fails" });
    fake.saveError = new Error("library_db_conflict");
    await act(async () => manage!.edit(MELTWAY));
    await flush();
    await press("manage-edit-submit");
    one("manage-edit-dialog");
    expect(one("manage-edit-error").props.children).toBe("Could not save: library_db_conflict");
    log("done", { case: "edit-fails" });
  });

  it("PAR-META-18 / PAR-META-20: typing “mete” in Album lists Meteora by Linkin Park first, the library's at once, the lookup's after asking", async () => {
    log("start", { case: "suggest-mete" });
    fake.editValues = numbAsTagged;
    await act(async () => manage!.edit(NUMB));
    await flush();
    expect(byTestId("manage-look-up")).toHaveLength(0); // "Look it up again" is gone
    expect(byTestId("manage-suggest")).toHaveLength(0); // no list before typing
    const answer = Promise.withResolvers<unknown>();
    fake.suggestAnswer = answer.promise;
    // Typed letter by letter: one question for the pause, never one per letter. The clock is the test's own, so a slow
    // host cannot stretch the gap between two letters past the pause and ask for "m" (quick-checks run 78911).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (const text of ["m", "me", "met", "mete"]) {
      await type("album", text);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SUGGEST_ASK_DELAY_MS - 50);
      });
    }
    await flush();
    log("library", { fits: rows("manage-suggest-fits"), only: rows("manage-suggest-only") });
    expect(fake.suggestAsked).toEqual([]);
    expect(rows("manage-suggest-fits")[0]).toBe(`Meteora | ${SHELL_EN["manage.suggestInLibrary"]} | Linkin Park · 2003 · “Numb” is track 13`);
    expect(texts()).toContain(SHELL_EN["manage.suggestFits"]);
    expect(texts()).toContain("Only “mete”");
    expect(rows("manage-suggest-only")).toEqual([`Meteor Shower | ${SHELL_EN["manage.suggestInLibrary"]} | Bonobo · 2019`]);
    const meteoraDots = one("manage-suggest-fits").findAll((node) => node.props.testID === "manage-suggest-dots" && typeof node.type === "string")[0];
    expect(meteoraDots.props.accessibilityLabel).toBe("Fits: Title, Artist, Album");
    // Still asking: a shimmer row, never "nothing found".
    one("manage-suggest-asking");
    expect(texts()).toContain(SHELL_EN["manage.suggestStillAsking"]);
    expect(byTestId("manage-suggest-failed")).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    vi.useRealTimers();
    log("asked", { asked: fake.suggestAsked });
    expect(fake.suggestAsked).toEqual([{ field: "album", text: "mete", title: "Numb", artist: "Pinkin Park" }]);
    one("manage-suggest-asking");
    await act(async () => answer.resolve(meteAnswer));
    await flush();
    log("answered", { fits: rows("manage-suggest-fits"), only: rows("manage-suggest-only") });
    expect(byTestId("manage-suggest-asking")).toHaveLength(0);
    expect(rows("manage-suggest-fits")).toEqual([
      `Meteora | ${SHELL_EN["manage.suggestInLibrary"]} | Linkin Park · 2003 · “Numb” is track 13`,
      "Meteora 20th Anniversary Edition | Linkin Park · 2023 · “Numb” is track 13",
    ]);
    expect(rows("manage-suggest-only")).toEqual([`Meteor Shower | ${SHELL_EN["manage.suggestInLibrary"]} | Bonobo · 2019`, "Meteorite | Years & Years · 2015"]);
    expect(fake.suggestAsked).toHaveLength(1);
    log("done", { case: "suggest-mete" });
  });

  it("PAR-META-18: picking Meteora fills every field it knows, marked with the old value and ↺; Undo puts the form back; Save saves", async () => {
    log("start", { case: "suggest-pick" });
    fake.editValues = numbAsTagged;
    await act(async () => manage!.edit(NUMB));
    await flush();
    await type("album", "mete");
    await pause();
    await flush();
    await pick("Meteora");
    const values = () => Object.fromEntries(["title", "artist", "album", "number", "disc", "year", "genre"].map((key) => [key, one(`manage-field-${key}`).props.value]));
    log("picked", values());
    expect(values()).toEqual({ title: "Numb", artist: "Linkin Park", album: "Meteora", number: "13", disc: "1", year: "2003", genre: "Nu metal" });
    expect(byTestId("manage-suggest")).toHaveLength(0); // the list closes on a pick
    expect(one("manage-suggest-filled-note").props.children).toBe("Filled in from Meteora. Nothing changes until you save.");
    for (const [key, was] of [["artist", "Pinkin Park"], ["album", "Live in Texas"], ["number", "5"], ["year", ""]]) {
      one(`manage-changed-${key}`);
      expect(one(`manage-was-${key}`).props.children).toBe(was);
    }
    for (const key of ["title", "disc", "genre"]) expect(byTestId(`manage-changed-${key}`)).toHaveLength(0);
    expect(one("manage-restore-artist").props.accessibilityLabel).toBe("Put back “Pinkin Park”");
    expect(fake.calls.filter((call) => call.startsWith("save") || call.startsWith("change"))).toEqual([]); // nothing saved
    // ↺ puts one field back.
    await press("manage-restore-artist");
    expect(one("manage-field-artist").props.value).toBe("Pinkin Park");
    expect(byTestId("manage-changed-artist")).toHaveLength(0);
    one("manage-changed-album");
    // Undo puts the whole form back as it was just before the pick.
    await press("manage-suggest-undo");
    log("undone", values());
    expect(values()).toEqual({ title: "Numb", artist: "Pinkin Park", album: "mete", number: "5", disc: "1", year: "", genre: "Nu metal" });
    expect(byTestId("manage-suggest-filled")).toHaveLength(0);
    for (const key of ["artist", "album", "number", "year"]) expect(byTestId(`manage-changed-${key}`)).toHaveLength(0);
    // Pick again, then Save: the picked details are saved, the genre kept.
    await type("album", "mete");
    await flush();
    await pick("Meteora");
    await press("manage-edit-submit");
    log("saved", { calls: fake.calls });
    expect(fake.calls.filter((call) => call.startsWith("save"))).toEqual([
      `save:${JSON.stringify({ kind: "track", id: "tr-numb-live", edit: { title: "Numb", artist: "Linkin Park", album: "Meteora", number: 13, disc: 1, year: 2003, genre: "Nu metal" } })}:cover=no`,
    ]);
    expect(fake.calls.filter((call) => call === "suggest-library")).toHaveLength(1); // the library is read once per opened dialog
    log("done", { case: "suggest-pick" });
  });

  it("PAR-META-18: in the album dialog a pick fills title, album artist, year and the cover; Undo takes the cover back too", async () => {
    log("start", { case: "suggest-album" });
    fake.editValues = { kind: "album", edit: { title: "meteroa", albumArtist: "Pinkin Park", year: null, genre: "Nu metal" } };
    fake.suggestAnswer = {
      results: [
        { kind: "album", artist: { id: "mb-lp", name: "Linkin Park" }, album: { id: "rg-meteora-20", title: "Meteora 20th Anniversary Edition", year: 2023, kind: "studio", trackNumber: null, disc: null }, song: null, fits: { title: false, artist: true, album: true } },
      ],
    };
    await act(async () => manage!.edit({ kind: "album", id: "al-live", title: "meteroa", coverKey: null }));
    await flush();
    await type("title", "meteora 20");
    await pause();
    await flush();
    log("list", { fits: rows("manage-suggest-fits"), only: rows("manage-suggest-only") });
    expect(fake.suggestAsked).toEqual([{ field: "album", text: "meteora 20", artist: "Pinkin Park" }]);
    expect(texts()).toContain(SHELL_EN["manage.suggestFitsAlbum"]);
    const dots = byTestId("manage-suggest-dots")[0];
    expect(dots.findAll((node) => typeof node.type === "string" && node.props.style !== undefined && node.props.testID === undefined).length).toBe(2); // artist and album only
    await pick("Meteora 20th Anniversary Edition");
    expect(fake.coversAsked).toEqual(["rg-meteora-20"]);
    expect(one("manage-field-title").props.value).toBe("Meteora 20th Anniversary Edition");
    expect(one("manage-field-artist").props.value).toBe("Linkin Park");
    expect(one("manage-field-year").props.value).toBe("2023");
    expect(one("manage-field-genre").props.value).toBe("Nu metal");
    one("manage-cover-preview");
    one("manage-restore-cover");
    await press("manage-suggest-undo");
    expect(one("manage-field-title").props.value).toBe("meteora 20");
    expect(one("manage-field-artist").props.value).toBe("Pinkin Park");
    expect(byTestId("manage-cover-preview")).toHaveLength(0);
    expect(fake.calls.filter((call) => call.startsWith("save"))).toEqual([]);
    log("done", { case: "suggest-album", covers: fake.coversAsked });
  });

  it("PAR-META-18 / PAR-META-20: a failed ask says why in one line and the library's results stay; clearing the field closes the list", async () => {
    log("start", { case: "suggest-failed" });
    fake.editValues = numbAsTagged;
    fake.suggestAnswer = new Error("music lookups are not configured");
    await act(async () => manage!.edit(NUMB));
    await flush();
    await type("album", "mete");
    await flush();
    expect(byTestId("manage-suggest-failed")).toHaveLength(0); // not before the answer
    await pause();
    await flush();
    const failed = one("manage-suggest-failed");
    log("failed", { note: failed.props.children, fits: rows("manage-suggest-fits") });
    expect(failed.props.children).toBe("Could not look it up: music lookups are not configured");
    expect(failed.props.accessibilityRole).toBe("alert");
    expect(byTestId("manage-suggest-asking")).toHaveLength(0);
    expect(rows("manage-suggest-fits")[0]).toBe(`Meteora | ${SHELL_EN["manage.suggestInLibrary"]} | Linkin Park · 2003 · “Numb” is track 13`);
    await type("album", "");
    await flush();
    expect(byTestId("manage-suggest")).toHaveLength(0);
    expect(one("manage-field-album").props.value).toBe("");
    expect(fake.calls.filter((call) => call.startsWith("save"))).toEqual([]);
    log("done", { case: "suggest-failed" });
  });

  it("PAR-LYR-05 / PAR-META-20: a song never looked up is asked at once, shimmering meanwhile, then shows its first lines", async () => {
    log("start", { case: "lyrics-ask" });
    fake.editValues = { kind: "track", edit: { title: "Nook", artist: "linnet park", album: "meltway", number: 13, disc: 1, year: null, genre: null } };
    delete fake.lyrics["tr-nook"];
    fake.lyricsFound["tr-nook"] = "line one\nline two\n\nline three\nline four\nline five";
    const gate = Promise.withResolvers<void>();
    fake.lyricsGate = gate.promise;
    await act(async () => manage!.edit(NOOK));
    await flush();
    log("asking", { asked: fake.lyricsAsked });
    expect(fake.lyricsAsked).toEqual(["tr-nook"]);
    one("manage-lyrics-loading");
    expect(byTestId("manage-lyrics-none")).toHaveLength(0); // loading never looks like "none"
    expect(tree.root.findAll((node) => (node.type as string) === "Shimmer").length).toBeGreaterThan(0);
    expect(texts()).toContain(SHELL_EN["nowPlaying.searchingLyricsTitle"]);
    await act(async () => gate.resolve());
    await flush();
    const found = one("manage-lyrics-found");
    const lines = found.findAll((node) => (node.type as string) === "Text").map((node) => node.props.children);
    log("found", { lines });
    expect(lines).toEqual(["line one", "line two", "line three", "line four"]);
    expect(byTestId("manage-lyrics-search")).toHaveLength(0);
    expect(fake.lyricsAsked).toEqual(["tr-nook"]); // asked once
    log("done", { case: "lyrics-ask" });
  });

  it("PAR-LYR-05: a song with no lyrics says so with Search again; a failed search says why, with Search again", async () => {
    log("start", { case: "lyrics-none" });
    fake.editValues = { kind: "track", edit: { title: "Nook", artist: "linnet park", album: "meltway", number: 13, disc: 1, year: null, genre: null } };
    fake.lyrics["tr-nook"] = { synced: null, plain: null, fetched: true, notFound: true };
    await act(async () => manage!.edit(NOOK));
    await flush();
    expect(fake.lyricsAsked).toEqual([]); // looked up before: not asked again on its own
    const none = one("manage-lyrics-none");
    expect(none.findAll((node) => (node.type as string) === "Text").map((node) => node.props.children)).toContain(SHELL_EN["nowPlaying.noLyricsFoundBody"]);
    expect(texts()).toContain(SHELL_EN["manage.lyricsSearchAgain"]);
    fake.lyricsFound["tr-nook"] = new Error("offline");
    await press("manage-lyrics-search");
    expect(fake.lyricsAsked).toEqual(["tr-nook"]);
    one("manage-lyrics-failed");
    expect(texts()).toContain("Could not look for lyrics: offline");
    one("manage-lyrics-search");
    fake.lyricsFound["tr-nook"] = "found at last";
    await press("manage-lyrics-search");
    one("manage-lyrics-found");
    log("done", { case: "lyrics-none", asked: fake.lyricsAsked });
  });

  it("PAR-LYR-05: an album counts its songs with lyrics, asks for the never-looked-up ones, and looks for the missing ones", async () => {
    log("start", { case: "album-lyrics" });
    fake.albumTracks = ["tr-1", "tr-2", "tr-3"];
    fake.lyrics = { "tr-1": { synced: null, plain: "words", fetched: false }, "tr-3": { synced: null, plain: null, fetched: true, notFound: true } };
    const gate = Promise.withResolvers<void>();
    fake.lyricsGate = gate.promise;
    await act(async () => manage!.edit(MELTWAY));
    await flush();
    expect(fake.lyricsAsked).toEqual(["tr-2"]); // only the one never looked up
    one("manage-lyrics-loading");
    await act(async () => gate.resolve());
    await flush();
    one("manage-lyrics-counted");
    expect(texts()).toContain("Lyrics for 1 of 3 songs.");
    expect(texts()).toContain(SHELL_EN["manage.albumLyricsSearch"]);
    fake.lyricsFound = { "tr-2": "two", "tr-3": "three" };
    await press("manage-lyrics-search");
    log("searched missing", { asked: fake.lyricsAsked });
    expect(fake.lyricsAsked).toEqual(["tr-2", "tr-2", "tr-3"]);
    expect(texts()).toContain("Lyrics for 3 of 3 songs.");
    expect(byTestId("manage-lyrics-search")).toHaveLength(0); // nothing missing: no button
    log("done", { case: "album-lyrics" });
  });

  it("PAR-LIB-03: Delete asks first, naming how many songs go, and deletes only on yes", async () => {
    log("start", { case: "delete" });
    const deleted = vi.fn();
    await act(async () => manage!.remove({ kind: "album", id: "al-meltway" }, "Meltway", deleted));
    await flush();
    expect(fake.alerts).toHaveLength(1);
    const [ask] = fake.alerts;
    expect(ask.title).toBe("Delete Meltway?");
    expect(ask.body).toBe(SHELL_EN["manage.deleteBody.album.other"].replace("{count}", "13"));
    expect(ask.buttons.map((button) => button.text)).toEqual([SHELL_EN["manage.cancel"], SHELL_EN["manage.delete"]]);
    expect(fake.calls).toEqual(["preview:album:al-meltway"]); // asking changes nothing
    ask.buttons[0].onPress?.();
    await flush();
    expect(fake.calls).toEqual(["preview:album:al-meltway"]);
    await act(async () => ask.buttons[1].onPress?.());
    await flush();
    log("deleted", { calls: fake.calls });
    expect(fake.calls).toEqual(["preview:album:al-meltway", "change:delete", "delete:album:al-meltway"]);
    expect(deleted).toHaveBeenCalledTimes(1);
    log("done", { case: "delete" });
  });

  it("PAR-LIB-03: a song's delete names the song; a failed delete says why and leaves the screen where it was", async () => {
    log("start", { case: "delete-fails" });
    fake.trackCount = 1;
    fake.deleteError = new Error("storage refused");
    const deleted = vi.fn();
    await act(async () => manage!.remove({ kind: "track", id: "tr-somewhere" }, "Somewhere I Wander", deleted));
    await flush();
    expect(fake.alerts[0].title).toBe("Delete Somewhere I Wander?");
    expect(fake.alerts[0].body).toBe(SHELL_EN["manage.deleteBody.track"]);
    await act(async () => fake.alerts[0].buttons[1].onPress?.());
    await flush();
    expect(deleted).not.toHaveBeenCalled();
    expect(JSON.stringify(tree.toJSON())).toContain("error:Could not delete: storage refused");
    log("done", { case: "delete-fails", calls: fake.calls });
  });

  /**
   * @bugfix The phone's engine (Hermes) has no `Intl.PluralRules`: an album's or an artist's Delete threw while
   * wording the question, so nothing asked and nothing said why (found on the op9, 2026-11-21).
   */
  it("PAR-LIB-03: without Intl.PluralRules (Hermes) an album's and an artist's Delete still ask, worded for the count", async () => {
    log("start", { case: "delete-hermes-intl" });
    const real = Intl.PluralRules;
    Object.defineProperty(Intl, "PluralRules", { value: undefined, configurable: true, writable: true });
    try {
      fake.trackCount = 1;
      await act(async () => manage!.remove({ kind: "album", id: "al-single" }, "Single", vi.fn()));
      await flush();
      log("album asked", { alerts: fake.alerts.map((alert) => alert.body) });
      expect(fake.alerts).toHaveLength(1);
      expect(fake.alerts[0].body).toBe(SHELL_EN["manage.deleteBody.album.one"].replace("{count}", "1"));
      fake.trackCount = 13;
      await act(async () => manage!.remove({ kind: "artist", id: "ar-adele" }, "Adele", vi.fn()));
      await flush();
      log("artist asked", { alerts: fake.alerts.map((alert) => alert.body) });
      expect(fake.alerts).toHaveLength(2);
      expect(fake.alerts[1].title).toBe("Delete Adele?");
      expect(fake.alerts[1].body).toBe(SHELL_EN["manage.deleteBody.artist.other"].replace("{count}", "13"));
    } finally {
      Object.defineProperty(Intl, "PluralRules", { value: real, configurable: true, writable: true });
    }
    log("done", { case: "delete-hermes-intl" });
  });
});

describe("PARROT-MOBILE-MANAGE-001 artist details on the phone (PAR-META-31)", () => {
  // Chris 2026-11-27: "I have no way of editing an artist on parrot"; the photo is cut and re-encoded at the standard
  // artist size, never uploaded as picked.
  it("PAR-META-31: Edit details opens the artist form with its name and round photo, and saves a rename", async () => {
    log("start", { case: "artist-rename" });
    await act(async () => manage!.editArtist("ar-adele"));
    await flush();
    one("manage-artist-dialog");
    expect(texts()).toContain(SHELL_EN["manage.editTitle.artist"]);
    expect(one("manage-artist-name").props.value).toBe("Adele");
    expect(byTestId("manage-artist-changed-photo")).toHaveLength(0);
    await act(async () => one("manage-artist-name").props.onChangeText("ADELE"));
    expect(texts()).toContain(SHELL_EN["manage.changed"]);
    await press("manage-artist-submit");
    log("saved", { calls: fake.calls });
    expect(fake.calls).toEqual(["artist-values:ar-adele", "change:edit", `save:${JSON.stringify({ kind: "artist", id: "ar-adele", edit: { name: "ADELE" } })}:cover=no`]);
    expect(byTestId("manage-artist-dialog")).toHaveLength(0);
    log("done", { case: "artist-rename" });
  });

  it("PAR-META-31: a photo from the gallery is asked at 2400 px at most, previewed and saved as the cover beside the edit", async () => {
    log("start", { case: "artist-photo" });
    fake.picked = { assets: [{ base64: Buffer.from([1, 2, 3, 4]).toString("base64"), type: "image/png" }] };
    await act(async () => manage!.editArtist("ar-adele"));
    await flush();
    await press("manage-artist-pick");
    log("picked", { options: fake.pickerOptions });
    expect(fake.pickerOptions).toEqual([expect.objectContaining({ mediaType: "photo", maxWidth: 2400, maxHeight: 2400 })]);
    one("manage-artist-preview");
    one("manage-artist-changed-photo");
    await press("manage-artist-submit");
    log("saved", { calls: fake.calls });
    expect(fake.calls.at(-1)).toBe(`save:${JSON.stringify({ kind: "artist", id: "ar-adele", edit: { name: "Adele" } })}:cover=yes`);
    log("done", { case: "artist-photo" });
  });

  it("PAR-META-31: a picture over the byte cap is refused with a plain sentence and nothing is saved with it", async () => {
    log("start", { case: "artist-too-large" });
    fake.picked = { assets: [{ base64: Buffer.alloc(COVER_MAX_BYTES + 1).toString("base64"), type: "image/jpeg" }] };
    await act(async () => manage!.editArtist("ar-adele"));
    await flush();
    await press("manage-artist-pick");
    const message = one("manage-artist-too-large").props.children as string;
    log("refused", { message });
    expect(message).toBe(SHELL_EN["manage.coverTooLarge"].replace("{max}", String(COVER_MAX_BYTES / 2 ** 20)));
    expect(byTestId("manage-artist-preview")).toHaveLength(0);
    log("done", { case: "artist-too-large" });
  });

  it("PAR-META-31: Use automatic photo hands the artist back to the fetch; a blocked rename keeps the form open and says why", async () => {
    log("start", { case: "artist-automatic" });
    await act(async () => manage!.editArtist("ar-adele"));
    await flush();
    await press("manage-artist-automatic");
    expect(byTestId("manage-artist-automatic")).toHaveLength(0);
    one("manage-artist-changed-photo");
    fake.saveError = new Error("An artist named Adele 2 is already in your library");
    await press("manage-artist-submit");
    log("refused", { calls: fake.calls });
    expect(fake.calls.at(-1)).toBe(`save:${JSON.stringify({ kind: "artist", id: "ar-adele", edit: { name: "Adele", picture: "automatic" } })}:cover=no`);
    one("manage-artist-dialog");
    expect(one("manage-artist-error").props.children).toBe("Could not save: An artist named Adele 2 is already in your library");
    log("done", { case: "artist-automatic" });
  });
});

// Chris's own fields (PAR-FIELD-01): Energy is added on the phone; Dance style, Played live and Learnt on already exist.
const STYLE = { id: "f-style", name: "Dance style", kind: "choice" as const, choices: ["Lindy", "Balboa", "Blues"], position: 0 };
const LIVE = { id: "f-live", name: "Played live", kind: "yesno" as const, choices: [], position: 1 };
const LEARNT = { id: "f-learnt", name: "Learnt on", kind: "date" as const, choices: [], position: 2 };

/** Opens Numb's Edit details and unfolds "More options". */
const openMore = async () => {
  fake.editValues = numbAsTagged;
  await act(async () => manage!.edit(NUMB));
  await flush();
  one("manage-edit-dialog");
  expect(byTestId("manage-more-body")).toHaveLength(0); // folded until asked
  await press("manage-more-toggle");
  one("manage-more-body");
};
const typeIn = async (id: string, value: string) => act(async () => one(id).props.onChangeText(value));
const saveDisabled = () => one("manage-edit-submit").props.disabled as boolean;
const lastSaved = () => fake.saved.at(-1) as { kind: string; id: string; more?: Record<string, unknown> };

describe("PARROT-MOBILE-MANAGE-001 a song's More options on the phone (PAR-FIELD-01, PAR-FIELD-02)", () => {
  it("PAR-FIELD-01: adds Energy from the plain examples, sets 8 and picks a dance style, saved with the details", async () => {
    fake.songFields = { defs: [STYLE], songs: new Map([["tr-numb-live", { bpm: 128, bpmSource: "detected", fields: { "f-style": ["Lindy"] } }]]) };
    await openMore();
    expect(texts()).toEqual(expect.arrayContaining([SHELL_EN["manage.moreOptions"], SHELL_EN["manage.yourFields"], "Dance style"]));
    await press("manage-own-add-open");
    one("manage-own-kinds");
    // The kinds are said with examples, never data-type words; a free note is the smaller link.
    for (const key of ["manage.fieldNumber", "manage.fieldChoice", "manage.fieldYesNo", "manage.fieldDate", "manage.fieldNote"] as const) expect(texts()).toContain(SHELL_EN[key]);
    expect(one("manage-own-kind-note").props.accessibilityRole).toBe("link");
    await press("manage-own-kind-number");
    one("manage-own-new");
    expect(byTestId("manage-own-choices")).toHaveLength(0);
    // A name another field has (ignoring case) is refused and says so.
    await typeIn("manage-own-name", "dance STYLE");
    expect(one("manage-own-taken").props.children).toBe("You already have a field called Dance style");
    expect(one("manage-own-save").props.disabled).toBe(true);
    await typeIn("manage-own-name", "Energy");
    expect(byTestId("manage-own-taken")).toHaveLength(0);
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce("f-energy-0000-0000-0000-000000000000");
    await press("manage-own-save");
    log("field-added", { texts: texts() });
    const energyId = "f-energy-0000-0000-0000-000000000000";
    expect(texts()).toContain("Energy");
    expect(byTestId("manage-own-new")).toHaveLength(0);
    // A half-typed or wrong number waits; 8 is a value.
    await typeIn(`manage-own-${energyId}`, "lots");
    expect(saveDisabled()).toBe(true);
    await typeIn(`manage-own-${energyId}`, "8");
    expect(saveDisabled()).toBe(false);
    // The song is Lindy; Balboa joins it, as a choice can hold several picks.
    expect(one("manage-own-f-style-pick-Lindy").props.accessibilityState).toEqual({ selected: true });
    await press("manage-own-f-style-pick-Balboa");
    expect(one("manage-own-f-style-pick-Balboa").props.accessibilityState).toEqual({ selected: true });
    await press("manage-edit-submit");
    log("saved", { saved: lastSaved() });
    expect(lastSaved()).toEqual({
      ...numbAsTagged,
      id: "tr-numb-live",
      more: {
        fields: [{ id: energyId, name: "Energy", kind: "number", choices: [], position: 1 }],
        values: { [energyId]: "8", "f-style": encodeParrotSongFieldValue("choice", ["Lindy", "Balboa"]) },
      },
    });
    expect(byTestId("manage-edit-dialog")).toHaveLength(0);
  });

  it("PAR-FIELD-01: a choice field needs its list; yes/no, a date and a free note are set and saved", async () => {
    fake.songFields = { defs: [LIVE, LEARNT], songs: new Map() };
    await openMore();
    // A new choice field cannot be added before its list.
    await press("manage-own-add-open");
    await press("manage-own-kind-choice");
    await typeIn("manage-own-name", "Mood");
    expect(one("manage-own-save").props.disabled).toBe(true);
    await typeIn("manage-own-choices", "Happy, Sad, happy");
    expect(one("manage-own-save").props.disabled).toBe(false);
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce("f-mood-0000-0000-0000-000000000000");
    await press("manage-own-save");
    await press("manage-own-f-mood-0000-0000-0000-000000000000-pick-Sad");
    // The free note, from the smaller link.
    await press("manage-own-add-open");
    await press("manage-own-kind-note");
    await typeIn("manage-own-name", "Teaching note");
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce("f-note-0000-0000-0000-000000000000");
    await press("manage-own-save");
    await typeIn("manage-own-f-note-0000-0000-0000-000000000000", "  Slow intro, count 8  ");
    // Yes/no offers Not set too.
    expect(one("manage-own-f-live-unset").props.accessibilityState).toEqual({ selected: true });
    await press("manage-own-f-live-yes");
    expect(one("manage-own-f-live-yes").props.accessibilityState).toEqual({ selected: true });
    // A date is typed as YYYY-MM-DD; anything else waits.
    expect(one("manage-own-f-learnt").props.placeholder).toBe("YYYY-MM-DD");
    await typeIn("manage-own-f-learnt", "next week");
    expect(saveDisabled()).toBe(true);
    await typeIn("manage-own-f-learnt", "2026-11-30");
    expect(saveDisabled()).toBe(false);
    await press("manage-edit-submit");
    const saved = lastSaved();
    log("saved", { saved });
    const more = saved.more as { fields: { id: string; name: string; kind: string; choices: string[] }[]; values: Record<string, string | null> };
    expect(more.fields.map(({ id, name, kind, choices }) => ({ id, name, kind, choices }))).toEqual([
      { id: "f-mood-0000-0000-0000-000000000000", name: "Mood", kind: "choice", choices: ["Happy", "Sad"] },
      { id: "f-note-0000-0000-0000-000000000000", name: "Teaching note", kind: "note", choices: [] },
    ]);
    expect(more.values).toEqual({
      "f-live": encodeParrotSongFieldValue("yesno", true),
      "f-learnt": encodeParrotSongFieldValue("date", parrotDayOf("2026-11-30")),
      "f-mood-0000-0000-0000-000000000000": encodeParrotSongFieldValue("choice", ["Sad"]),
      "f-note-0000-0000-0000-000000000000": "Slow intro, count 8",
    });
  });

  it("PAR-FIELD-01: a field is renamed (a name in use, ignoring case and accents, says so), keeping its value", async () => {
    const ELAN = { id: "f-elan", name: "Élan", kind: "number" as const, choices: [], position: 3 };
    fake.songFields = { defs: [STYLE, ELAN], songs: new Map([["tr-numb-live", { bpm: null, bpmSource: null, fields: { "f-elan": 7 } }]]) };
    await openMore();
    one("manage-own-every-note");
    // BPM is the app's own: no Rename or Delete for it.
    expect(byTestId("manage-own-rename-manage-bpm")).toHaveLength(0);
    await press("manage-own-rename-f-style");
    expect(one("manage-own-rename-input-f-style").props.value).toBe("Dance style");
    await typeIn("manage-own-rename-input-f-style", "ELAN");
    await press("manage-own-rename-input-f-style-save");
    log("rename-taken", { texts: texts() });
    expect(one("manage-own-rename-input-f-style-taken").props.children).toBe("You already have a field called Élan");
    // Cancel leaves the name.
    await press("manage-own-rename-input-f-style-cancel");
    expect(one("manage-own-field-name-f-style").props.children).toBe("Dance style");
    await press("manage-own-rename-f-elan");
    await typeIn("manage-own-rename-input-f-elan", "Intensity");
    await press("manage-own-rename-input-f-elan-save");
    expect(byTestId("manage-own-rename-input-f-elan")).toHaveLength(0);
    expect(one("manage-own-field-name-f-elan").props.children).toBe("Intensity");
    expect(one("manage-own-f-elan").props.value).toBe("7");
    await press("manage-edit-submit");
    log("rename-saved", { saved: lastSaved() });
    expect(lastSaved().more).toEqual({ changed: [{ ...ELAN, name: "Intensity" }] });
  });

  it("PAR-FIELD-01: a choice field gets a new option, has one renamed and one removed (never the last); the pick follows", async () => {
    const SOLO = { id: "f-solo", name: "Solo", kind: "choice" as const, choices: ["Yes"], position: 4 };
    fake.songFields = { defs: [STYLE, SOLO], songs: new Map([["tr-numb-live", { bpm: null, bpmSource: null, fields: { "f-style": ["Balboa"] } }]]) };
    await openMore();
    // Only a choice field has options.
    expect(byTestId("manage-own-options-f-live")).toHaveLength(0);
    await press("manage-own-options-f-solo");
    expect(one("manage-own-option-remove-f-solo-Yes").props.disabled).toBe(true);
    await press("manage-own-options-f-style");
    await typeIn("manage-own-option-new-f-style", "blues");
    await press("manage-own-option-add-f-style");
    expect(one("manage-own-option-new-f-style-taken").props.children).toBe("Blues is already an option");
    await typeIn("manage-own-option-new-f-style", "Charleston");
    await press("manage-own-option-add-f-style");
    await press("manage-own-option-rename-f-style-Balboa");
    await typeIn("manage-own-option-name-f-style", "Bal");
    await press("manage-own-option-name-f-style-save");
    await press("manage-own-option-remove-f-style-Blues");
    const options = byTestId("manage-own-options-list-f-style")[0]
      .findAll((node) => typeof node.type === "string" && String(node.props.testID ?? "").startsWith("manage-own-option-f-style-"))
      .map((node) => String(node.props.testID).slice("manage-own-option-f-style-".length));
    log("options", { options });
    expect(options).toEqual(["Lindy", "Bal", "Charleston"]);
    expect(one("manage-own-f-style-pick-Bal").props.accessibilityState).toEqual({ selected: true });
    await press("manage-own-f-style-pick-Charleston");
    await press("manage-edit-submit");
    log("options-saved", { saved: lastSaved() });
    expect(lastSaved().more).toEqual({
      changed: [{ ...STYLE, choices: ["Lindy", "Bal", "Charleston"] }],
      choices: { "f-style": { Balboa: "Bal", Blues: null } },
      values: { "f-style": encodeParrotSongFieldValue("choice", ["Bal", "Charleston"]) },
    });
  });

  it("PAR-FIELD-01: Delete field asks first, naming how many songs hold a value; No keeps it, Delete drops it on Save", async () => {
    fake.songFields = {
      defs: [STYLE, LIVE],
      songs: new Map([
        ["tr-numb-live", { bpm: null, bpmSource: null, fields: { "f-style": ["Lindy"], "f-live": true } }],
        ["tr-kiara", { bpm: null, bpmSource: null, fields: { "f-style": ["Blues"] } }],
      ]),
    } as ParrotSongFieldLibrary;
    await openMore();
    await press("manage-own-delete-f-style");
    expect(fake.alerts).toHaveLength(1);
    log("delete-ask", fake.alerts[0]);
    expect(fake.alerts[0].title).toBe("Delete the field Dance style?");
    expect(fake.alerts[0].body).toBe(SHELL_EN["manage.fieldDeleteBody.other"].replace("{count}", "2"));
    await act(async () => fake.alerts[0].buttons[0].onPress?.());
    await flush();
    one("manage-own-field-f-style");
    await press("manage-own-delete-f-live");
    expect(fake.alerts[1].body).toBe(SHELL_EN["manage.fieldDeleteBody.one"].replace("{count}", "1"));
    await act(async () => fake.alerts[1].buttons[1].onPress?.());
    await flush();
    expect(byTestId("manage-own-field-f-live")).toHaveLength(0);
    // A field added in this form goes at once, with no question.
    await press("manage-own-add-open");
    await press("manage-own-kind-number");
    await typeIn("manage-own-name", "Energy");
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce("f-energy-0000-0000-0000-000000000000");
    await press("manage-own-save");
    await press("manage-own-delete-f-energy-0000-0000-0000-000000000000");
    expect(fake.alerts).toHaveLength(2);
    expect(byTestId("manage-own-field-f-energy-0000-0000-0000-000000000000")).toHaveLength(0);
    await press("manage-edit-submit");
    log("delete-saved", { saved: lastSaved() });
    expect(lastSaved().more).toEqual({ deleted: ["f-live"] });
  });

  it("PAR-FIELD-02: Tap tempo replaces the measured BPM with the user's; a wrong BPM waits", async () => {
    fake.songFields = { defs: [], songs: new Map([["tr-numb-live", { bpm: 128, bpmSource: "detected", fields: {} }]]) };
    await openMore();
    expect(one("manage-bpm").props.value).toBe("128");
    expect(one("manage-bpm-source").props.children).toBe(SHELL_EN["manage.bpmDetected"]);
    await typeIn("manage-bpm", "fast");
    expect(one("manage-bpm-source").props.children).toBe(SHELL_EN["manage.bpmInvalid"]);
    expect(saveDisabled()).toBe(true);
    await typeIn("manage-bpm", "128");
    // Taps half a second apart: 120 BPM, from the third tap.
    const now = vi.spyOn(Date, "now");
    for (const at of [10_000, 10_500]) {
      now.mockReturnValueOnce(at);
      await press("manage-tap-tempo");
    }
    expect(one("manage-bpm").props.value).toBe("128");
    now.mockReturnValueOnce(11_000);
    await press("manage-tap-tempo");
    now.mockRestore();
    log("tapped", { bpm: one("manage-bpm").props.value });
    expect(one("manage-bpm").props.value).toBe("120");
    expect(one("manage-bpm-source").props.children).toBe(SHELL_EN["manage.bpmYours"]);
    await press("manage-edit-submit");
    expect(lastSaved().more).toEqual({ bpm: 120 });
  });

  it("PAR-FIELD-02: a song not measured yet shows — and says so; an untouched More options adds nothing to the save", async () => {
    await openMore();
    expect(one("manage-bpm").props.value).toBe("");
    expect(one("manage-bpm").props.placeholder).toBe("—");
    expect(one("manage-bpm-source").props.children).toBe(SHELL_EN["manage.bpmNotMeasured"]);
    await press("manage-edit-submit");
    expect(lastSaved()).toEqual({ ...numbAsTagged, id: "tr-numb-live" });
    // An album has no More options.
    fake.editValues = meltwayAsTagged;
    await act(async () => manage!.edit(MELTWAY));
    await flush();
    one("manage-edit-dialog");
    expect(byTestId("manage-more")).toHaveLength(0);
  });
});
