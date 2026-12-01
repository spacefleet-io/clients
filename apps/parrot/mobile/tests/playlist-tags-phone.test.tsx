/**
 * @test-id PARROT-MOBILE-PLAYLIST-TAGS-001
 * @level unit
 * @req PAR-PL-06[parrot]
 * @why Playlist tags on the phone: a playlist's "＋ Tag" picker makes a tag (or puts on the one of that name, whatever
 *   its case or accents), puts an existing tag on or takes it off, and the chip's ✕ takes it off; the last playlist
 *   untagged, the tag is gone. The Tags button's "Pick tags" sheet lists every tag A–Z under its letter and filters All
 *   playlists to the ones carrying every picked tag; opening a tag (a By tag tile, the search card) shows All
 *   playlists with only that tag picked. The phone's search lists a Tags group once a tag exists (UX-PHONE-12). The
 *   real PlaylistEditorProvider and PlaylistTagsProvider are mounted against a mocked React Native; the session's
 *   save writes each edit into a fake open library with parrot-core's applyPlaylistEditsLocally, as lib/saveEdits does.
 * @covers apps/parrot/mobile/src/state/playlistTags.tsx
 * @covers apps/parrot/mobile/src/lib/phoneSearch.ts
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import { applyPlaylistEditsLocally, filterPlaylistsByTags, type ParrotPlaylist, type ParrotPlaylistEdit, type ParrotTag } from "@space/parrot-core";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-PLAYLIST-TAGS-001] phase=${phase}`, JSON.stringify(detail));

const fake = vi.hoisted(() => ({
  playlists: [] as ParrotPlaylist[],
  tags: [] as ParrotTag[],
  localChanges: 0,
  listeners: new Set<() => void>(),
  saved: [] as ParrotPlaylistEdit[][],
  alerts: [] as { title: string; body: string; buttons: { text: string; style?: string; onPress?: () => void }[] }[],
  navigated: [] as unknown[],
  uuid: 0,
  now: 1_000,
}));

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    Alert: { alert: (title: string, body: string, buttons: { text: string; onPress?: () => void }[]) => void fake.alerts.push({ title, body, buttons }) },
    ActivityIndicator: host("ActivityIndicator"),
    // A plain list: the header, then each row (or the empty state).
    FlatList: (props: { data: unknown[]; renderItem: (info: { item: unknown; index: number }) => React.ReactNode; ListHeaderComponent?: React.ReactNode; ListEmptyComponent?: React.ReactNode }) =>
      react.createElement(
        "FlatList",
        {},
        props.ListHeaderComponent,
        props.data.length > 0 ? props.data.map((item, index) => react.createElement(react.Fragment, { key: index }, props.renderItem({ item, index }))) : props.ListEmptyComponent
      ),
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: "android", Version: 36 },
    Modal: (props: { visible: boolean; children?: React.ReactNode }) => (props.visible ? react.createElement("Modal", props, props.children) : null),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
    Text: host("Text"),
    TextInput: host("TextInput"),
    View: host("View"),
  };
});
vi.mock("lucide-react-native", () =>
  Object.fromEntries(
    ["ArrowDownToLine", "Check", "CircleCheck", "Disc3", "FileAudio", "Heart", "HeartOff", "ListEnd", "ListMusic", "ListPlus", "ListStart", "ListX", "MicVocal", "Pencil", "Play", "Plus", "Sparkles", "Tag", "Tags", "Trash2", "X"].map((name) => [name, () => null])
  )
);
vi.mock("react-native-quick-crypto", () => ({ default: { randomUUID: () => `tag-${(fake.uuid += 1)}` } }));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, values: Record<string, unknown> = {}) => {
      const shell = SHELL_EN as Record<string, string>;
      const text = key.startsWith("shell.") ? (shell[key.slice("shell.".length)] ?? key) : key;
      return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
    },
  }),
}));
vi.mock("@space/mobile-shell/components", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    MobileNoticeBanner: ({ message, tone }: { message: string; tone: string }) => `${tone}:${message}`,
    SkyCover: (props: { children?: React.ReactNode }) => react.createElement("SkyCover", props, props.children),
    useSkyScroll: () => ({}),
  };
});
vi.mock("@space/mobile-shell/theme", () => ({ UNAVAILABLE_LOOK: {} }));
vi.mock("@space/mobile-shell/render-boundary", () => ({
  MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children,
  guardRenderItem: <T,>(_name: string, render: T) => render,
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: (...args: unknown[]) => void fake.navigated.push(args) }) }));
vi.mock("../src/state/usePlay", () => ({ usePlay: () => ({ play: async () => undefined }) }));
vi.mock("@space/mobile-shell/bottom-sheet", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    MobileBottomSheet: (props: { visible: boolean; onClose: () => void; children?: React.ReactNode }) => (props.visible ? react.createElement("MobileBottomSheet", props, props.children) : null),
    MobileSheetScrollView: (props: { children?: React.ReactNode }) => react.createElement("ScrollView", props, props.children),
    useMobileSheetClose: () => (after?: () => void) => after?.(),
  };
});
vi.mock("../src/theme", () => ({ colors: { textMuted: "#888", accent: "#0f0", accentText: "#000", text: "#fff", border: "#333", danger: "danger" }, spacing: { xs: 2, sm: 4, md: 8, lg: 16 } }));
vi.mock("../src/lib/kept", () => ({ keepChoices: async () => [], keepItem: async () => undefined, unkeepItem: async () => undefined }));
vi.mock("../src/screens/kept", () => ({ useKept: () => ({ entry: () => null, holdsSong: () => false, state: () => "off" }), useOfflineReach: () => null }));
vi.mock("../src/state/manage", () => ({ useManage: () => ({ edit: () => undefined, remove: () => undefined }) }));
vi.mock("../src/lib/library", () => ({
  listPlaylists: async () => fake.playlists,
  listTags: async () => fake.tags,
  listSongs: async () => [],
}));
vi.mock("../src/state/session", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  // As lib/saveEdits: the edit is written into the open library and the screens told; the publish succeeds.
  const saveEdits = async (edits: ParrotPlaylistEdit[]) => {
    fake.saved.push(edits);
    fake.now += 1;
    const next = applyPlaylistEditsLocally({ playlists: fake.playlists, tags: fake.tags }, edits, fake.now);
    fake.playlists = next.playlists;
    fake.tags = next.tags;
    fake.localChanges += 1;
    for (const listener of fake.listeners) listener();
  };
  return {
    useSession: () => {
      const localChanges = react.useSyncExternalStore(
        (listener: () => void) => {
          fake.listeners.add(listener);
          return () => void fake.listeners.delete(listener);
        },
        () => fake.localChanges
      );
      return { library: { status: "ready", version: 5 }, localChanges, saveEdits, reloadLibrary: async () => undefined };
    },
  };
});

import { PlaylistEditorProvider } from "../src/state/playlistEditor";
import { PlaylistTagChips, PlaylistTagsProvider, TagStamps, usePlaylistTags, type PlaylistTags } from "../src/state/playlistTags";
import { buildParrotSearchGroups } from "../src/lib/phoneSearch";
import { PlaylistsView } from "../src/screens/PlaylistsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const playlist = (id: string, name: string, trackIds: string[] = []): ParrotPlaylist => ({ id, name, createdAt: 1, updatedAt: 1, trackIds, trackCount: trackIds.length });

let state: PlaylistTags | null = null;
const Grab = () => {
  state = usePlaylistTags();
  return null;
};
const tags = () => {
  if (!state) throw new Error("tags not mounted");
  return state;
};

let tree: ReactTestRenderer;
const flush = async () => {
  for (let tick = 0; tick < 5; tick += 1) await act(async () => undefined);
};
const byTestId = (id: string): ReactTestInstance[] => tree.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const one = (id: string) => {
  const found = byTestId(id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
};
const texts = (node: ReactTestInstance): string[] =>
  node.findAll((child) => String(child.type) === "Text").flatMap((child) => child.children.filter((c): c is string => typeof c === "string"));
const labels = (id: string) => byTestId(id).map((node) => node.props.accessibilityLabel as string);
const checked = (id: string) => byTestId(id).filter((node) => node.props.accessibilityState?.checked).map((node) => node.props.accessibilityLabel as string);
const press = async (node: ReactTestInstance) => {
  await act(async () => node.props.onPress());
  await flush();
};
const run = async (call: () => void) => {
  await act(async () => call());
  await flush();
};
const typeTag = async (name: string) => act(async () => one("tag-picker-input").props.onChangeText(name));
const tagNamed = (name: string) => fake.tags.find((tag) => tag.name === name);
const chips = () => byTestId("playlist-tag-chip").map((chip) => texts(chip).join(""));

const mount = async (playlistId: string, name: string) => {
  await act(async () => {
    tree = create(
      <PlaylistEditorProvider>
        <PlaylistTagsProvider>
          <Grab />
          <PlaylistTagChips playlist={{ id: playlistId, name }} />
        </PlaylistTagsProvider>
      </PlaylistEditorProvider>
    );
  });
  await flush();
};

beforeEach(() => {
  Object.assign(fake, {
    playlists: [playlist("p-run", "Morning run", ["s1", "s2"]), playlist("p-focus", "Deep focus", ["s2", "s3"]), playlist("p-road", "Road trip", ["s4"])],
    tags: [],
    localChanges: 0,
    saved: [],
    alerts: [],
    navigated: [],
    uuid: 0,
    now: 1_000,
  });
  fake.listeners.clear();
  state = null;
});
afterEach(async () => {
  await act(async () => tree.unmount());
});

describe("the phone's playlist tags", () => {
  it("makes a tag from a playlist's picker, shows it as a chip at once, and reuses a tag of the same name", async () => {
    await mount("p-run", "Morning run");
    expect(chips()).toEqual([]);
    expect(labels("playlist-tag-add")).toEqual(["Add a tag"]);
    await press(one("playlist-tag-add"));
    expect(byTestId("tag-picker")).toHaveLength(1);
    log("picker-open", { title: texts(one("tag-picker"))[0] });
    expect(one("tag-picker-make").props.disabled).toBe(true);
    await typeTag("   ");
    expect(one("tag-picker-make").props.disabled).toBe(true);
    await typeTag("  Workout   mix ");
    expect(one("tag-picker-make").props.disabled).toBe(false);
    await press(one("tag-picker-make"));
    log("made", { tags: fake.tags, saved: fake.saved });
    expect(fake.tags.map((tag) => [tag.name, tag.playlistIds])).toEqual([["Workout mix", ["p-run"]]]);
    expect(one("tag-picker-input").props.value).toBe("");
    expect(chips()).toEqual(["Workout mix"]);
    expect(checked("tag-picker-choice")).toEqual(["Workout mix"]);
    // The same name again, whatever its case: it is carried already, so nothing to make.
    await typeTag("WORKOUT MIX");
    expect(one("tag-picker-make").props.disabled).toBe(true);
    await act(async () => tree.unmount());

    // On another playlist the same name (other case and accents) puts on the existing tag instead of a second one.
    await mount("p-focus", "Deep focus");
    await press(one("playlist-tag-add"));
    await typeTag("wórkout MIX");
    expect(one("tag-picker-make").props.disabled).toBe(false);
    await press(one("tag-picker-make"));
    log("reused", { tags: fake.tags });
    expect(fake.tags).toHaveLength(1);
    expect(tagNamed("Workout mix")?.playlistIds.sort()).toEqual(["p-focus", "p-run"]);
    expect(chips()).toEqual(["Workout mix"]);
  });

  it("puts an existing tag on from the picker, takes it off with the chip's ✕, and the last untag leaves the tag at 0", async () => {
    fake.tags = applyPlaylistEditsLocally({ playlists: fake.playlists, tags: [] }, [{ kind: "tag", id: "p-run", tagId: "t-chill", name: "Chill" }], 900).tags;
    await mount("p-focus", "Deep focus");
    await press(one("playlist-tag-add"));
    expect(labels("tag-picker-choice")).toEqual(["Chill"]);
    expect(checked("tag-picker-choice")).toEqual([]);
    await press(one("tag-picker-choice"));
    expect(tagNamed("Chill")?.playlistIds.sort()).toEqual(["p-focus", "p-run"]);
    expect(chips()).toEqual(["Chill"]);
    expect(checked("tag-picker-choice")).toEqual(["Chill"]);
    // Unchecking in the picker takes it off this playlist only.
    await press(one("tag-picker-choice"));
    expect(tagNamed("Chill")?.playlistIds).toEqual(["p-run"]);
    expect(chips()).toEqual([]);
    await press(one("tag-picker-choice"));
    expect(labels("playlist-tag-remove")).toEqual(["Remove the tag Chill"]);
    await press(one("playlist-tag-remove"));
    expect(tagNamed("Chill")?.playlistIds).toEqual(["p-run"]);
    await act(async () => tree.unmount());

    await mount("p-run", "Morning run");
    await press(one("playlist-tag-remove"));
    log("last-untag", { tags: fake.tags, saved: fake.saved });
    // Chris 2026-12-01: a tag stays with no playlist, until deleted.
    expect(fake.tags.map((tag) => [tag.name, tag.playlistIds])).toEqual([["Chill", []]]);
    expect(chips()).toEqual([]);
    expect(tags().tags.map((tag) => tag.name)).toEqual(["Chill"]);
  });

  it("filters All playlists to the ones carrying every picked tag from the A–Z Pick tags sheet", async () => {
    fake.tags = applyPlaylistEditsLocally(
      { playlists: fake.playlists, tags: [] },
      [
        { kind: "tag", id: "p-run", tagId: "t-energy", name: "energy" },
        { kind: "tag", id: "p-focus", tagId: "t-energy" },
        { kind: "tag", id: "p-run", tagId: "t-outdoor", name: "Outdoor" },
        { kind: "tag", id: "p-road", tagId: "t-outdoor" },
        { kind: "tag", id: "p-road", tagId: "t-alone", name: "Alone" },
      ],
      900
    ).tags;
    await mount("p-run", "Morning run");
    await run(() => tags().openFilter());
    expect(texts(one("tag-filter-sheet"))[0]).toBe("Pick tags");
    expect(byTestId("tag-filter-letter").map((group) => texts(group)[0])).toEqual(["A", "E", "O"]);
    expect(labels("tag-filter-choice")).toEqual(["Alone", "energy", "Outdoor"]);
    expect(one("tag-filter-clear").props.disabled).toBe(true);
    // The library keeps its own order (a save may sort it); which playlists show is what counts here.
    const shown = () => filterPlaylistsByTags(fake.playlists, tags().tags, tags().picked).map((p) => p.name).sort();
    expect(shown()).toEqual(["Deep focus", "Morning run", "Road trip"]);

    await press(byTestId("tag-filter-choice")[1]!);
    expect(checked("tag-filter-choice")).toEqual(["energy"]);
    expect(shown()).toEqual(["Deep focus", "Morning run"]);
    expect(SHELL_EN["playlists.tagsPicked"].replace("{count}", String(tags().picked.length))).toBe("Tags (1)");
    await press(byTestId("tag-filter-choice")[2]!);
    log("picked", { picked: tags().picked, shown: shown() });
    expect(checked("tag-filter-choice")).toEqual(["energy", "Outdoor"]);
    // AND: only a playlist carrying both.
    expect(shown()).toEqual(["Morning run"]);
    // Picking a tag is a use: it moves up the desktop's chip line.
    expect(tagNamed("Outdoor")?.usedAt).toBeGreaterThan(900);
    await press(byTestId("tag-filter-choice")[0]!);
    expect(shown()).toEqual([]);
    expect(one("tag-filter-clear").props.disabled).toBe(false);
    await press(one("tag-filter-clear"));
    expect(tags().picked).toEqual([]);
    expect(shown()).toHaveLength(3);
    await press(one("tag-filter-done"));
    expect(byTestId("tag-filter-sheet")).toHaveLength(0);
  });

  it("opens a tag's playlists: All playlists with only that tag picked, from By tag or the search card", async () => {
    fake.tags = applyPlaylistEditsLocally(
      { playlists: fake.playlists, tags: [] },
      [
        { kind: "tag", id: "p-run", tagId: "t-energy", name: "Energy" },
        { kind: "tag", id: "p-focus", tagId: "t-energy" },
        { kind: "tag", id: "p-road", tagId: "t-road", name: "Road" },
      ],
      900
    ).tags;
    await mount("p-run", "Morning run");
    await run(() => tags().toggle("t-road"));
    await run(() => tags().setMode("byTag"));
    expect(tags().mode).toBe("byTag");
    await run(() => tags().openTag("t-energy"));
    log("opened", { mode: tags().mode, picked: tags().picked, saved: fake.saved.at(-1) });
    expect(tags().mode).toBe("all");
    expect(tags().picked).toEqual(["t-energy"]);
    expect(fake.saved.at(-1)).toEqual([{ kind: "useTag", tagIds: ["t-energy"] }]);
    expect(filterPlaylistsByTags(fake.playlists, tags().tags, tags().picked).map((p) => p.id).sort()).toEqual(["p-focus", "p-run"]);
    // Its last playlist untagged, a picked tag stays picked (it stays, at 0); deleted, it is no longer picked.
    await run(() => tags().openTag("t-road"));
    await run(() => tags().untag("p-road", "t-road"));
    expect(tags().picked).toEqual(["t-road"]);
    await run(() => tags().openFilter());
    await press(byTestId("tag-filter-delete")[1]!);
    await act(async () => fake.alerts[0]!.buttons[1]!.onPress?.());
    await flush();
    expect(tags().tags.map((tag) => tag.name)).toEqual(["Energy"]);
    expect(tags().picked).toEqual([]);
  });

  it("@req PAR-PL-06 Pick tags makes a tag with no playlist, renames one, merges onto another after a confirm and deletes one after a confirm", async () => {
    fake.tags = applyPlaylistEditsLocally(
      { playlists: fake.playlists, tags: [] },
      [
        { kind: "tag", id: "p-run", tagId: "t-gym", name: "Gym" },
        { kind: "tag", id: "p-focus", tagId: "t-cardio", name: "Cardio" },
        { kind: "tag", id: "p-road", tagId: "t-cardio" },
      ],
      900
    ).tags;
    await mount("p-run", "Morning run");
    await run(() => tags().openFilter());
    const newInput = () => one("tag-filter-new-input");
    // A blank name, or one a tag has (any case or accents), makes nothing.
    expect(one("tag-filter-new-make").props.disabled).toBe(true);
    await act(async () => newInput().props.onChangeText("GYM"));
    expect(one("tag-filter-new-make").props.disabled).toBe(true);
    await act(async () => newInput().props.onChangeText("  Yoga  "));
    await press(one("tag-filter-new-make"));
    log("created", { tags: fake.tags, saved: fake.saved.at(-1) });
    expect(fake.saved.at(-1)).toEqual([{ kind: "createTag", tagId: "tag-tag-1", name: "Yoga" }]);
    expect(newInput().props.value).toBe("");
    expect(labels("tag-filter-choice")).toEqual(["Cardio", "Gym", "Yoga"]);

    // Rename Gym → Workout: a plain rename, the playlist keeps it.
    await press(byTestId("tag-filter-rename")[1]!);
    expect(one("tag-filter-rename-input").props.value).toBe("Gym");
    await act(async () => one("tag-filter-rename-input").props.onChangeText("Workout"));
    await press(one("tag-filter-rename-save"));
    expect(fake.alerts).toHaveLength(0);
    expect(tagNamed("Workout")?.playlistIds).toEqual(["p-run"]);
    expect(labels("tag-filter-choice")).toEqual(["Cardio", "Workout", "Yoga"]);

    // Rename Cardio → "workout": asks to merge; Cancel keeps both, Merge leaves one Workout on all three playlists.
    await press(byTestId("tag-filter-rename")[0]!);
    await act(async () => one("tag-filter-rename-input").props.onChangeText("workout"));
    await press(one("tag-filter-rename-save"));
    log("merge-ask", fake.alerts[0]);
    expect(fake.alerts[0]!.title).toBe(SHELL_EN["playlists.mergeTagTitle"].replace("{from}", "Cardio").replace("{into}", "Workout"));
    expect(fake.alerts[0]!.buttons.map((button) => button.text)).toEqual([SHELL_EN["playlists.cancel"], SHELL_EN["playlists.mergeTag"]]);
    await act(async () => fake.alerts[0]!.buttons[0]!.onPress?.());
    expect(fake.tags).toHaveLength(3);
    await press(byTestId("tag-filter-rename")[0]!);
    await act(async () => one("tag-filter-rename-input").props.onChangeText("workout"));
    await press(one("tag-filter-rename-save"));
    await act(async () => fake.alerts[1]!.buttons[1]!.onPress?.());
    await flush();
    log("merged", { tags: fake.tags });
    expect(fake.tags.map((tag) => [tag.name, [...tag.playlistIds].sort()])).toEqual(
      expect.arrayContaining([
        ["Workout", ["p-focus", "p-road", "p-run"]],
        ["Yoga", []],
      ])
    );
    expect(fake.tags).toHaveLength(2);

    // Delete Workout: asks, naming how many playlists carry it; Delete takes it off every one.
    await press(byTestId("tag-filter-delete")[0]!);
    log("delete-ask", fake.alerts[2]);
    expect(fake.alerts[2]!.title).toBe(SHELL_EN["playlists.deleteTagTitle"].replace("{name}", "Workout"));
    expect(fake.alerts[2]!.body).toContain("3 playlists");
    await act(async () => fake.alerts[2]!.buttons[1]!.onPress?.());
    await flush();
    expect(fake.saved.at(-1)).toEqual([{ kind: "deleteTag", tagId: "t-gym" }]);
    expect(fake.tags.map((tag) => tag.name)).toEqual(["Yoga"]);
    expect(labels("tag-filter-choice")).toEqual(["Yoga"]);
  });

  it("@req PAR-PL-06 @req PAR-PL-02 a playlist row's long press offers Edit tags, Rename and Delete (Liked songs: Edit tags only)", async () => {
    fake.playlists = [playlist("liked-songs", "Liked songs", ["s1"]), ...fake.playlists];
    await act(async () => {
      tree = create(
        <PlaylistEditorProvider>
          <PlaylistTagsProvider>
            <Grab />
            <PlaylistsView />
          </PlaylistTagsProvider>
        </PlaylistEditorProvider>
      );
    });
    await flush();
    const row = (name: string) => byTestId("playlist-row").find((node) => String(node.props.accessibilityLabel).startsWith(`${name},`))!;
    await act(async () => one("playlist-liked").props.onLongPress());
    await flush();
    expect(byTestId("playlist-row-menu")).toHaveLength(1);
    expect(byTestId("playlist-edit-tags")).toHaveLength(1);
    expect(byTestId("playlist-menu-rename")).toHaveLength(0);
    expect(byTestId("playlist-menu-delete")).toHaveLength(0);

    // Edit tags opens the playlist's "＋ Tag" picker; a tag made there lands on it.
    await act(async () => row("Morning run").props.onLongPress());
    await flush();
    log("sheet", { rows: ["playlist-edit-tags", "playlist-menu-rename", "playlist-menu-delete"].map((id) => byTestId(id).length) });
    await press(one("playlist-edit-tags"));
    one("tag-picker");
    await typeTag("Cardio");
    await press(one("tag-picker-make"));
    expect(tagNamed("Cardio")?.playlistIds).toEqual(["p-run"]);
    await act(async () => one("tag-picker").props.onClose());
    await flush();

    // Rename opens the page's name dialog.
    await act(async () => row("Road trip").props.onLongPress());
    await flush();
    await press(one("playlist-menu-rename"));
    expect(one("playlist-name-input").props.value).toBe("Road trip");
    await act(async () => one("playlist-name-input").props.onChangeText("Coast road"));
    await press(one("playlist-name-submit"));
    expect(fake.saved.at(-1)).toEqual([{ kind: "rename", id: "p-road", name: "Coast road" }]);

    // Delete asks first, with the page's words.
    await act(async () => row("Deep focus").props.onLongPress());
    await flush();
    await press(one("playlist-menu-delete"));
    log("delete-ask", fake.alerts[0]);
    expect(fake.alerts[0]!.title).toBe(SHELL_EN["playlists.deleteTitle"].replace("{name}", "Deep focus"));
    await act(async () => fake.alerts[0]!.buttons[1]!.onPress?.());
    await flush();
    expect(fake.saved.at(-1)).toEqual([{ kind: "delete", id: "p-focus" }]);
    expect(fake.playlists.map((p) => p.id)).not.toContain("p-focus");
  });

  it("@req PAR-PL-06 By tag with no tag offers New tag, which opens Pick tags to make one", async () => {
    await act(async () => {
      tree = create(
        <PlaylistEditorProvider>
          <PlaylistTagsProvider>
            <Grab />
            <PlaylistsView />
          </PlaylistTagsProvider>
        </PlaylistEditorProvider>
      );
    });
    await flush();
    await press(one("playlists-mode-by-tag"));
    one("playlists-no-tags");
    await press(one("playlists-new-tag"));
    await act(async () => one("tag-filter-new-input").props.onChangeText("Road"));
    await press(one("tag-filter-new-make"));
    await press(one("tag-filter-done"));
    log("by-tag", { tiles: byTestId("tag-tile-count").map((node) => node.props.children) });
    expect(byTestId("tag-tile-count").map((node) => node.props.children)).toEqual(["0 playlists"]);
  });

  it("stamps a row of All playlists with its tags", async () => {
    await act(async () => {
      tree = create(<TagStamps names={["Energy", "Outdoor"]} />);
    });
    expect(texts(one("playlist-row-tags"))).toEqual(["Energy", "Outdoor"]);
    await act(async () => tree.unmount());
    await act(async () => {
      tree = create(<TagStamps names={[]} />);
    });
    expect(byTestId("playlist-row-tags")).toHaveLength(0);
  });
});

describe("the phone's search lists tags (UX-PHONE-12)", () => {
  const library = { artists: [], albums: [], songs: [] };
  it("adds a Tags group once a tag exists, and finds a tag by its name", () => {
    tree = create(<></>);
    expect(buildParrotSearchGroups(library).map((group) => group.id)).toEqual(["artists", "albums", "songs"]);
    expect(buildParrotSearchGroups({ ...library, tags: [] }).map((group) => group.id)).toEqual(["artists", "albums", "songs"]);
    const made = applyPlaylistEditsLocally({ playlists: [playlist("p-run", "Morning run")], tags: [] }, [{ kind: "tag", id: "p-run", tagId: "t-energy", name: "Energy boost" }], 900).tags;
    const groups = buildParrotSearchGroups({ ...library, tags: made });
    expect(groups.map((group) => group.id)).toEqual(["artists", "albums", "songs", "tags"]);
    const hits = groups.find((group) => group.id === "tags")!.index.search("enrgy");
    log("search", { hits: hits.map((hit) => hit.item) });
    expect(hits.map((hit) => (hit.item.kind === "tag" ? hit.item.tag.name : hit.item.kind))).toEqual(["Energy boost"]);
  });
});
