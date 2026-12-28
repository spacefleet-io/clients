// @vitest-environment jsdom
/** Spec INGS-QUOTA-01/02 at the drop: what dropped files would add, and which of them reach the import window. */
import type { ComponentProps } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaRow } from "@space/shared/libraryTypes";
import DropQuotaCheck from "../src/renderer/src/components/DropQuotaCheck";
import type StorageUpgradeDialog from "../src/renderer/src/components/StorageUpgradeDialog";
import { dropQuotaItems, titlesNamedBy, type DroppedFile } from "../src/renderer/src/lib/dropQuota";
import { estimateImportItemBytes } from "../src/renderer/src/lib/importQuota";
import { IngestionProvider, useIngestion } from "../src/renderer/src/lib/ingestionContext";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const GIB = 1024 ** 3;
const file = (name: string, size = 8 * GIB, dir = "/videos/"): DroppedFile => ({
  path: `${dir}${name}`,
  name,
  size,
  kind: name.endsWith(".srt") ? "subtitle" : "video",
});

const state = vi.hoisted(() => ({
  storage: vi.fn(),
  billing: vi.fn(),
  window: null as ComponentProps<typeof StorageUpgradeDialog> | null,
  dialog: vi.fn(),
}));
vi.mock("../src/renderer/src/auth", () => ({ useAuth: () => ({ token: "token", user: { id: "user-1" } }) }));
vi.mock("../src/renderer/src/api", () => ({ getAccountStorage: state.storage, getBillingStatus: state.billing }));
vi.mock("../src/renderer/src/lib/config", () => ({ getClientConfigSnapshot: () => ({ transcodeOutputs: [] }) }));
vi.mock("../src/renderer/src/lib/runtimeJobsStore", () => ({
  fetchJobsSnapshot: async () => [],
  getSnapshot: () => ({ byId: new Map() }),
}));
vi.mock("../src/renderer/src/lib/libraryContext", () => ({
  useLibraryData: () => ({ media: [] }),
  useLibraryActions: () => ({ fetchMediaDetails: async () => null }),
}));
vi.mock("../src/renderer/src/components/StorageUpgradeDialog", () => ({
  default: (props: ComponentProps<typeof StorageUpgradeDialog>) => {
    state.window = props;
    return <div data-testid="upgrade-window" />;
  },
}));
vi.mock("../src/renderer/src/components/FileIngestionDialog", () => ({
  default: (props: { paths: string[]; storageAnswered?: boolean }) => {
    state.dialog(props.paths, props.storageAnswered);
    return null;
  },
}));

const account = (usedGb: number) => ({ plan: "free", storageAddonCount: 0, limitBytes: 20 * GIB, usedBytes: usedGb * GIB, reservedBytes: 0 });
const LANTERN = file("Lantern Harbor (2019).mkv");
const LANTERN_SUBTITLES = file("Lantern Harbor (2019).en.srt", 1000);
const ORCHARD = file("Quiet Orchard (2018).mkv");

describe("dropQuotaItems", () => {
  const bytes = (sources: Array<[number, string | null]>, mediaType: "movie" | "tv" = "movie") =>
    estimateImportItemBytes({ sources: sources.map(([sizeBytes, quality]) => ({ sizeBytes, quality, durationSeconds: null })), outputs: [], mediaType });

  it("counts two files of the same quality once, and another quality on top", () => {
    const items = dropQuotaItems(
      [file("Dune 2021 1080p.mkv", 8 * GIB), file("Dune 2021 1080p.mp4", 6 * GIB), file("Dune 2021 720p.mkv", 3 * GIB)],
      [],
      [],
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: "Dune", episode: false, bytes: bytes([[8 * GIB, "1080p"], [3 * GIB, "720p"]]) });
    expect(items[0]?.paths).toHaveLength(3);
  });

  it("counts nothing for a file the library holds, whichever folder it was imported from", () => {
    const stored = [{ files: [{ filename: "C:\\Films\\Lantern Harbor (2019).mkv", originalSizeBytes: LANTERN.size }] }] as unknown as Parameters<typeof dropQuotaItems>[1];
    expect(dropQuotaItems([LANTERN], stored, [])).toEqual([]);
    expect(dropQuotaItems([{ ...LANTERN, size: LANTERN.size + 1 }], stored, [])).toHaveLength(1);
  });

  it("keeps one item per episode, and tells untitled shows apart by folder", () => {
    const items = dropQuotaItems(
      [file("Fringe S01E01.mkv"), file("Fringe S01E02.mkv"), file("S01E01.mkv", GIB, "/a/"), file("S01E01.mkv", GIB, "/b/")],
      [],
      [],
    );
    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({ label: "Fringe – S01E01", episode: true, bytes: bytes([[8 * GIB, null]], "tv") });
    expect(items[0]?.name).toBeUndefined();
  });

  it("finds the library title by its own or its original name", () => {
    const media = [
      { id: "own", title: "Quiet Orchard", originalTitle: null },
      { id: "original", title: "Le Port", originalTitle: "Lantern Harbor" },
      { id: "other", title: "Dune", originalTitle: null },
    ] as unknown as MediaRow[];
    expect(titlesNamedBy([LANTERN, ORCHARD], media).map((row) => row.id)).toEqual(["own", "original"]);
  });
});

describe("the drop", () => {
  let container: HTMLDivElement;
  let root: Root;
  const scanFiles = vi.fn();
  const known = [LANTERN, LANTERN_SUBTITLES, ORCHARD];
  const all = known.map((entry) => entry.path);
  const shown = () => container.querySelector('[data-testid="upgrade-window"]') !== null;

  const check = async (paths: string[]) => {
    const onProceed = vi.fn();
    await act(async () => root.render(<DropQuotaCheck paths={paths} onProceed={onProceed} onCancel={vi.fn()} />));
    return onProceed;
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    state.window = null;
    state.dialog.mockReset();
    state.storage.mockReset().mockResolvedValue(account(10));
    state.billing.mockReset().mockResolvedValue({ autoScale: null });
    scanFiles.mockReset().mockImplementation(async (paths: string[]) => known.filter((entry) => paths.includes(entry.path)));
    Object.assign(window, { sf: { scanFiles } });
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    Reflect.deleteProperty(window, "sf");
  });

  it("@req INGS-QUOTA-01 lets an import that fits through without a window", async () => {
    state.storage.mockResolvedValue(account(0));
    const onProceed = await check([LANTERN.path]);
    await vi.waitFor(() => expect(onProceed).toHaveBeenCalledWith([LANTERN.path], false));
    expect(shown()).toBe(false);
  });

  it("@req INGS-QUOTA-01 leaves out the files of the unticked film only, subtitles kept", async () => {
    const onProceed = await check(all);
    await vi.waitFor(async () => act(async () => expect(shown()).toBe(true)));
    const orchard = state.window?.items.find((item) => item.name === "Quiet Orchard");
    await act(async () => state.window?.onContinue([orchard?.id ?? ""], "selection"));
    expect(onProceed).toHaveBeenCalledWith([LANTERN_SUBTITLES.path, ORCHARD.path], true);
  });

  it("@req ACCT-SCALE-01 asks nothing at the drop while the automatic plan is on, unless its card was refused", async () => {
    state.billing.mockResolvedValue({ autoScale: { billingPeriod: "monthly", enabledAt: "", mayStoreAbove1080p: false, declined: null } });
    const onProceed = await check(all);
    await vi.waitFor(() => expect(onProceed).toHaveBeenCalledWith(all, false));
    expect(shown()).toBe(false);
    await act(async () => root.render(null));
    state.billing.mockResolvedValue({ autoScale: { billingPeriod: "monthly", enabledAt: "", mayStoreAbove1080p: false, declined: { at: "", reason: "refused", retryAt: null } } });
    const refused = await check(all);
    await vi.waitFor(async () => act(async () => expect(shown()).toBe(true)));
    expect(refused).not.toHaveBeenCalled();
  });

  it("still opens the window when the billing status cannot be read", async () => {
    state.billing.mockRejectedValue(new Error("offline"));
    await check(all);
    await vi.waitFor(async () => act(async () => expect(shown()).toBe(true)));
  });

  it("lets the import through when the storage cannot be read", async () => {
    state.storage.mockRejectedValue(new Error("offline"));
    const onProceed = await check(all);
    await vi.waitFor(() => expect(onProceed).toHaveBeenCalledWith(all, false));
  });

  it("lets the import through after 4 seconds, and a late answer opens nothing", async () => {
    vi.useFakeTimers();
    const late = Promise.withResolvers<ReturnType<typeof account>>();
    state.storage.mockReturnValue(late.promise);
    const onProceed = await check(all);
    await act(async () => vi.advanceTimersByTimeAsync(3999));
    expect(onProceed).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(onProceed).toHaveBeenCalledWith(all, false);
    await act(async () => late.resolve(account(10)));
    expect(shown()).toBe(false);
    expect(onProceed).toHaveBeenCalledTimes(1);
  });

  it("@req INGS-QUOTA-01 a second drop joins the files being checked, and the answer reaches the import window", async () => {
    const firstScan = Promise.withResolvers<DroppedFile[]>();
    scanFiles.mockReturnValueOnce(firstScan.promise);
    let drop: (paths: string[]) => void = () => {};
    const Library = () => {
      drop = useIngestion().openIngestion;
      return null;
    };
    await act(async () => root.render(<IngestionProvider><Library /></IngestionProvider>));
    await act(async () => drop([LANTERN.path]));
    await act(async () => drop([ORCHARD.path]));
    await act(async () => firstScan.resolve([LANTERN]));
    await vi.waitFor(async () => act(async () => expect(state.window?.items).toHaveLength(2)));
    expect(state.dialog).not.toHaveBeenCalled();
    await act(async () => state.window?.onContinue([], "upgraded"));
    await vi.waitFor(async () => act(async () => expect(state.dialog).toHaveBeenLastCalledWith([LANTERN.path, ORCHARD.path], true)));
    expect(shown()).toBe(false);
  });
});
