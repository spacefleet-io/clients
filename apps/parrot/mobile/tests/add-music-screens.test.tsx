/**
 * @test-id PARROT-MOBILE-ADD-MUSIC-SCREENS-001
 * @level integration (the real add-music page, review, quota question and progress over the shared review hook; the
 *   account, React Native and the texts are stand-ins)
 * @req PAR-UP-17[parrot]
 * @why The phone checks what was picked before anything leaves it, as the computer does (PAR-UP-05): nothing is sent
 *   while an album is still looked up, unticked albums stay out, leaving asks first. What the phone adds: songs waiting
 *   for Wi-Fi can be allowed on mobile data, and an account with too little room offers fewer albums and never a plan
 *   (ACCT-PAY-02).
 */
import { createElement } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { ParrotImportScan, ParrotImportSelection } from "@space/parrot-ingest/review";
import type { AddMusicBatch } from "../src/lib/addMusicAccount";
import type { AddMusicFlowState } from "../src/lib/addMusicFlow";
import de from "../src/i18n/de.json";
import en from "../src/i18n/en.json";
import es from "../src/i18n/es.json";
import fr from "../src/i18n/fr.json";
import nl from "../src/i18n/nl.json";

type AlertButton = { text: string; style?: string; onPress?: () => void };
const fake = vi.hoisted(() => ({
  flow: { step: "idle", problem: null } as unknown,
  batches: [] as unknown[],
  account: null as unknown,
  alerts: [] as { title: string; buttons: AlertButton[] }[],
  notices: [] as string[],
  navigated: [] as string[],
  /** The gallery hands back a picture over the size limit. */
  pickedTooLarge: false,
  /** What the page does when the user goes back. */
  back: null as null | (() => void),
}));

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  type ListProps = { data: unknown[]; renderItem: (row: { item: unknown; index: number }) => React.ReactNode; keyExtractor: (item: unknown, index: number) => string; ListHeaderComponent?: React.ReactNode; ListFooterComponent?: React.ReactNode };
  return {
    ActivityIndicator: "ActivityIndicator",
    Alert: { alert: (title: string, _body: string, buttons: AlertButton[]) => void fake.alerts.push({ title, buttons }) },
    FlatList: ({ data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent }: ListProps) =>
      react.createElement("List", null, ListHeaderComponent, ...data.map((item, index) => react.createElement(react.Fragment, { key: keyExtractor(item, index) }, renderItem({ item, index }))), ListFooterComponent),
    Image: "Image",
    Platform: { OS: "android" },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
    Text: "Text",
    TextInput: "TextInput",
    View: "View",
  };
});
vi.mock("lucide-react-native", () =>
  Object.fromEntries(["Check", "ChevronDown", "ChevronRight", "ChevronUp", "FileMusic", "FileText", "FolderOpen", "Pencil", "Search", "X"].map((name) => [name, `Icon:${name}`]))
);
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: (route: string) => void fake.navigated.push(route) }),
  usePreventRemove: (_on: boolean, back: () => void) => void (fake.back = back),
}));
vi.mock("@space/mobile-shell/components", () => ({ MobileButton: "MobileButton", MobileIconButton: "MobileIconButton" }));
vi.mock("@space/mobile-shell/bottom-sheet", () => ({ MobileBottomSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null), MobileSheetScrollView: "ScrollView", useMobileSheetClose: () => (then?: () => void) => then?.() }));
vi.mock("@space/mobile-shell/screen-watchdog", () => ({ useScreenDialog: () => undefined }));
vi.mock("@space/mobile-shell/keyboard", () => ({ KeyboardAvoidingForm: "KeyboardAvoidingForm" }));
vi.mock("@space/mobile-shell/logger", () => ({ scopeLogger: () => ({ info: () => undefined, warn: () => undefined }) }));
vi.mock("@space/mobile-shell/notification-permission", () => ({ requestNotificationPermission: async () => true }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key), i18n: { language: "en" } }) }));
vi.mock("../src/theme", () => ({ colors: {}, spacing: {} }));
vi.mock("../src/screens/art", () => ({ ParrotArt: () => null }));
vi.mock("../src/screens/artist/pieces", () => ({ PhotoCredit: () => null }));
vi.mock("../src/screens/pageBack", () => ({ PageBackButton: "PageBackButton", usePageTop: () => 0, usePageBottom: () => 0 }));
vi.mock("../src/screens/ui", () => ({ Body: "Text", ErrorText: "Text", Title: "Text" }));
vi.mock("../src/state/addMusic", () => ({ useAddMusic: () => fake.account, useAddMusicFlow: () => fake.flow, useAddMusicUploads: () => ({ batches: fake.batches }) }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, session: null }) }));
vi.mock("../src/state/manage", () => ({ useManage: () => ({ notify: (message: string) => void fake.notices.push(message) }), pickPicture: async (tooLarge: string) => (fake.pickedTooLarge ? { tooLarge } : null), SuggestList: () => null }));
vi.mock("../src/state/editLookups", () => ({ useEditSuggest: () => ({ suggestions: [], ask: () => undefined, clear: () => undefined }) }));
vi.mock("../src/state/useQuery", () => ({ useQuery: () => ({ data: null }) }));
vi.mock("../src/lib/library", () => ({ listSongs: async () => [] }));

import { parrotFileAlbums } from "@space/parrot-ingest/review";
import { COVER_MAX_BYTES } from "@space/shared/coverPicture";
import { AddMusicStatusRow } from "../src/screens/addMusic/Progress";
import { AddMusicScreen } from "../src/screens/AddMusicScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const entry = (album: string, number: number) => ({
  file: `${album}/${number}.flac`,
  size: 1_000_000,
  artist: "Linnet Park",
  album,
  title: `Song ${number}`,
  disc: 1,
  number,
  durationMs: 180_000,
});
const ENTRIES = [entry("Hollow Signal", 1), entry("Hollow Signal", 2), entry("Meltway", 1)];
const SCAN: ParrotImportScan = { folders: [], entries: ENTRIES, albums: parrotFileAlbums(ENTRIES).length, artists: 1, totalBytes: 3_000_000, unreadable: [], lyrics: [] };
const figures = (limitBytes: number | null) => ({
  ok: true,
  value: {
    storage: { plan: "free", storageAddonCount: 0, limitBytes, usedBytes: 0, reservedBytes: 0, usageRatio: 0, warningLevel: "ok", apps: [], lastReconciledAt: null },
    pendingLocalBytes: 0,
    billingPeriod: "monthly",
  },
});

let tree: ReactTestRenderer | null = null;
let calls: Record<string, Mock>;
let account: Record<"pick" | "allowMobileData" | "retry" | "remove" | "resume", Mock> & { flow: Record<"closeReview" | "stopReading", Mock> };

const byId = (id: string) => tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === id);
const textOf = (node: ReactTestInstance | string): string => (typeof node === "string" ? node : node.children.map(textOf).join(""));
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const press = async (node: ReactTestInstance) => {
  await act(async () => void node.props.onPress());
  await settle();
};
const importedFiles = () => calls.confirmImport!.mock.calls.map(([selection]) => (selection as ParrotImportSelection).map((item) => item.file));
const page = async () => {
  const props = { navigation: { goBack: () => undefined }, route: {} } as unknown as Parameters<typeof AddMusicScreen>[0];
  await act(async () => void (tree = create(createElement(AddMusicScreen, props))));
  await settle();
};
const openReview = async (limitBytes: number | null = null) => {
  calls.importQuotaFigures!.mockImplementation(async () => figures(limitBytes));
  fake.flow = { step: "review", review: { scan: SCAN, calls, searchImportAlbums: vi.fn(), addPicture: vi.fn() } } as unknown as AddMusicFlowState;
  await page();
};
const batch = (over: Partial<AddMusicBatch>): AddMusicBatch => ({ id: "b1", createdAt: 1, total: 3, done: 1, alreadyThere: 0, bytes: 300, sentBytes: 100, hold: null, ended: false, setAside: [], ...over }) as AddMusicBatch;

beforeEach(() => {
  vi.useFakeTimers();
  fake.flow = { step: "idle", problem: null };
  fake.batches = [];
  fake.alerts = [];
  fake.notices = [];
  fake.navigated = [];
  fake.pickedTooLarge = false;
  fake.back = null;
  calls = {
    importCover: vi.fn(async () => null),
    matchImportAlbum: vi.fn(async () => ({ kind: "found", albums: [], unidentified: [] })),
    stopImportAlbumMatch: vi.fn(async () => undefined),
    importAlbumPictures: vi.fn(async () => []),
    importArtistPhoto: vi.fn(async () => ({ photo: null, credit: null })),
    cancelImport: vi.fn(async () => undefined),
    confirmImport: vi.fn(async () => undefined),
    importQuotaFigures: vi.fn(),
    makeAutoScaleRoom: vi.fn(async () => null),
  };
  account = {
    pick: vi.fn(async () => undefined),
    allowMobileData: vi.fn(async () => undefined),
    retry: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    resume: vi.fn(),
    flow: { closeReview: vi.fn(), stopReading: vi.fn() },
  };
  fake.account = account;
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = null;
  vi.useRealTimers();
});

describe("picking music on the phone (PAR-UP-17)", () => {
  it("offers songs or a whole folder, and says so when the phone's picker cannot open", async () => {
    await page();
    await press(byId("add-music-files")[0]!);
    account.pick.mockRejectedValueOnce(new Error("no picker"));
    await press(byId("add-music-folder")[0]!);
    expect(account.pick.mock.calls).toEqual([["files"], ["folder"]]);
    expect(fake.notices).toEqual(["shell.addMusic.scanFailed"]);
  });
});

describe("the review on the phone (PAR-UP-17)", () => {
  it("sends nothing while an album is still looked up; Import as is ends that album's lookup only", async () => {
    // No lookup answers until it is stopped.
    calls.matchImportAlbum!.mockImplementation(() => new Promise(() => undefined));
    await openReview();
    expect(byId("import-album-looking")).toHaveLength(2);
    expect(byId("import-review-confirm")[0]!.props.disabled).toBe(true);
    await press(byId("import-album-as-is")[0]!);
    expect(byId("import-album-looking")).toHaveLength(1);
    expect(byId("import-review-confirm")[0]!.props.disabled).toBe(true);
    await press(byId("import-album-as-is")[0]!);
    expect(byId("import-review-confirm")[0]!.props.disabled).toBe(false);
  });

  it("sends the ticked albums only, then closes", async () => {
    await openReview();
    const meltway = byId("import-review-album").find((row) => textOf(row).includes("Meltway"))!;
    await press(meltway.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "checkbox")[0]!);
    await press(byId("import-review-confirm")[0]!);
    expect(importedFiles()).toEqual([["Hollow Signal/1.flac", "Hollow Signal/2.flac"]]);
    expect(account.flow.closeReview).toHaveBeenCalledTimes(1);
  });

  it("a cover picture over the size limit is refused with the limit in MB", async () => {
    fake.pickedTooLarge = true;
    await openReview();
    await press(byId("import-review-album-open")[0]!);
    await press(byId("import-cover-change")[0]!);
    await press(byId("import-cover-choose")[0]!);
    console.info("[add-music-screens] cover too large", { notices: fake.notices });
    expect(fake.notices).toEqual([`shell.manage.coverTooLarge ${JSON.stringify({ max: String(COVER_MAX_BYTES / 2 ** 20) })}`]);
  });

  it("closes an open album on back, then asks before dropping the review", async () => {
    await openReview();
    await press(byId("import-review-album-open")[0]!);
    expect(byId("import-review-album")).toHaveLength(0);
    act(() => fake.back!());
    expect(byId("import-review-album")).toHaveLength(2);
    expect(fake.alerts).toEqual([]);
    act(() => fake.back!());
    expect(fake.alerts).toHaveLength(1);
    expect(calls.cancelImport).not.toHaveBeenCalled();
    await act(async () => fake.alerts[0]!.buttons.find((button) => button.style === "destructive")!.onPress!());
    await settle();
    expect(calls.cancelImport).toHaveBeenCalledTimes(1);
    expect(importedFiles()).toEqual([]);
    expect(account.flow.closeReview).toHaveBeenCalledTimes(1);
  });

  it("with too little room, offers fewer albums and no plan, then reviews the albums kept", async () => {
    // Hollow Signal needs 4.88 MB with its light copies, Meltway 2.44 MB.
    await openReview(5_000_000);
    expect(byId("import-review")).toHaveLength(0);
    expect(textOf(tree!.root)).not.toMatch(/upgrade|plan|checkout/i);
    await press(byId("import-quota-continue")[0]!);
    expect(byId("import-review")).toHaveLength(1);
    await press(byId("import-review-confirm")[0]!);
    expect(importedFiles()).toEqual([["Hollow Signal/1.flac", "Hollow Signal/2.flac"]]);
  });
});

describe("the imports under way (PAR-UP-17)", () => {
  it("an import waiting for Wi-Fi can go on mobile data", async () => {
    fake.batches = [batch({ hold: "wifi" })];
    await page();
    expect(byId("add-music-hold-wifi")).toHaveLength(1);
    await press(byId("add-music-mobile-data")[0]!);
    expect(account.allowMobileData).toHaveBeenCalledWith("b1");
  });

  it("@req ACCT-PLAN-13 an import paused until the refund says why and can go on after", async () => {
    fake.batches = [batch({ hold: "paused" })];
    await page();
    expect(textOf(byId("add-music-hold-paused")[0]!)).toContain("parrot.addMusic.holdPaused");
    await press(byId("add-music-resume")[0]!);
    expect(account.resume).toHaveBeenCalledTimes(1);
  });

  it("@req ACCT-PLAN-13 the pause text speaks of no payment, price or plan to keep, and has no link", () => {
    for (const [language, words] of Object.entries({ en, fr, nl, de, es })) {
      const text = words.parrot.addMusic.holdPaused;
      expect(text, language).not.toMatch(/https?:|www\.|\bpay|pric|upgrad|subscri|keep|€|payer|prix|abonnez|garder|betaal|prijs|behoud|houden|bezahl|preis|behalten|pagar|precio|suscri|conserv|mantener/i);
    }
  });

  it("asks before stopping an import", async () => {
    fake.batches = [batch({})];
    await page();
    await press(byId("add-music-stop")[0]!);
    expect(account.remove).not.toHaveBeenCalled();
    fake.alerts[0]!.buttons.find((button) => button.style === "destructive")!.onPress!();
    expect(account.remove).toHaveBeenCalledWith("b1");
  });

  it("@req UX-JOBS-03[parrot] an ended import says why songs failed, never the raw error, and sends them again", async () => {
    const failed = (id: string) => ({ id, file: { name: `${id}.flac` }, error: "ENOENT /data/user/0/secret" });
    fake.batches = [batch({ ended: true, done: 1, setAside: [failed("a"), failed("b")] as unknown as AddMusicBatch["setAside"] })];
    await page();
    const shown = textOf(byId("add-music-import")[0]!);
    expect(shown).toContain('"n":2');
    expect(shown).not.toContain("ENOENT");
    expect(shown).toContain("\na.flac\nb.flac");
    await press(byId("add-music-retry")[0]!);
    expect(account.retry).toHaveBeenCalledWith("b1");
  });

  it("the line over Home and Library shows only while there is something to follow, and opens the page", async () => {
    const row = async () => {
      await act(async () => void (tree = create(createElement(AddMusicStatusRow))));
      return byId("add-music-status");
    };
    expect(await row()).toHaveLength(0);
    fake.batches = [batch({ ended: true, done: 3 })];
    expect(await row()).toHaveLength(0);
    fake.batches = [batch({ hold: "connection" })];
    const [line] = await row();
    expect(textOf(line!)).toContain("parrot.addMusic.holdConnection");
    await press(line!);
    expect(fake.navigated).toEqual(["AddMusic"]);
  });
});
