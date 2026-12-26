/**
 * @test-id TV-SETTINGS-COLUMNS-001
 * @level component
 * @why TV Settings is two columns (UX-TV-42): the groups at the left, the open group's rows at the right. Focusing a
 *   group opens it, Left from a row comes back to the open group (the left focus guide's destination), Right goes into
 *   the rows (the pane's focus guide remembers the last row), the groups follow the order every app's Settings shares
 *   and the first visit opens Account (UX-SET-04), which shows the plan and the storage used read only (ACCT-PAY-02,
 *   STOR-USE-01), and the last group opened survives leaving Settings. Every setting that shipped before stays in its group,
 *   and quality is one value row that opens a window (UX-TV-43). Rendered with react-test-renderer: react-native is
 *   replaced by host-element stand-ins, the stored settings by an in-memory store and the profiles by a fake snapshot.
 *
 * The language flags follow the TV's scale (UX-TV-13, #8003): on Apple TV they were drawn at half size.
 *
 * @req UX-TV-13[badger-tv]
 * @req UX-TV-42[badger-tv]
 * @req UX-TV-43[badger-tv]
 * @req ACCT-SQUAD-03[badger-tv]
 * @req UX-SET-04[badger-tv]
 * @req ACCT-PAY-02[badger-tv]
 * @req STOR-USE-01[badger-tv]
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n } from "@space/mobile-shell/i18n";
import { rememberTvSettingsGroup, resetTvSettingsGroup, TV_SETTINGS_GROUPS, tvSettingsOpenGroup, type TvSettingsGroupId } from "../lib/tvSettingsGroups";
import { TvSettingsScreen } from "./TvSettingsScreen";

const TAG = "[TV-SETTINGS-COLUMNS-001]";

const ctl = vi.hoisted(() => ({
  window: { width: 960, height: 540 },
  backHandlers: [] as Array<() => boolean>,
  patches: [] as Array<Record<string, unknown>>,
  events: [] as Array<{ event: string; payload: unknown }>,
  profiles: [] as Array<{ id: string; name: string; isMain: boolean }>,
  titleChoices: [] as string[],
  titleListeners: new Set<(value: string) => void>(),
}));

vi.mock("react-native", async () => {
  const host = (name: string) => name;
  return {
    ...(await import("../../../tests/setup/reactNativeMock")).reactNativeBase(),
    View: host("View"),
    Text: host("Text"),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    Switch: host("Switch"),
    TVFocusGuideView: host("TVFocusGuideView"),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFillObject: {} },
    Platform: { isTV: true, OS: "android", constants: {} },
    BackHandler: {
      addEventListener: (_event: string, handler: () => boolean) => {
        ctl.backHandlers.push(handler);
        return { remove: () => ctl.backHandlers.splice(ctl.backHandlers.indexOf(handler), 1) };
      },
    },
    useWindowDimensions: () => ctl.window,
  };
});
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));
vi.mock("@space/mobile-shell/theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/theme")>();
  return { ...actual, useMobileShellTheme: () => actual.mergeMobileShellTheme(null) };
});
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/i18n")>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { language: "en" } }) };
});
vi.mock("@space/mobile-shell/components", () => ({
  SkyCover: "SkyCover",
  SkyCoversProvider: "SkyCoversProvider",
  MobileCreditsPanel: "MobileCreditsPanel",
  MobileOpenSourceNotice: "MobileOpenSourceNotice",
  useSkyScroll: () => ({}),
}));
// The shared plan and storage panel has its own tests (one total, one line per app); here it stands in as a host element
// that draws one group through the TV's Group, so where Account puts it and how the TV frames it are what is checked.
vi.mock("@space/mobile-shell/account-plan-panel", async () => {
  const ReactModule = await import("react");
  return {
    MobileAccountPlanPanel: ({ token, Group }: { token: string; Group: React.ComponentType<{ title: string; children: React.ReactNode }> }) =>
      ReactModule.createElement(
        "MobileAccountPlanPanel",
        { token },
        ReactModule.createElement(Group, { title: "Plan", children: ReactModule.createElement("Text", null, "Free") }),
      ),
  };
});
// vi.mock factories run before the file's imports, so the shared stand-ins load inside it.
vi.mock("lucide-react-native", async () => (await import("../../../tests/setup/lucideMock")).lucideStandIns());
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined }) }));
vi.mock("@space/mobile-shell/tv/useTvMenuKey", () => ({ useTvMenuKeyHold: () => undefined }));
// The panel's title sizes come from the library store, which loads the phone's native storage.
vi.mock("../../store/library", () => ({ useLibraryActions: () => ({ getStorageByTitle: async () => ({ totalBytes: 0, titles: [], otherBytes: 0 }) }) }));
vi.mock("../../lib/uiLanguage", () => ({ chooseUiLanguage: async () => undefined }));
vi.mock("../../lib/metadata/runtime", () => ({ mobileCreditsSource: { load: null, store: null } }));
vi.mock("../../lib/onboarding", () => ({ asksKeySavedBeforeSigningOut: async () => false }));
vi.mock("../../store/auth", () => ({
  useAuth: () => ({ token: "tok-1", user: { email: "viewer@example.com", uiLanguage: "en" }, logout: async () => undefined }),
}));
vi.mock("../../lib/profiles/profileStore", () => ({
  useProfiles: () => ({
    userId: "u-1",
    profiles: ctl.profiles,
    maxProfiles: 5,
    activeId: ctl.profiles[0]?.id ?? null,
    needsChoice: false,
    status: "ready",
    stale: false,
  }),
}));
vi.mock("../../lib/appSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/appSettings")>();
  const ReactModule = await import("react");
  return {
    ...actual,
    useAppSettings: () => {
      const [settings, setSettings] = ReactModule.useState(() => ({ ...actual.DEFAULT_APP_SETTINGS }));
      const update = (patch: Record<string, unknown>) => {
        ctl.patches.push(patch);
        setSettings((prev) => ({ ...prev, ...patch }));
      };
      return [settings, update];
    },
  };
});
// ACCT-PROF-03: the title option is the account's synced setting, not a profile patch.
vi.mock("../../lib/accountTitleLanguage", async () => {
  const ReactModule = await import("react");
  return {
    useAccountTitleLanguage: () => {
      const [value, setValue] = ReactModule.useState<string>("app");
      ReactModule.useEffect(() => {
        ctl.titleListeners.add(setValue);
        return () => void ctl.titleListeners.delete(setValue);
      }, []);
      return value;
    },
    setAccountTitleLanguage: (value: string) => {
      ctl.titleChoices.push(value);
      for (const listener of ctl.titleListeners) listener(value);
    },
  };
});
vi.mock("../../lib/accountDevices", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/accountDevices")>();
  return { ...actual, useAccountDevices: () => ({ sessions: [], loading: false, error: null, load: async () => undefined, signOut: async () => true }) };
});

let renderer: ReactTestRenderer | null = null;

const phase = (name: string, detail: Record<string, unknown> = {}) => process.stdout.write(`${TAG} ${name} ${JSON.stringify(detail)}\n`);

const byTestId = (id: string): ReactTestInstance[] =>
  (renderer?.root.findAll((node) => typeof (node.type as unknown) === "string" && node.props.testID === id) ?? []) as ReactTestInstance[];
const one = (id: string): ReactTestInstance => {
  const found = byTestId(id);
  if (found.length !== 1) {
    const ids = renderer?.root.findAll((node) => typeof node.props.testID === "string").map((node) => node.props.testID);
    phase("testIDs on screen", { ids });
    throw new Error(`expected one ${id}, found ${found.length}`);
  }
  return found[0];
};
const has = (id: string): boolean => byTestId(id).length > 0;
const textOf = (node: ReactTestInstance): string =>
  node
    .findAll((child) => (child.type as unknown) === "Text")
    .map((child) => [child.props.children].flat().filter((part) => typeof part === "string" || typeof part === "number").join(""))
    .join(" | ");
/** The pane's rows, top to bottom: the test ids the remote walks with Down. */
const paneIds = (): string[] => {
  const pane = renderer!.root.find((node) => (node.type as unknown) === "TVFocusGuideView" && String(node.props.testID).startsWith("tv-settings-pane-"));
  return pane
    .findAll((node) => typeof (node.type as unknown) === "string" && node !== pane && /^(tv-)?settings-/.test(String(node.props.testID ?? "")))
    .map((node) => node.props.testID as string)
    .filter((id, index, all) => all.indexOf(id) === index);
};
const preferred = (): string[] =>
  renderer!.root
    .findAll((node) => typeof (node.type as unknown) === "string" && node.props.hasTVPreferredFocus === true)
    .map((node) => String(node.props.testID));
const settingsEvents = (name: string) => ctl.events.filter((entry) => entry.event === `tv.settings.${name}`).map((entry) => JSON.parse(String(entry.payload)));

/** A mounted host element stands in for the native view the focus guides point at. */
const createNodeMock = (element: React.ReactElement) => {
  const props = element.props;
  const testID = props && typeof props === "object" && "testID" in props ? props.testID : undefined;
  return { testID, requestTVFocus: () => undefined };
};

const render = async (group?: TvSettingsGroupId) => {
  if (group) rememberTvSettingsGroup(group);
  phase("render", { group: group ?? "default", profiles: ctl.profiles.length });
  await act(async () => {
    renderer = create(<TvSettingsScreen history={null} />, { createNodeMock });
  });
};
const unmount = async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
};
const focusGroup = async (id: TvSettingsGroupId) => {
  phase("focus group", { id });
  await act(async () => {
    one(`tv-settings-group-${id}`).props.onFocus?.({});
  });
};
const press = async (id: string) => {
  phase("press", { id });
  await act(async () => {
    one(id).props.onPress();
  });
};
const back = async () => {
  phase("back", { handlers: ctl.backHandlers.length });
  await act(async () => {
    for (const handler of [...ctl.backHandlers].reverse()) if (handler()) return;
  });
};
const leftDestination = (): unknown => {
  const destinations = one("tv-settings-groups").props.destinations as Array<{ testID?: string }> | undefined;
  return destinations?.map((view) => view.testID);
};

beforeAll(async () => {
  await initI18n("en");
});

beforeEach(() => {
  ctl.window = { width: 960, height: 540 };
  resetTvSettingsGroup();
  ctl.backHandlers = [];
  ctl.patches = [];
  ctl.titleChoices = [];
  ctl.events = [];
  ctl.profiles = [{ id: "p-1", name: "Main", isMain: true }];
  vi.spyOn(console, "info").mockImplementation((event: unknown, payload?: unknown) => {
    if (typeof event === "string" && event.startsWith("tv.")) ctl.events.push({ event, payload });
  });
});

afterEach(async () => {
  phase("teardown", { events: ctl.events.map((entry) => `${entry.event} ${String(entry.payload ?? "")}`) });
  await unmount();
  vi.restoreAllMocks();
});

describe("the two columns (UX-TV-42)", () => {
  it("lists the six groups in the common order at the left and opens Account first, with the focus on Devices", async () => {
    await render();
    const groups = one("tv-settings-groups")
      .findAll((node) => typeof (node.type as unknown) === "string" && String(node.props.testID).startsWith("tv-settings-group-"))
      .map((node) => node.props.testID);
    phase("groups", { groups, preferred: preferred(), events: settingsEvents("open") });
    expect(groups).toEqual(TV_SETTINGS_GROUPS.map(({ id }) => `tv-settings-group-${id}`));
    expect(groups).toEqual([
      "tv-settings-group-account",
      "tv-settings-group-profiles",
      "tv-settings-group-playback",
      "tv-settings-group-language",
      "tv-settings-group-privacy",
      "tv-settings-group-about",
    ]);
    expect(has("tv-settings-pane-account")).toBe(true);
    expect(one("tv-settings-group-account").props.accessibilityState).toMatchObject({ selected: true });
    expect(one("tv-settings-group-privacy").props.accessibilityState).toMatchObject({ selected: false });
    // The email is read-only, so the first focusable row (Devices) takes the focus.
    expect(preferred()).toEqual(["tv-settings-devices"]);
    expect(one("tv-settings-email").props.focusable).toBe(false);
    expect(settingsEvents("open")).toEqual([{ group: "account" }]);
  });

  it("shows the plan and the storage used under Account's rows, read only, in the TV's own frame", async () => {
    await render();
    const pane = one("tv-settings-pane-account");
    const panel = pane.find((node) => (node.type as unknown) === "MobileAccountPlanPanel");
    const heading = panel.find((node) => node.props.accessibilityRole === "header");
    phase("plan panel", { token: panel.props.token, heading: heading.props.children, text: textOf(panel) });
    expect(panel.props.token).toBe("tok-1");
    expect(heading.props.children).toBe("Plan");
    expect(textOf(panel)).toContain("Free");
    // Below every account row: the sign-out row comes before the panel in the pane.
    const order = pane
      .findAll((node) => typeof (node.type as unknown) === "string" && (node.props.testID === "tv-settings-sign-out" || (node.type as unknown) === "MobileAccountPlanPanel"))
      .map((node) => String(node.props.testID ?? node.type));
    expect(order).toEqual(["tv-settings-sign-out", "MobileAccountPlanPanel"]);
  });

  it("focusing a group opens it at the right; Left lands on the open group and Right on the pane's rows", async () => {
    await render();
    expect(leftDestination()).toEqual(["tv-settings-group-account"]);
    expect(one("tv-settings-pane-account").props.autoFocus).toBe(true);

    await focusGroup("privacy");
    phase("after privacy", { pane: paneIds(), left: leftDestination(), preferred: preferred() });
    expect(has("tv-settings-pane-privacy")).toBe(true);
    expect(has("tv-settings-pane-account")).toBe(false);
    expect(paneIds()).toEqual(["tv-settings-error-reports"]);
    expect(leftDestination()).toEqual(["tv-settings-group-privacy"]);
    expect(one("tv-settings-pane-privacy").props.autoFocus).toBe(true);
    expect(one("tv-settings-group-privacy").props.accessibilityState).toMatchObject({ selected: true });
    // The remote is in the left column now: no row grabs the focus back.
    expect(preferred()).toEqual([]);
    expect(settingsEvents("group")).toEqual([{ from: "account", to: "privacy" }]);

    // Walking Up and Down the left column opens each group in turn; a group already open logs nothing.
    await focusGroup("privacy");
    await focusGroup("language");
    expect(settingsEvents("group")).toEqual([
      { from: "account", to: "privacy" },
      { from: "privacy", to: "language" },
    ]);
  });

  it("remembers the group last opened when Settings is left and opened again", async () => {
    await render();
    await focusGroup("playback");
    await unmount();
    expect(tvSettingsOpenGroup()).toBe("playback");
    await render();
    phase("reopened", { pane: paneIds(), preferred: preferred() });
    expect(has("tv-settings-pane-playback")).toBe(true);
    expect(settingsEvents("open").at(-1)).toEqual({ group: "playback" });
    // The first row of the reopened group starts with the focus.
    expect(preferred()).toEqual(["tv-settings-autoplay"]);
  });
});

describe("every setting in its group (UX-TV-42)", () => {
  it("keeps each shipped setting in the group the mockup puts it in", async () => {
    const expected: Record<TvSettingsGroupId, string[]> = {
      profiles: ["settings-switch-profile", "settings-manage-profiles"],
      account: ["tv-settings-email", "tv-settings-devices", "tv-settings-notifications", "tv-settings-pair", "tv-settings-sign-out"],
      playback: [
        "tv-settings-autoplay",
        "tv-settings-skip-intro",
        "tv-settings-skip-credits",
        "tv-settings-quality",
        "tv-settings-force-quality",
        "tv-settings-audio-language",
        "tv-settings-subtitle-language",
        "tv-settings-show-play-rule",
      ],
      privacy: ["tv-settings-error-reports"],
      language: ["tv-settings-app-language-row", "tv-settings-app-language", "tv-settings-title-language"],
      about: [],
    };
    ctl.profiles = [
      { id: "p-1", name: "Main", isMain: true },
      { id: "p-2", name: "Kids", isMain: false },
    ];
    await render();
    for (const { id } of TV_SETTINGS_GROUPS) {
      await focusGroup(id);
      const rows = paneIds().filter((testID) => !/^tv-settings-app-language-[a-z]{2}$/.test(testID));
      phase("group rows", { id, rows });
      expect(rows).toEqual(expected[id]);
    }
    expect(renderer!.root.findAllByType("MobileOpenSourceNotice" as never)).toHaveLength(1);
    expect(renderer!.root.findAllByType("MobileCreditsPanel" as never)).toHaveLength(1);
  });

  it("shows Switch profile only when the account has more than one profile", async () => {
    await render("profiles");
    phase("one profile", { pane: paneIds(), preferred: preferred() });
    expect(has("settings-switch-profile")).toBe(false);
    expect(preferred()).toEqual(["settings-manage-profiles"]);
    await unmount();

    ctl.profiles = [
      { id: "p-1", name: "Main", isMain: true },
      { id: "p-2", name: "Kids", isMain: false },
    ];
    await render("profiles");
    phase("two profiles", { pane: paneIds(), preferred: preferred() });
    expect(has("settings-switch-profile")).toBe(true);
    expect(textOf(one("settings-switch-profile"))).toContain("Main");
    expect(preferred()).toEqual(["settings-switch-profile"]);
  });

  it("marks the subtitle language as this profile's (ACCT-SQUAD-03)", async () => {
    await render("playback");
    const text = textOf(one("tv-settings-subtitle-language"));
    phase("subtitle row", { text });
    expect(text).toContain("For this profile");
  });

  it("offers the five app languages side by side, the current one chosen (UX-I18N-10)", async () => {
    await render("language");
    const choices = renderer!.root
      .findAll((node) => typeof (node.type as unknown) === "string" && /^tv-settings-app-language-[a-z]{2}$/.test(String(node.props.testID)))
      .map((node) => node.props.testID);
    phase("language choices", { choices });
    expect(choices).toHaveLength(5);
    expect(new Set(choices)).toEqual(new Set(["en", "fr", "nl", "de", "es"].map((code) => `tv-settings-app-language-${code}`)));
    // Each language is a radio choice; the current one is checked.
    expect(one("tv-settings-app-language-en").props.accessibilityState).toMatchObject({ checked: true });
    expect(one("tv-settings-app-language-fr").props.accessibilityState).toMatchObject({ checked: false });
  });

  // @bugfix @regression-proof
  it.each([
    { tv: "Android TV", window: { width: 960, height: 540 }, flag: { width: 24, height: 16 } },
    { tv: "Apple TV", window: { width: 1920, height: 1080 }, flag: { width: 48, height: 32 } },
  ])("draws the language flags at $tv's scale (UX-TV-13)", async ({ tv, window, flag }) => {
    ctl.window = window;
    await render("language");
    const style = one("flag-en").props.style;
    phase("language flag", { tv, style });
    expect(style).toEqual(flag);
  });

  it("flips a switch row with OK", async () => {
    await render("playback");
    expect(byTestId("tv-toggle-on").length).toBeGreaterThan(0);
    const before = one("tv-settings-autoplay").props.accessibilityState?.checked;
    await press("tv-settings-autoplay");
    const after = one("tv-settings-autoplay").props.accessibilityState?.checked;
    phase("autoplay", { before, after, patches: ctl.patches });
    expect(before).toBe(true);
    expect(after).toBe(false);
    expect(ctl.patches).toEqual([{ autoplayNextEpisode: false }]);
  });
});

describe("quality is one row with its value (UX-TV-43)", () => {
  it("reads Auto up to the quality, opens the four qualities in a window and hands the focus back to its row", async () => {
    await render("playback");
    expect(textOf(one("tv-settings-quality"))).toContain("Auto, up to 1080p");

    await press("tv-settings-quality");
    const items = ["2160p", "1080p", "720p", "480p"].map((value) => `tv-quality-${value}`);
    phase("dialog", { open: has("tv-quality-dialog"), items: items.filter(has) });
    expect(has("tv-quality-dialog")).toBe(true);
    expect(items.every(has)).toBe(true);

    await press("tv-quality-720p");
    phase("picked", { choices: ctl.titleChoices, open: has("tv-quality-dialog"), preferred: preferred() });
    expect(ctl.patches).toEqual([{ defaultQuality: "720p" }]);
    expect(has("tv-quality-dialog")).toBe(false);
    expect(preferred()).toEqual(["tv-settings-quality"]);
    expect(textOf(one("tv-settings-quality"))).toContain("Auto, up to 720p");

    await press("tv-settings-force-quality");
    expect(textOf(one("tv-settings-quality"))).toContain("720p");
    expect(textOf(one("tv-settings-quality"))).not.toContain("Auto, up to");
  });

  it("Back closes the window without a change, onto the quality row", async () => {
    await render("playback");
    await press("tv-settings-quality");
    await back();
    phase("after back", { open: has("tv-quality-dialog"), preferred: preferred(), patches: ctl.patches });
    expect(has("tv-quality-dialog")).toBe(false);
    expect(ctl.patches).toEqual([]);
    expect(preferred()).toEqual(["tv-settings-quality"]);
  });
});

describe("how titles appear is one row with its value (ACCT-PROF-03)", () => {
  /** @req ACCT-PROF-03[badger-tv] */
  it("reads App language everywhere, opens both options in a window and saves the pick as the account's option", async () => {
    await render("language");
    expect(has("tv-settings-original-titles")).toBe(false);
    expect(textOf(one("tv-settings-title-language"))).toContain("Titles and posters");
    expect(textOf(one("tv-settings-title-language"))).toContain("App language everywhere");

    await press("tv-settings-title-language");
    phase("dialog", { open: has("tv-title-language-dialog") });
    expect(has("tv-title-language-dialog")).toBe(true);
    expect(textOf(one("tv-title-language-dialog"))).toContain("How should titles appear?");
    expect(has("tv-title-language-app")).toBe(true);
    expect(has("tv-title-language-original")).toBe(true);

    await press("tv-title-language-original");
    phase("picked", { patches: ctl.patches, open: has("tv-title-language-dialog"), preferred: preferred() });
    expect(ctl.titleChoices, "the account option is written, never a profile patch").toEqual(["original"]);
    expect(ctl.patches).toEqual([]);
    expect(has("tv-title-language-dialog")).toBe(false);
    expect(preferred()).toEqual(["tv-settings-title-language"]);
    expect(textOf(one("tv-settings-title-language"))).toContain("Original version");
  });
});
